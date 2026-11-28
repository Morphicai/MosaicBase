import { randomBytes, randomUUID } from "crypto";
import { createConnection } from "typeorm";
import { join } from "path";
import { rename } from "fs/promises";
import { storageFixture, imageFile, streamBytes } from "./test-helpers/storage-fixture";
import { StorageCredential, StorageOperation, StoragePolicy, StorageRevision } from "./storage.entity";
import { StorageTransactions } from "./storage-transaction.service";
import { StorageCredentialService } from "./storage-credential.service";
import { StorageRegistry } from "./storage-registry.service";
import { StorageConfigurationService } from "./storage-configuration.service";
import { validateStorageLocator, validateRuntime } from "./storage-deployment";
import { RejectedObjectWrite, UncertainObjectWrite } from "./object-storage.driver";

const actor = { kind: "admin" as const, userId: "1", account: "admin" };
const params = () => ({ uploadId: randomUUID(), purpose: "media" as const, business: "test", accessType: "public" as const, needThumbnail: true });
describe("storage configuration and lifecycle", () => {
    let fixture: Awaited<ReturnType<typeof storageFixture>>;
    const previous = { key: process.env.MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY, endpoints: process.env.MOSAIC_STORAGE_ALLOWED_ENDPOINTS };
    beforeEach(async () => { delete process.env.MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY; process.env.MOSAIC_STORAGE_ALLOWED_ENDPOINTS = "[]"; fixture = await storageFixture(); });
    afterEach(async () => { jest.restoreAllMocks(); await fixture.close(); });
    afterAll(() => { for (const [key, value] of [["MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY", previous.key], ["MOSAIC_STORAGE_ALLOWED_ENDPOINTS", previous.endpoints]]) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } });

    it("requires a separate root key and rolls back remote creation without leaking secrets", async () => {
        const snapshot = await fixture.configuration.snapshot();
        const remote = { key: "remote", name: "Remote", provider: "s3" as const, locator: { region: "us-east-1", bucket: "private", prefix: "" }, credentials: { accessKeyId: "synthetic-access", secretAccessKey: "synthetic-secret" }, expectedConfigRevision: snapshot.configRevision };
        await expect(fixture.configuration.create(remote, actor.userId)).rejects.toThrow("STORAGE_SECRET_KEY_REQUIRED");
        expect((await fixture.configuration.snapshot()).connections).toHaveLength(1);
        process.env.MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY = randomBytes(32).toString("base64");
        const created = await fixture.configuration.create(remote, actor.userId);
        const safe = JSON.stringify(await fixture.configuration.snapshot());
        expect(safe).not.toContain("synthetic-"); expect(safe).not.toContain("ciphertext"); expect(safe).not.toContain("secretAccessKey");
        const secret = (await fixture.db.getRepository(StorageCredential).find())[0];
        expect(secret.ciphertext).toBeUndefined();
        expect(await fixture.credentials.read(fixture.db.manager, created.storageId, secret.credentialRef)).toEqual(remote.credentials);
        await expect(fixture.credentials.read(fixture.db.manager, randomUUID(), secret.credentialRef)).rejects.toThrow("STORAGE_CREDENTIAL_UNAVAILABLE");
        process.env.MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY = randomBytes(32).toString("base64");
        await expect(fixture.credentials.read(fixture.db.manager, created.storageId, secret.credentialRef)).rejects.toThrow("STORAGE_CREDENTIAL_UNAVAILABLE");
        await expect(fixture.configuration.onApplicationBootstrap()).rejects.toThrow("STORAGE_CREDENTIAL_UNAVAILABLE");
        delete process.env.MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY;
        await expect(fixture.configuration.onApplicationBootstrap()).rejects.toThrow("STORAGE_SECRET_KEY_REQUIRED");
    });
    it("enforces deployment roots/endpoint allowlists and rejects embedded secrets or paths", () => {
        expect(() => validateStorageLocator("local", { rootId: "../../etc", prefix: "" })).toThrow("INVALID_STORAGE_ROOT");
        expect(() => validateStorageLocator("local", { rootId: "default", prefix: "../unsafe" })).toThrow("INVALID_STORAGE_PREFIX");
        const locator = { endpoint: "http://127.0.0.1:9000", region: "us-east-1", bucket: "private", prefix: "" };
        expect(() => validateStorageLocator("rustfs", locator)).toThrow("STORAGE_ENDPOINT_NOT_ALLOWED");
        process.env.MOSAIC_STORAGE_ALLOWED_ENDPOINTS = JSON.stringify([locator.endpoint, "https://example.storage.supabase.co/storage/v1/s3"]);
        expect(validateStorageLocator("rustfs", locator).endpoint).toBe(locator.endpoint);
        expect(() => validateStorageLocator("r2", locator)).toThrow("INVALID_STORAGE_ENDPOINT");
        expect(() => validateStorageLocator("rustfs", { ...locator, endpoint: "http://secret@127.0.0.1:9000" })).toThrow("INVALID_STORAGE_ENDPOINT");
        expect(validateStorageLocator("supabase", { ...locator, endpoint: "https://example.storage.supabase.co/storage/v1/s3" }).endpoint).toContain("/storage/v1/s3");
        expect(() => validateRuntime({ forcePathStyle: false }, "supabase")).toThrow("SUPABASE_REQUIRES_PATH_STYLE");
    });
    it("does not activate an untested/failed revision and never redirects failed rules to the default", async () => {
        const current = await fixture.configuration.snapshot(), connection = current.connections[0];
        const next = await fixture.configuration.candidate(connection.storageId, { expectedRowRevision: connection.rowRevision }, actor.userId);
        await expect(fixture.configuration.commit({ expectedConfigRevision: current.configRevision, defaultStorageId: connection.storageId, rules: {}, changes: [{ storageId: connection.storageId, expectedRowRevision: 2, state: "enabled", revisionId: next.revisionId }] })).rejects.toThrow("STORAGE_TEST_REQUIRED");
        const originalAcquire = fixture.registry.acquire.bind(fixture.registry);
        const failed = jest.spyOn(fixture.registry, "acquire").mockImplementation(async (target, revision, kind) => { const lease = await originalAcquire(target, revision, kind); return { ...lease, driver: { ...lease.driver, put: async () => { throw new Error("Synthetic probe denied"); }, delete: lease.driver.delete.bind(lease.driver) } as any }; });
        expect((await fixture.configuration.test(connection.storageId, next.revisionId, actor.userId)).passed).toBe(false);
        failed.mockRestore();
        const afterFailure = (await fixture.configuration.snapshot()).connections[0];
        expect(afterFailure.activeRevisionId).toBe(connection.activeRevisionId);
        expect(afterFailure.health).toBe(connection.health);
        await fixture.tx.run(async (manager, policy) => { policy.rules.media = randomUUID(); });
        await expect(fixture.files.upload(imageFile(), params(), actor)).rejects.toThrow("STORAGE_CONNECTION_UNAVAILABLE");
    });
    it("requires impact confirmation for disable, enforces it on cached reads and permits draining reads", async () => {
        const file = await fixture.files.upload(imageFile(), params(), actor), current = await fixture.configuration.snapshot(), connection = current.connections[0];
        expect(await streamBytes(await fixture.files.readKey(file.fileKey))).toEqual(imageFile().buffer);
        await expect(fixture.configuration.commit({ expectedConfigRevision: current.configRevision, defaultStorageId: null, rules: {}, changes: [{ storageId: connection.storageId, expectedRowRevision: connection.rowRevision, state: "disabled" }] })).rejects.toThrow("STORAGE_IMPACT_CONFIRMATION_REQUIRED");
        await fixture.configuration.commit({ expectedConfigRevision: current.configRevision, defaultStorageId: null, rules: {}, changes: [{ storageId: connection.storageId, expectedRowRevision: connection.rowRevision, state: "draining" }] });
        expect(await streamBytes(await fixture.files.readKey(file.fileKey))).toEqual(imageFile().buffer);
        await expect(fixture.files.upload(imageFile(), params(), actor)).rejects.toThrow("STORAGE_UPLOAD_POSITION_NOT_CONFIGURED");
        const fresh = await fixture.configuration.snapshot();
        await fixture.configuration.commit({ expectedConfigRevision: fresh.configRevision, defaultStorageId: null, rules: {}, changes: [{ storageId: connection.storageId, expectedRowRevision: fresh.connections[0].rowRevision, state: "disabled", confirmAffectedFiles: 1 }] });
        await expect(fixture.files.readKey(file.fileKey)).rejects.toThrow("STORAGE_CONNECTION_UNAVAILABLE");
        await expect(fixture.configuration.remove(connection.storageId, (await fixture.configuration.snapshot()).configRevision)).rejects.toThrow("STORAGE_HAS_DEPENDENCIES");
    });
    it("does not validate or activate a candidate whose probe cleanup failed", async () => {
        const snapshot = await fixture.configuration.snapshot(), connection = snapshot.connections[0];
        const next = await fixture.configuration.candidate(connection.storageId, { expectedRowRevision: connection.rowRevision }, "1"), acquire = fixture.registry.acquire.bind(fixture.registry);
        const fault = jest.spyOn(fixture.registry, "acquire").mockImplementation(async (target, revision, kind) => {
            const lease = await acquire(target, revision, kind);
            return { ...lease, driver: { put: lease.driver.put.bind(lease.driver), head: lease.driver.head.bind(lease.driver), getStream: lease.driver.getStream.bind(lease.driver), delete: async () => { throw new Error("Synthetic cleanup denied"); } } };
        });
        const result = await fixture.configuration.test(connection.storageId, next.revisionId, "1");
        expect(result.passed).toBe(false); expect(result.cleanupPending).toBe(true);
        expect((await fixture.db.getRepository(StorageRevision).findOneOrFail(next.revisionId)).validation).toBe("failed");
        expect((await fixture.configuration.snapshot()).connections[0].activeRevisionId).toBe(connection.activeRevisionId);
        const journal = await fixture.db.getRepository(StorageOperation).findOneOrFail(result.operationId);
        expect(journal.status).toBe("pending_cleanup");
        expect(journal.objects.every(object => object.objectKey.startsWith(`._mosaic_probe/${result.operationId}/`))).toBe(true);
        fault.mockRestore();
        expect((await fixture.operations.cleanup(result.operationId, true)).complete).toBe(true);
    });
    it("holds old revision leases over both writes/registration while subsequent uploads use the new revision", async () => {
        const current = await fixture.configuration.snapshot(), connection = current.connections[0];
        const next = await fixture.configuration.candidate(connection.storageId, { expectedRowRevision: connection.rowRevision }, actor.userId);
        expect((await fixture.configuration.test(connection.storageId, next.revisionId, actor.userId)).passed).toBe(true);
        let release: () => void, entered: () => void;
        const barrier = new Promise<void>(resolve => { release = resolve; }), started = new Promise<void>(resolve => { entered = resolve; });
        const originalAcquire = fixture.registry.acquire.bind(fixture.registry), revisions: string[] = [];
        let first = true;
        jest.spyOn(fixture.registry, "acquire").mockImplementation(async (target, revision, kind) => {
            revisions.push(revision.revisionId);
            const lease = await originalAcquire(target, revision, kind), originalPut = lease.driver.put.bind(lease.driver);
            return { ...lease, driver: { put: async input => { if (first) { first = false; entered(); await barrier; } await originalPut(input); }, head: lease.driver.head.bind(lease.driver), getStream: lease.driver.getStream.bind(lease.driver), delete: lease.driver.delete.bind(lease.driver) } };
        });
        const pending = fixture.files.upload(imageFile(), params(), actor);
        await started;
        expect(fixture.registry.hasLeases(connection.storageId)).toBe(true);
        const latest = await fixture.configuration.snapshot();
        await fixture.configuration.commit({ expectedConfigRevision: latest.configRevision, defaultStorageId: connection.storageId, rules: {}, changes: [{ storageId: connection.storageId, expectedRowRevision: latest.connections[0].rowRevision, state: "enabled", revisionId: next.revisionId }] });
        release(); await pending;
        expect(revisions.slice(0, 2)).toEqual([connection.activeRevisionId, connection.activeRevisionId]);
        await fixture.files.upload(imageFile(), params(), actor);
        expect(revisions.slice(2)).toEqual([next.revisionId, next.revisionId]);
        expect(fixture.registry.hasLeases(connection.storageId)).toBe(false);
    });
    it("keeps health independent of policy/state and restores healthy metadata after the root returns", async () => {
        const snapshot = await fixture.configuration.snapshot();
        await rename(fixture.directory, fixture.directory + ".offline");
        try {
            await fixture.configuration.checkHealth();
            const unhealthy = await fixture.configuration.snapshot();
            expect(unhealthy.connections[0].health).toBe("unhealthy");
            expect(unhealthy.connections[0].state).toBe("enabled");
            expect(unhealthy.configRevision).toBe(snapshot.configRevision);
            expect(unhealthy.defaultStorageId).toBe(snapshot.defaultStorageId);
        } finally { await rename(fixture.directory + ".offline", fixture.directory); }
        await fixture.configuration.checkHealth();
        expect((await fixture.configuration.snapshot()).connections[0].health).toBe("healthy");
    });
    it("retires clients only after the last lease, including cancelled response streams", async () => {
        const file = await fixture.files.upload(imageFile(), params(), actor), snapshot = await fixture.configuration.snapshot(), connection = snapshot.connections[0];
        const revision = await fixture.db.getRepository(StorageRevision).findOneOrFail(connection.activeRevisionId);
        const lease = await fixture.registry.acquire(connection, revision, "original"), destroy = jest.fn();
        lease.driver.destroy = destroy;
        fixture.registry.retire(connection.storageId, randomUUID());
        expect(destroy).not.toHaveBeenCalled();
        lease.release(); await Promise.resolve();
        expect(destroy).toHaveBeenCalledTimes(1);
        const content = await fixture.files.readKey(file.fileKey);
        expect(fixture.registry.hasLeases(connection.storageId)).toBe(true);
        await new Promise<void>(resolve => { content.stream.once("close", resolve); content.stream.destroy(); });
        expect(fixture.registry.hasLeases(connection.storageId)).toBe(false);
    });
    it("blocks deletion while a runtime lease exists and deletes an unused draft after release", async () => {
        const snapshot = await fixture.configuration.snapshot();
        const created = await fixture.configuration.create({ key: "spare", name: "Spare", provider: "local", locator: { rootId: "default", prefix: "spare" }, expectedConfigRevision: snapshot.configRevision }, "1");
        const state = await fixture.configuration.snapshot(), connection = state.connections.find(item => item.storageId === created.storageId), revision = await fixture.db.getRepository(StorageRevision).findOneOrFail(created.revisionId);
        const lease = await fixture.registry.acquire(connection, revision, "original");
        await expect(fixture.configuration.remove(connection.storageId, state.configRevision)).rejects.toThrow("STORAGE_HAS_DEPENDENCIES");
        lease.release();
        await fixture.configuration.remove(connection.storageId, state.configRevision);
        expect((await fixture.configuration.snapshot()).connections).toHaveLength(1);
    });
    it("does not invent pending cleanup after a rejected candidate write that created no objects", async () => {
        const snapshot = await fixture.configuration.snapshot(), connection = snapshot.connections[0];
        const candidate = await fixture.configuration.candidate(connection.storageId, { expectedRowRevision: connection.rowRevision }, "1"), acquire = fixture.registry.acquire.bind(fixture.registry), deletes = jest.fn();
        jest.spyOn(fixture.registry, "acquire").mockImplementation(async (target, revision, kind) => { const lease = await acquire(target, revision, kind); return { ...lease, driver: { ...lease.driver, put: async () => { throw new RejectedObjectWrite(403); }, delete: deletes } as any }; });
        const result = await fixture.configuration.test(connection.storageId, candidate.revisionId, "1");
        expect(result.passed).toBe(false); expect(result.cleanupPending).toBe(false); expect(deletes).not.toHaveBeenCalled();
        const operation = await fixture.db.getRepository(StorageOperation).findOneOrFail(result.operationId);
        expect(operation.status).toBe("complete"); expect(operation.objects).toEqual([]);
        expect((await fixture.configuration.snapshot()).connections[0].health).toBe(connection.health);
    });
});

it("database CAS rejects one of two stale editors across independent SQLite handles", async () => {
    // Start from a new on-disk schema, not the experience database.
    const bootstrap = await storageFixture(false), file = join(bootstrap.directory, "concurrency.sqlite");
    const first = await createConnection({ ...bootstrap.db.options, name: randomUUID(), database: file } as any);
    let second;
    try {
        await first.runMigrations();
        second = await createConnection({ ...first.options, name: randomUUID() } as any);
        await first.query("PRAGMA busy_timeout=1"); await second.query("PRAGMA busy_timeout=1");
        const a = new StorageTransactions(first), b = new StorageTransactions(second);
        await a.run(async () => undefined);
        const result = await Promise.allSettled([a.run(async (_, policy) => { policy.configRevision++; policy.rules.media = "a"; }, 0), b.run(async (_, policy) => { policy.configRevision++; policy.rules.media = "b"; }, 0)]);
        expect(result.filter(item => item.status === "fulfilled")).toHaveLength(1);
        expect(result.filter(item => item.status === "rejected")).toHaveLength(1);
        expect((await first.getRepository(StoragePolicy).findOneOrFail("main")).configRevision).toBe(1);
    } finally { await second?.close(); await first.close(); await bootstrap.close(); }
});
