import "reflect-metadata";
import { ConfigService } from "@nestjs/config";
import { randomBytes, randomUUID } from "node:crypto";
import { Connection, createConnection } from "typeorm";
import { ApplicationSecretEnrollment1797700000000 } from "../../../../migrations/1797700000000-ApplicationSecretEnrollment";
import { AuthSecretCipher } from "../../../client-auth/auth-secret-cipher";
import { SecretBindingEntity } from "../../../secrets/entities/secret-binding.entity";
import { SecretEnvironmentEntity } from "../../../secrets/entities/secret-environment.entity";
import { SecretEntity } from "../../../secrets/entities/secret.entity";
import { SecretGroupEntity } from "../../../secrets/entities/secret-group.entity";
import { SecretValueEntity } from "../../../secrets/entities/secret-value.entity";
import { SecretsService } from "../../../secrets/secrets.service";
import { serviceRegistrationTransaction } from "../../../service-ops/service-registration";
import { ApplicationSecretEnrollmentEntity } from "../../entities/application-secret-enrollment.entity";
import { DeployableAppEntity } from "../../entities/deployable-app.entity";
import { ApplicationSecretEnrollmentService } from "../application-secret-enrollment.service";
import { applicationSecretLocation, storeApplicationSecret } from "../application-secret";
import { lockDeployableApp } from "../deployable-app-lock";

const actor = { id: "test-owner" };
const origin = "https://admin.example.test";
const key = "_".padEnd(64, "a");
const clear = "test-value-not-for-evidence";
const digest = "d".repeat(64);

