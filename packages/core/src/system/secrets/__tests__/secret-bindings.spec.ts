import "reflect-metadata";
import { randomBytes } from "crypto";
import { Connection, createConnection } from "typeorm";
import { SecretsService, SecretActor } from "../secrets.service";
import { SecretGroupEntity } from "../entities/secret-group.entity";
import { SecretEntity } from "../entities/secret.entity";
import { SecretValueEntity } from "../entities/secret-value.entity";
import { SecretEnvironmentEntity } from "../entities/secret-environment.entity";
import { SecretBindingEntity } from "../entities/secret-binding.entity";
import { PATH_METADATA } from "@nestjs/common/constants";
import { SecretsController } from "../secrets.controller";
import { PERM_CODE_KEY } from "../../../shared/decorators/perm.decorator";

process.env.AUTH_SECRET_ENCRYPTION_KEY = randomBytes(32).toString("base64");

const admin: SecretActor = { id: "1", type: "admin" };
const BIND = "platform:secrets:bind";
const ALL = ["platform:secrets:read", "platform:secrets:write", "platform:secrets:rotate", BIND, "platform:messaging:credential"];
const connectionA = { type: "message-connection", id: "11111111-1111-4111-8111-111111111111" };
const connectionB = { type: "message-connection", id: "22222222-2222-4222-8222-222222222222" };
const callerA = `messaging:connection:${connectionA.id}`;
const callerB = `messaging:connection:${connectionB.id}`;

function mockPerms(codes: string[]) {
    return { findUserPermissionCodes: jest.fn().mockResolvedValue(codes) } as never;
}
function mockAudit() {
    const calls: { action: string; target?: string; status: string }[] = [];
    return {
        calls,
        service: { createLog: jest.fn(async (log: any) => { calls.push({ action: log.action, target: log.afterData?.target, status: log.status }); }) } as never,
    };
}

