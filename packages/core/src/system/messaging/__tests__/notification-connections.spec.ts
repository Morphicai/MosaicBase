import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { Connection, ConnectionOptions, createConnection } from "typeorm";
import { createDatabaseConfig } from "@mosaic-base/database-config";
import { SecretsManagement1793200000000 } from "../../../migrations/1793200000000-SecretsManagement";
import { SecretBindings1796100000000 } from "../../../migrations/1796100000000-SecretBindings";
import { SecretReferencesByName1796100200000 } from "../../../migrations/1796100200000-SecretReferencesByName";
import { SecretBindingsMessageMigration1796100100000 } from "../../../migrations/1796100100000-SecretBindingsMessageMigration";
import { SecretEnvironments1795200000000 } from "../../../migrations/1795200000000-SecretEnvironments";
import { NotificationConnections1796000200000 } from "../../../migrations/1796000200000-NotificationConnections";
import { SecretEntity } from "../../secrets/entities/secret.entity";
import { SecretEnvironmentEntity } from "../../secrets/entities/secret-environment.entity";
import { SecretGroupEntity } from "../../secrets/entities/secret-group.entity";
import { SecretValueEntity } from "../../secrets/entities/secret-value.entity";
import { SecretBindingEntity } from "../../secrets/entities/secret-binding.entity";
import { SecretsService } from "../../secrets/secrets.service";
import type { PermService } from "../../perm/perm.service";
import type { OperationLogService } from "../../../shared/services/operation-log.service";
import { NotificationConnectionEntity, NotificationConnectionSettingsEntity } from "../notification-connection.entity";
import { NotificationConnectionsService } from "../notification-connections.service";
import { NotificationDriverRegistry } from "../notification-driver.registry";
import { ResendNotificationDriver } from "../providers/resend.driver";
import { SmtpNotificationDriver } from "../providers/smtp.driver";

const engines = ["sqlite", ...(process.env.MESSAGE_TEST_MYSQL_PORT ? ["mysql"] : []),
    ...(process.env.MESSAGE_TEST_POSTGRES_PORT ? ["postgres"] : [])];