describe("application environment secret enrollment on SQLite", () => {
    let db: Connection;
    let appId: string;
    let secrets: SecretsService;
    let enrollment: ApplicationSecretEnrollmentService;
    let perms: string[];
    let audit: jest.Mock;
    const fixtureKey = randomBytes(32);
    const previousKey = process.env.AUTH_SECRET_ENCRYPTION_KEY;

    beforeEach(async () => {
        process.env.AUTH_SECRET_ENCRYPTION_KEY = fixtureKey.toString("base64");
        db = await createConnection({ name: randomUUID(), type: "better-sqlite3", database: ":memory:", synchronize: true,
            entities: [DeployableAppEntity, ApplicationSecretEnrollmentEntity, SecretGroupEntity, SecretEntity,
                SecretValueEntity, SecretEnvironmentEntity, SecretBindingEntity] });
        const app = await db.getRepository(DeployableAppEntity).save({
            name: "fixture", codeSourceId: "1", repoRef: "https://example.test/repo",
            manifestJson: JSON.stringify({ domains: { prod: [], stage: [] }, env: { [key]: { kind: "secret" } } }),
            manifestDigest: digest,
        });
        appId = String(app.appId);
        perms = ["platform:deploy:write", "platform:deploy:read", "deploy:prod:fixture"];
        audit = jest.fn();
        const logs = { createLog: audit } as any;
        const permissions = { findUserPermissionCodes: async () => perms } as any;
        secrets = new SecretsService(db.getRepository(SecretGroupEntity), db.getRepository(SecretEntity),
            db.getRepository(SecretValueEntity), db.getRepository(SecretEnvironmentEntity), db.getRepository(SecretBindingEntity), logs, permissions);
        enrollment = new ApplicationSecretEnrollmentService(db.getRepository(ApplicationSecretEnrollmentEntity), permissions, secrets,
            new ConfigService({ MOSAIC_ADMIN_PUBLIC_URL: origin }), logs);
    });

    afterEach(async () => {
        if (previousKey === undefined) delete process.env.AUTH_SECRET_ENCRYPTION_KEY;
        else process.env.AUTH_SECRET_ENCRYPTION_KEY = previousKey;
        await db.close();
    });

    function start() { return enrollment.start(actor, appId, "prod", key); }
    function ticket(url: string) { return new URL(url).pathname.split("/").pop()!; }
    async function form() {
        const receipt = await start();
        const token = ticket(receipt.enrollmentUrl);
        const { csrfToken } = await enrollment.form(actor, token);
        return { receipt, token, submit: () => enrollment.submit(actor, token, { csrfToken, origin, value: clear }) };
    }

    it("verifies session, rights, CSRF and origin, then atomically returns one completed receipt", async () => {
        const pending = await form();
        await expect(enrollment.form({ id: "other" }, pending.token)).rejects.toThrow("APPLICATION_SECRET_ENROLLMENT_NOT_FOUND");
        await expect(enrollment.get({ id: "other" }, pending.receipt.enrollmentId)).rejects.toThrow("APPLICATION_SECRET_ENROLLMENT_NOT_FOUND");
        await expect(enrollment.start(actor, appId, "prod", "UNKNOWN")).rejects.toThrow("ENV_NOT_SECRET_KIND");
        await expect(enrollment.start(actor, appId, "stage", key)).rejects.toThrow("DEPLOYMENT_ACCESS_DENIED");
        const { csrfToken } = await enrollment.form(actor, pending.token);
        expect(csrfToken).not.toEqual(pending.token);
        await expect(enrollment.submit(actor, pending.token, { csrfToken, origin: "https://other.test", value: clear }))
            .rejects.toThrow("APPLICATION_SECRET_ORIGIN_INVALID");
        await expect(enrollment.submit(actor, pending.token, { csrfToken: pending.token, origin, value: clear }))
            .rejects.toThrow("APPLICATION_SECRET_CSRF_INVALID");
        perms = perms.filter(permission => permission !== "platform:deploy:write");
        await expect(pending.submit()).rejects.toThrow("DEPLOYMENT_ACCESS_DENIED");
        perms.push("platform:deploy:write");
        const results = await Promise.allSettled([pending.submit(), pending.submit()]);
        expect(results.filter(result => result.status === "fulfilled")).toEqual([{ status: "fulfilled", value: origin + "/deployments" }]);
        const done = await enrollment.get(actor, pending.receipt.enrollmentId);
        expect(done).toMatchObject({ state: "completed", appId, key, envName: "prod" });
        const { ref, caller } = applicationSecretLocation(appId, key);
        expect((await secrets.readVersionedInternal(ref, "prod", caller))?.value).toBe(clear);
        expect(await secrets.readVersionedInternal(ref, "stage", caller)).toBeNull();
        expect(await db.getRepository(SecretValueEntity).count()).toBe(1);
        expect(JSON.stringify([done, audit.mock.calls, await db.getRepository(SecretValueEntity).find()])).not.toContain(clear);
        expect(JSON.stringify([done, audit.mock.calls])).not.toContain(pending.token);
    });

    it("rejects an expired ticket, a changed declaration and a stale ticket after a separate write", async () => {
        const expired = await form();
        await db.getRepository(ApplicationSecretEnrollmentEntity).update(expired.receipt.enrollmentId, { expiresAt: 1 });
        await expect(expired.submit()).rejects.toThrow("APPLICATION_SECRET_ENROLLMENT_EXPIRED");
        expect((await enrollment.get(actor, expired.receipt.enrollmentId)).state).toBe("expired");
        const changed = await form();
        await db.getRepository(DeployableAppEntity).update(appId, { manifestDigest: "e".repeat(64) });
        await expect(changed.submit()).rejects.toThrow("APPLICATION_SECRET_ENROLLMENT_CHANGED");
        const stale = await form();
        const competing = await form();
        await serviceRegistrationTransaction(db.manager, async manager => {
            const app = await lockDeployableApp(manager, appId);
            await storeApplicationSecret(secrets, manager, app, "prod", key, "newer-fixture");
        });
        await expect(competing.submit()).rejects.toThrow("APPLICATION_SECRET_ENROLLMENT_CHANGED");
        await expect(stale.submit()).rejects.toThrow("APPLICATION_SECRET_ENROLLMENT_CHANGED");
        expect(await db.getRepository(SecretValueEntity).count()).toBe(1);
        expect(applicationSecretLocation(appId, key).ref).not.toBe(applicationSecretLocation(appId, key.toUpperCase()).ref);
        expect(applicationSecretLocation(appId, key).ref).not.toBe(applicationSecretLocation("999", key).ref);
    });

    it("migrates a proven legacy value and leaves colliding or manually written values untouched", async () => {
        const apps = db.getRepository(DeployableAppEntity);
        const manifest = (env: object) => JSON.stringify({ domains: { prod: [] }, env });
        const fixture = { codeSourceId: "1", repoRef: "https://example.test/repo", manifestDigest: digest, createdAt: new Date("2020-01-01") };
        const first = await apps.save({ ...fixture, name: "foo", manifestJson: manifest({
            BAR_KEY: { kind: "secret" }, GOOD: { kind: "secret" }, MANUAL: { kind: "secret" },
        }) });
        await apps.save({ ...fixture, name: "foo-bar", manifestJson: manifest({ KEY: { kind: "secret" } }) });
        const cipher = new AuthSecretCipher(fixtureKey);
        const group = await db.getRepository(SecretGroupEntity).save({ name: "deploy-env" });
        for (const keyName of ["SEC_FOO_BAR_KEY", "SEC_FOO_GOOD", "SEC_FOO_MANUAL"]) {
            const secret = await db.getRepository(SecretEntity).save({ groupId: group.groupId, keyName,
                note: "auto-created by platform SPI", createdAt: new Date("2021-01-01") });
            await db.getRepository(SecretValueEntity).save({ ...cipher.encrypt({ [keyName]: clear }),
                secretId: secret.secretId, env: "prod", version: 1, createdAt: new Date("2021-01-01"),
                createdBy: keyName.endsWith("MANUAL") ? "admin-id" : `deploy-secret-fill:foo:${keyName.slice(8)}` });
        }
        const runner = db.createQueryRunner();
        await new ApplicationSecretEnrollment1797700000000().up(runner);
        await runner.release();
        const lookup = (name: string) => {
            const { ref, caller } = applicationSecretLocation(first.appId, name);
            return secrets.readVersionedInternal(ref, "prod", caller);
        };
        expect((await lookup("GOOD"))?.value).toBe(clear);
        expect(await lookup("BAR_KEY")).toBeNull();
        expect(await lookup("MANUAL")).toBeNull();
        expect(await db.getRepository(SecretValueEntity).count()).toBe(4);
    });
});