describe("SecretsService bindings", () => {
    let connection: Connection;

    function makeService(perms: string[], audit = mockAudit()) {
        const service = new SecretsService(
            connection.getRepository(SecretGroupEntity) as never,
            connection.getRepository(SecretEntity) as never,
            connection.getRepository(SecretValueEntity) as never,
            connection.getRepository(SecretEnvironmentEntity),
            connection.getRepository(SecretBindingEntity),
            audit.service,
            mockPerms(perms),
        );
        return { service, audit };
    }

    /** 共享密钥 `twilio/PROD_SECRET`（显示名「Twilio 生产」）：default 与 prod 各一个版本；`staging` 无值。 */
    async function seedShared(service: SecretsService) {
        await service.createGroup(admin, "twilio");
        const secret = await service.createSecret(admin, "twilio", "PROD_SECRET", undefined, "Twilio 生产");
        await service.writeValue(admin, "twilio", "PROD_SECRET", "default", "sk_fixture_default");
        await service.createEnvironment(admin, "staging");
        await service.createEnvironment(admin, "prod");
        await service.writeValue(admin, "twilio", "PROD_SECRET", "prod", "sk_fixture_prod");
        return secret.ref;
    }

    beforeEach(async () => {
        connection = await createConnection({
            name: `secret-bindings-${Date.now()}-${Math.random()}`,
            type: "better-sqlite3",
            database: ":memory:",
            entities: [SecretGroupEntity, SecretEntity, SecretValueEntity, SecretEnvironmentEntity, SecretBindingEntity],
            synchronize: true,
        });
    });
    afterEach(async () => { await connection?.close(); });

    it("binds an existing secret by `分组/键名` and resolves it only from the owning module", async () => {
        const { service, audit } = makeService(ALL);
        const ref = await seedShared(service);
        const operator: SecretActor = { id: "9", type: "admin" };

        const options = await service.optionsFor(operator, connectionA, "default");
        expect(options).toEqual([expect.objectContaining({ ref: "twilio/PROD_SECRET", groupName: "twilio", keyName: "PROD_SECRET", label: "Twilio 生产", version: 1 })]);
        expect(JSON.stringify(options)).not.toMatch(/secretId/);

        const view = await service.bind(operator, connectionA, "apiKeySecret", "default", { ref });
        expect(view).toEqual(expect.objectContaining({ ownerType: connectionA.type, ownerId: connectionA.id, field: "apiKeySecret", env: "default", ref, groupName: "twilio", keyName: "PROD_SECRET", label: "Twilio 生产", version: 1, owner: null }));

        const resolved = await service.resolveBinding(connectionA, "apiKeySecret", "default", callerA);
        expect(resolved.reveal()).toBe("sk_fixture_default");
        expect(`${resolved}`).toBe("[REDACTED]");

        await expect(service.resolveBinding(connectionA, "apiKeySecret", "default", callerB)).rejects.toThrow("PERMISSION_DENIED");
        await expect(service.resolveBinding(connectionA, "apiKeySecret", "default", "deploy:target:1")).rejects.toThrow("PERMISSION_DENIED");
        await expect(service.resolveBinding(connectionA, "apiKeySid", "default", callerA)).rejects.toThrow("SECRET_BINDING_NOT_FOUND");
        await expect(service.resolveBinding(connectionA, "apiKeySecret", "prod", callerA)).rejects.toThrow("SECRET_BINDING_NOT_FOUND");
        expect(JSON.stringify(audit.calls)).not.toMatch(/sk_fixture/);
        expect(audit.calls.map(c => c.action)).toEqual(expect.arrayContaining(["bind", "resolve-binding"]));
    });

    it("rejects secrets without a value in the resource environment and secrets outside the declared scope", async () => {
        const { service } = makeService(ALL);
        const ref = await seedShared(service);
        await expect(service.optionsFor(admin, connectionA, "staging")).resolves.toEqual([]);
        await expect(service.bind(admin, connectionA, "apiKeySecret", "staging", { ref })).rejects.toThrow("SECRET_REFERENCE_UNAVAILABLE");
        await expect(service.optionsFor(admin, connectionA, "nope")).rejects.toThrow("ENVIRONMENT_NOT_FOUND");
        await expect(service.optionsFor(admin, connectionA, "default", { groups: ["smtp"] })).resolves.toEqual([]);
        await expect(service.bind(admin, connectionA, "apiKeySecret", "default", { ref }, { groups: ["smtp"] })).rejects.toThrow("SECRET_REFERENCE_UNAVAILABLE");
        await expect(service.optionsFor(admin, connectionA, "default", { groups: ["twilio"] })).resolves.toHaveLength(1);
        await expect(service.bind(admin, connectionA, "apiKeySecret", "default", { ref: "twilio/NOPE" })).rejects.toThrow("SECRET_REFERENCE_UNAVAILABLE");
        await expect(service.bind(admin, connectionA, "apiKeySecret", "default", { ref: "bad ref" })).rejects.toThrow("INVALID_REF");
    });

    it("entering a named value creates a resource-private secret that other resources cannot see until promoted", async () => {
        const { service } = makeService(ALL);
        const view = await service.bind(admin, connectionA, "apiKeySecret", "default", { value: "sk_private_a", group: "messaging", key: "TWILIO_API_KEY_SECRET", label: "Twilio 测试" });
        expect(view).toMatchObject({ ref: "messaging/TWILIO_API_KEY_SECRET", version: 1, owner: connectionA, label: "Twilio 测试" });
        expect((await service.resolveBinding(connectionA, "apiKeySecret", "default", callerA)).reveal()).toBe("sk_private_a");

        // Private to connection A: B's options are empty and B cannot bind it; B cannot resolve A's binding either.
        await expect(service.optionsFor(admin, connectionB, "default")).resolves.toEqual([]);
        await expect(service.bind(admin, connectionB, "apiKeySecret", "default", { ref: "messaging/TWILIO_API_KEY_SECRET" })).rejects.toThrow("SECRET_REFERENCE_UNAVAILABLE");
        await expect(service.resolveBinding(connectionB, "apiKeySecret", "default", callerB)).rejects.toThrow("SECRET_BINDING_NOT_FOUND");
        // Another owner cannot write the same key name: no value version is added.
        await expect(service.bind(admin, connectionB, "apiKeySecret", "default", { value: "takeover", group: "messaging", key: "TWILIO_API_KEY_SECRET" })).rejects.toMatchObject({ response: expect.objectContaining({ code: "SECRET_KEY_EXISTS" }) });
        expect(await connection.getRepository(SecretValueEntity).count()).toBe(1);
        // Internal `分组/键` writes by other callers are refused; the owner's caller may write.
        await expect(service.writeInternal("messaging/TWILIO_API_KEY_SECRET", "default", "takeover", callerB)).rejects.toThrow("SECRET_OWNED_BY_OTHER");
        await expect(service.writeInternal("messaging/TWILIO_API_KEY_SECRET", "default", "takeover", "deploy:other")).rejects.toThrow("SECRET_OWNED_BY_OTHER");
        expect(await service.listBindings(admin, connectionA, "default")).toEqual([
            expect.objectContaining({ field: "apiKeySecret", env: "default", ref: "messaging/TWILIO_API_KEY_SECRET", owner: connectionA, label: "Twilio 测试" }),
        ]);
        // Re-entering a value for the same owned key rotates it (version 2) and keeps a single binding row.
        const rotated = await service.bind(admin, connectionA, "apiKeySecret", "default", { value: "sk_private_b", group: "messaging", key: "TWILIO_API_KEY_SECRET" });
        expect(rotated).toMatchObject({ ref: "messaging/TWILIO_API_KEY_SECRET", version: 2 });
        expect((await service.resolveBinding(connectionA, "apiKeySecret", "default", callerA)).reveal()).toBe("sk_private_b");
        expect(await connection.getRepository(SecretBindingEntity).count({ where: { ownerType: connectionA.type } })).toBe(1);
        // Rebinding to a shared secret replaces the row instead of adding a second one.
        const shared = await seedShared(service);
        const replaced = await service.bind(admin, connectionA, "apiKeySecret", "default", { ref: shared });
        expect(replaced.ref).toBe(shared);
        expect(await connection.getRepository(SecretBindingEntity).count({ where: { ownerType: connectionA.type } })).toBe(1);
        expect((await service.resolveBinding(connectionA, "apiKeySecret", "default", callerA)).reveal()).toBe("sk_fixture_default");

        // Promotion makes the private secret visible to other resources in the same environment.
        await expect(makeService([BIND, "platform:messaging:credential"]).service.promoteToShared({ id: "9", type: "admin" } as SecretActor, "messaging", "TWILIO_API_KEY_SECRET")).rejects.toThrow("PERMISSION_DENIED");
        const promoted = await service.promoteToShared(admin, "messaging", "TWILIO_API_KEY_SECRET");
        expect(promoted).toMatchObject({ ref: "messaging/TWILIO_API_KEY_SECRET", owner: null, label: "Twilio 测试" });
        expect(JSON.stringify(promoted)).not.toMatch(/secretId/);
        await expect(service.optionsFor(admin, connectionB, "default")).resolves.toEqual(expect.arrayContaining([expect.objectContaining({ ref: "messaging/TWILIO_API_KEY_SECRET" })]));
    });

    it("excludes an internally owned repository credential from other resources", async () => {
        const { service } = makeService([BIND, "platform:messaging:credential"]);
        const owner = { type: "repo-provider", id: "11111111-1111-4111-8111-111111111111" };
        const ref = "repo-connections/TOKEN_FIXTURE";
        await service.writeInternal(ref, "default", "repo-token-fixture", `repo-connection-rotate:${owner.id}`, undefined, owner);
        await expect(service.optionsFor(admin, connectionA, "default")).resolves.toEqual([]);
        await expect(service.bind(admin, connectionA, "apiKeySecret", "default", { ref })).rejects.toThrow("SECRET_REFERENCE_UNAVAILABLE");
        await expect(service.resolve(ref, "default", callerA)).rejects.toThrow("SECRET_OWNED_BY_OTHER");
        await expect(service.resolve(ref, "default", `${owner.type}:${owner.id}`)).resolves.toBe("repo-token-fixture");
    });

    it("requires both the bind permission and the resource's own configuration permission", async () => {
        const ref = await seedShared(makeService(ALL).service);
        const bindOnly = makeService([BIND]).service;
        await expect(bindOnly.optionsFor(admin, connectionA, "default")).rejects.toThrow("PERMISSION_DENIED");
        const resourceOnly = makeService(["platform:messaging:credential"]).service;
        await expect(resourceOnly.optionsFor(admin, connectionA, "default")).rejects.toThrow("PERMISSION_DENIED");
        await expect(resourceOnly.bind(admin, connectionA, "apiKeySecret", "default", { ref })).rejects.toThrow("PERMISSION_DENIED");
        const both = makeService([BIND, "platform:messaging:credential"]).service;
        await expect(both.optionsFor(admin, connectionA, "default")).resolves.toHaveLength(1);
        await expect(both.listBindings(admin, connectionA, "default")).resolves.toEqual([]);
        await expect(both.listGroups(admin)).rejects.toThrow("PERMISSION_DENIED");
        await expect(both.secretMetadata(admin, "twilio", "PROD_SECRET")).rejects.toThrow("PERMISSION_DENIED");
        await expect(both.writeValue(admin, "twilio", "PROD_SECRET", "default", "x")).rejects.toThrow("PERMISSION_DENIED");
        await expect(both.optionsFor(admin, { type: "deploy-target", id: "1" }, "default")).rejects.toThrow("SECRET_OWNER_UNSUPPORTED");
        await expect(both.bind(admin, connectionA, "bad-field!", "default", { ref })).rejects.toThrow("INVALID_SECRET_FIELD");
    });

    it("blocks deleting a bound secret or group and lists the usages by name; unbinding allows the delete", async () => {
        const { service } = makeService(ALL);
        const ref = await seedShared(service);
        await service.bind(admin, connectionA, "apiKeySecret", "default", { ref });
        await service.bind(admin, connectionB, "signingSecret", "default", { ref });

        await expect(service.deleteSecret(admin, "twilio", "PROD_SECRET")).rejects.toMatchObject({ response: expect.objectContaining({ code: "SECRET_IN_USE" }) });
        await expect(service.deleteGroup(admin, "twilio")).rejects.toMatchObject({ response: expect.objectContaining({ code: "SECRET_IN_USE" }) });
        const [metadata] = (await service.listSecrets(admin, "twilio")).filter(item => item.ref === ref);
        expect(metadata.usages).toEqual(expect.arrayContaining([
            { ownerType: connectionA.type, ownerId: connectionA.id, ownerName: null, field: "apiKeySecret", env: "default" },
            { ownerType: connectionB.type, ownerId: connectionB.id, ownerName: null, field: "signingSecret", env: "default" },
        ]));
        await service.unbind(admin, connectionA, "apiKeySecret", "default");
        await expect(service.resolveBinding(connectionA, "apiKeySecret", "default", callerA)).rejects.toThrow("SECRET_BINDING_NOT_FOUND");
        await expect(service.deleteSecret(admin, "twilio", "PROD_SECRET")).rejects.toMatchObject({ response: expect.objectContaining({ code: "SECRET_IN_USE" }) });
        await service.unbind(admin, connectionB, "signingSecret", "default");
        await service.deleteSecret(admin, "twilio", "PROD_SECRET");
        await expect(service.secretMetadata(admin, "twilio", "PROD_SECRET")).rejects.toThrow("SECRET_NOT_FOUND");
    });

    it("rejects invalid selections and never stores a second binding for the same field and environment", async () => {
        const { service } = makeService(ALL);
        await expect(service.bind(admin, connectionA, "apiKeySecret", "default", { ref: "12abc" })).rejects.toThrow("INVALID_REF");
        await expect(service.bind(admin, connectionA, "apiKeySecret", "default", { value: "", group: "messaging", key: "K" })).rejects.toThrow("INVALID_SECRET_VALUE");
        await expect(service.bind(admin, connectionA, "apiKeySecret", "default", { ref: "twilio/MISSING" })).rejects.toThrow("SECRET_REFERENCE_UNAVAILABLE");
        await expect(service.bind(admin, connectionA, "apiKeySecret", "default", { value: "v", group: "Bad Group", key: "K" })).rejects.toThrow("INVALID_GROUP_NAME");
        await expect(service.bind(admin, connectionA, "apiKeySecret", "default", { value: "v", group: "messaging", key: "1bad" })).rejects.toThrow("INVALID_KEY_NAME");
        expect(await connection.getRepository(SecretBindingEntity).count()).toBe(0);
    });

    it("edits display name and note without touching the key name", async () => {
        const { service } = makeService(ALL);
        await seedShared(service);
        const updated = await service.updateMetadata(admin, "twilio", "PROD_SECRET", { label: "  Twilio 正式环境  ", note: "used by notification" });
        expect(updated).toMatchObject({ ref: "twilio/PROD_SECRET", label: "Twilio 正式环境", note: "used by notification" });
        const cleared = await service.updateMetadata(admin, "twilio", "PROD_SECRET", { label: "" });
        expect(cleared.label).toBeNull();
        await expect(makeService([BIND]).service.updateMetadata({ id: "9", type: "admin" } as SecretActor, "twilio", "PROD_SECRET", { label: "x" })).rejects.toThrow("PERMISSION_DENIED");
    });

    it("exposes binding routes under the bind permission and never a plaintext resolve route", () => {
        const routes = Object.getOwnPropertyNames(SecretsController.prototype)
            .filter(name => name !== "constructor")
            .map(name => ({ name, path: Reflect.getMetadata(PATH_METADATA, SecretsController.prototype[name]) as string | string[] | undefined, perm: Reflect.getMetadata(PERM_CODE_KEY, SecretsController.prototype[name]) as string | undefined }))
            .filter(route => route.path);
        const flat = routes.flatMap(route => (Array.isArray(route.path) ? route.path : [route.path!]).map(path => ({ ...route, path })));
        expect(flat.map(route => route.path)).toEqual(expect.arrayContaining(["bindings", "bindings/options", "bindings/:ownerType/:ownerId/:field/:env", "groups/:name/secrets/:key/promote"]));
        for (const route of flat.filter(route => route.path.startsWith("bindings"))) expect(route.perm).toBe("platform:secrets:bind");
        expect(flat.find(route => route.path === "groups/:name/secrets/:key/promote")?.perm).toBe("platform:secrets:write");
        expect(flat.filter(route => /resolve|reveal|plaintext|value(?!s)|secret_id|secretId/i.test(route.path))).toEqual([]);
        expect(typeof makeService(ALL).service.resolveBinding).toBe("function");
    });
});