describe.each(engines)("notification connection configuration on %s", (engine) => {
    let db: Connection;
    let service: NotificationConnectionsService;
    let secrets: SecretsService;
    let priorKey: string | undefined;
    const audit = jest.fn(async () => null);
    const actor = { id: "1", type: "admin" };
    const fixture = {
        name: "Transactional email", driverKey: "resend", settings: { fromAddress: "contact@example.test" },
    };
    const credentials = { apiKey: "re_fixture_first" };
    const migrations = [new SecretsManagement1793200000000(), new SecretEnvironments1795200000000(), new NotificationConnections1796000200000(), new SecretBindings1796100000000(), new SecretReferencesByName1796100200000()];
    // The legacy credential columns are gone after the binding migration; tests exercise the post-migration schema.

    beforeEach(async () => {
        audit.mockClear();
        priorKey = process.env.AUTH_SECRET_ENCRYPTION_KEY;
        process.env.AUTH_SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
        const priorProvider = process.env.DATABASE_PROVIDER;
        const dbOptions = engine === "sqlite" ? { type: "better-sqlite3", database: ":memory:" } : {
            type: engine, host: "127.0.0.1", username: "mosaic_test", password: "fixture-only", database: "mosaic_test",
            port: Number(engine === "postgres" ? process.env.MESSAGE_TEST_POSTGRES_PORT : process.env.MESSAGE_TEST_MYSQL_PORT),
        };
        if (engine === "postgres") {
            process.env.DATABASE_PROVIDER = "postgresql";
            // The runtime normalizes TypeORM datetime metadata after importing the entities.
            createDatabaseConfig({ entities: [] });
            if (priorProvider === undefined) delete process.env.DATABASE_PROVIDER;
            else process.env.DATABASE_PROVIDER = priorProvider;
        }
        const options = { ...dbOptions, name: randomUUID(), synchronize: false, entities: [
            NotificationConnectionEntity, NotificationConnectionSettingsEntity, SecretEnvironmentEntity,
            SecretEntity, SecretGroupEntity, SecretValueEntity, SecretBindingEntity,
        ] } as ConnectionOptions;
        db = await createConnection(options);
        const runner = db.createQueryRunner();
        try { for (const migration of migrations) await migration.up(runner); }
        finally { await runner.release(); }
        await db.manager.insert(SecretEnvironmentEntity, { name: "staging", label: "Staging" });
        const logs = { createLog: audit } as unknown as OperationLogService;
        const perms = { findUserPermissionCodes: async () => ["platform:secrets:*", "platform:messaging:credential"] } as unknown as PermService;
        secrets = new SecretsService(db.getRepository(SecretGroupEntity), db.getRepository(SecretEntity),
            db.getRepository(SecretValueEntity), db.getRepository(SecretEnvironmentEntity), db.getRepository(SecretBindingEntity), logs, perms);
        service = new NotificationConnectionsService(db,
            new NotificationDriverRegistry([new ResendNotificationDriver(), new SmtpNotificationDriver()]), secrets, logs);
    });

    afterEach(async () => {
        if (db?.isConnected) {
            const runner = db.createQueryRunner();
            try { for (const migration of [...migrations].reverse()) await migration.down(runner); }
            finally { await runner.release(); await db.close(); }
        }
        if (priorKey === undefined) delete process.env.AUTH_SECRET_ENCRYPTION_KEY;
        else process.env.AUTH_SECRET_ENCRYPTION_KEY = priorKey;
    });

    async function prepare(environment = "default") {
        const draft = await service.create({ ...fixture, environment }, actor.id);
        expect(draft).toMatchObject({ enabled: false, credentialsConfigured: false });
        const named = { apiKey: { value: (credentials as { apiKey: string }).apiKey, group: "messaging", key: environment === "staging" ? "RESEND_STAGING_API_KEY" : "RESEND_API_KEY" } };
        return service.rotate(draft.id, { revision: draft.revision, credentials: named }, actor.id);
    }

    it("validates configuration, preserves tested settings, and masks credentials and reference", async () => {
        const row = await prepare();
        expect(row).toMatchObject({ enabled: false, credentialsConfigured: true });
        expect(JSON.stringify(row)).not.toContain("re_fixture");
        expect(row).not.toHaveProperty("credentialRef");
        // The literal value became a resource-private named secret bound to the driver field.
        const bindings = await secrets.internalBindings({ type: "message-connection", id: row.id });
        expect(bindings).toEqual([expect.objectContaining({ field: "apiKey", env: "default", groupName: "messaging", keyName: "RESEND_API_KEY", owner: { type: "message-connection", id: row.id } })]);
        expect(JSON.stringify(await db.manager.find(SecretValueEntity))).not.toContain("re_fixture");
        await expect(service.update(row.id, { revision: row.revision, enabled: true }, actor.id)).rejects.toThrow("MESSAGE_CONNECTION_VERIFY_REQUIRED");
        const checked = await service.check(row.id, { revision: row.revision }, actor.id);
        expect(checked.checkState).toBe("configuration-valid");
        const enabled = await service.update(row.id, { revision: checked.revision, enabled: true }, actor.id);
        const edited = await service.update(row.id, { revision: enabled.revision, settings: { fromAddress: "new@example.test" } }, actor.id);
        expect(edited.checkState).toBeNull();
        expect((await service.resolveForDelivery(row.id, enabled.settingsRevision, "default")).config.settings)
            .toEqual({ fromAddress: "contact@example.test" });
        await expect(service.update(row.id, { revision: enabled.revision, enabled: false }, actor.id)).rejects.toThrow("MESSAGE_CONNECTION_REVISION_CONFLICT");
        await service.update(row.id, { revision: edited.revision, enabled: false }, actor.id);
        await expect(service.resolveForDelivery(row.id, enabled.settingsRevision, "default")).rejects.toThrow("MESSAGE_CONNECTION_UNAVAILABLE");
        expect(JSON.stringify(audit.mock.calls)).not.toContain("re_fixture");
    });

    it("restricts credential paths to their owner and environment", async () => {
        await expect(service.create({ ...fixture, credentials }, actor.id)).rejects.toThrow("INVALID_MESSAGE_CONNECTION");
        await expect(service.create({ ...fixture, credentials: { apiKey: { ref: "not-a-ref" } } }, actor.id)).rejects.toThrow("INVALID_MESSAGE_CONNECTION");
        await expect(service.create({ ...fixture, environment: "missing" }, actor.id)).rejects.toThrow("MESSAGE_CONNECTION_ENVIRONMENT_UNKNOWN");
        const staged = await prepare("staging");
        const row = await prepare();
        const checked = await service.check(row.id, { revision: row.revision }, actor.id);
        const enabled = await service.update(row.id, { revision: checked.revision, enabled: true }, actor.id);
        const rotated = await service.rotate(row.id, { revision: enabled.revision, credentials: { apiKey: "re_rotated" } }, actor.id);
        expect(rotated).not.toHaveProperty("credentialRef");
        expect(rotated.checkState).toBeNull();
        expect((await service.resolveForDelivery(row.id, row.settingsRevision, "default")).config.credentials.apiKey).toBe("re_rotated");
        // The staged connection's secret is private to it: other internal callers cannot read it by group/key,
        // the generic group list shows it with its owner, and deleting the group is blocked while it is bound.
        const group = "messaging";
        await expect(secrets.resolve(`${group}/RESEND_STAGING_API_KEY`, "staging", "deploy:example:staging")).rejects.toThrow("SECRET_OWNED_BY_OTHER");
        await expect(secrets.resolve(`${group}/RESEND_STAGING_API_KEY`, "staging", `messaging:connection:${staged.id}`)).resolves.toBe((credentials as { apiKey: string }).apiKey);
        expect((await secrets.listGroups(actor)).map(item => item.name)).toContain(group);
        await expect(secrets.deleteGroup(actor, group)).rejects.toMatchObject({ response: expect.objectContaining({ code: "SECRET_IN_USE" }) });
        await expect(secrets.resolveBinding({ type: "message-connection", id: row.id }, "apiKey", "staging", `messaging:connection:${row.id}`)).rejects.toThrow("SECRET_BINDING_NOT_FOUND");
        await expect(service.resolveForDelivery(row.id, row.settingsRevision, "staging")).rejects.toThrow("MESSAGE_CONNECTION_UNAVAILABLE");
        expect((await service.check(row.id, { revision: rotated.revision }, actor.id)).checkState).toBe("configuration-valid");
    });

    it("does not move existing SMTP credentials to another host, port, or TLS mode", async () => {
        const settings = { host: "relay.example.test", port: 587, tlsMode: "starttls", fromAddress: "sender@example.test" };
        const row = await service.create({ name: "Fixture SMTP", driverKey: "smtp", settings }, actor.id);
        const configured = await service.rotate(row.id, { revision: row.revision, credentials: {
            username: "fixture-smtp-user", password: "fixture-smtp-password",
        } }, actor.id);
        for (const patch of [{ host: "other.example.test" }, { port: 465 }, { tlsMode: "implicit" }]) {
            await expect(service.update(row.id, { revision: configured.revision, settings: { ...settings, ...patch } }, actor.id))
                .rejects.toThrow("MESSAGE_CREDENTIAL_DESTINATION_LOCKED");
        }
        await expect(service.update(row.id, { revision: configured.revision, settings: { ...settings, fromAddress: "new@example.test" } }, actor.id))
            .resolves.toMatchObject({ settings: { fromAddress: "new@example.test" }, credentialsConfigured: true });
    });

    it("binds an existing shared secret only when it has a value in the connection environment and the operator may bind", async () => {
        await secrets.createGroup(actor, "messaging-resend");
        const key = await secrets.createSecret(actor, "messaging-resend", "SEND_API_KEY");
        const id = String(key.ref);
        await secrets.writeValue(actor, "messaging-resend", "SEND_API_KEY", "staging", "re_staging");
        const row = await service.create(fixture, actor.id);
        const owner = { type: "message-connection", id: row.id };
        const body = { revision: row.revision, credentials: { apiKey: { ref: id } } };
        expect(await secrets.optionsFor(actor, owner, "default")).toEqual([]);
        await expect(service.rotate(row.id, body, actor.id, actor)).rejects.toThrow("SECRET_REFERENCE_UNAVAILABLE");
        await secrets.writeValue(actor, "messaging-resend", "SEND_API_KEY", "default", "re_default");
        expect(await secrets.optionsFor(actor, owner, "default")).toEqual([expect.objectContaining({ ref: id, groupName: "messaging-resend", keyName: "SEND_API_KEY" })]);
        // Internal callers cannot choose an existing secret; the operator needs bind + messaging credential permissions.
        await expect(service.rotate(row.id, body, actor.id)).rejects.toThrow("PERMISSION_DENIED");
        const bound = await service.rotate(row.id, body, actor.id, actor);
        expect(await secrets.internalBindings(owner)).toEqual([expect.objectContaining({ field: "apiKey", ref: id, owner: null })]);
        const checked = await service.check(row.id, { revision: bound.revision }, actor.id);
        await service.update(row.id, { revision: checked.revision, enabled: true }, actor.id);
        expect((await service.resolveForDelivery(row.id, undefined, "default")).config.credentials.apiKey).toBe("re_default");
        await secrets.writeValue(actor, "messaging-resend", "SEND_API_KEY", "default", "re_rotated", true);
        expect((await service.resolveForDelivery(row.id, undefined, "default")).config.credentials.apiKey).toBe("re_rotated");
        // Only the owning module may resolve the binding.
        await expect(secrets.resolveBinding(owner, "apiKey", "default", `messaging:connection:${randomUUID()}`)).rejects.toThrow("PERMISSION_DENIED");
        expect(JSON.stringify(audit.mock.calls)).not.toMatch(/re_(staging|default|rotated)/);
    });

    it("rolls back a partial credential write and rejects a losing rotation", async () => {
        const row = await prepare();
        const bindInternal = secrets.bindInternal.bind(secrets);
        const failedWrite = jest.spyOn(secrets, "bindInternal").mockImplementationOnce(async (...args) => {
            await bindInternal(...args);
            throw new Error("fixture rollback");
        });
        await expect(service.rotate(row.id, { revision: row.revision, credentials: { apiKey: "re_uncommitted" } }, actor.id))
            .rejects.toThrow("fixture rollback");
        expect(await db.manager.count(SecretValueEntity)).toBe(1);
        expect((await db.manager.findOneOrFail(NotificationConnectionEntity, row.id)).revision).toBe(row.revision);

        const contenders = ["re_second", "re_third"].map(apiKey =>
            service.rotate(row.id, { revision: row.revision, credentials: { apiKey } }, actor.id));
        const results = await Promise.allSettled(contenders);
        expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
        expect(results.filter(result => result.status === "rejected")).toMatchObject([{ reason: { message: "MESSAGE_CONNECTION_REVISION_CONFLICT" } }]);
        expect(await db.manager.count(SecretValueEntity)).toBe(2);
        failedWrite.mockRestore();
    });
});
