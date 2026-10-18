import { createHash, randomBytes, randomUUID } from "crypto";
import { writeFile, readFile } from "fs/promises";
import { join } from "path";
import { storageFixture, imageFile } from "./test-helpers/storage-fixture";
import { MediaObject, StorageCredential, StorageOperation, StorageRevision } from "./storage.entity";
import { OssEntity } from "./oss.entity";
import { RejectedObjectWrite, UncertainObjectDelete, UncertainObjectWrite } from "./object-storage.driver";

const actor = { kind: "admin" as const, userId: "1", account: "admin" };
const params = () => ({ uploadId: randomUUID(), purpose: "media" as const, business: "test", accessType: "public" as const, needThumbnail: true });
describe("durable storage operations and exact compensation", () => {
    let fixture: Awaited<ReturnType<typeof storageFixture>>;
    beforeEach(async () => { fixture = await storageFixture(); });
    afterEach(async () => { jest.restoreAllMocks(); await fixture.close(); });
    function failPut(variant: "original" | "thumbnail", uncertain = false) {
        const acquire = fixture.registry.acquire.bind(fixture.registry);
        return jest.spyOn(fixture.registry, "acquire").mockImplementation(async (connection, revision, kind) => {
            const lease = await acquire(connection, revision, kind);
            return { ...lease, driver: { put: async input => { await lease.driver.put(input); if (kind === variant) throw uncertain ? new UncertainObjectWrite() : new Error("Synthetic write failure"); }, head: lease.driver.head.bind(lease.driver), getStream: lease.driver.getStream.bind(lease.driver), delete: lease.driver.delete.bind(lease.driver) } };
        });
    }
    it.each(["original", "thumbnail"] as const)("%s failure never publishes ready and cleans only the persisted object list", async variant => {
        await writeFile(join(fixture.directory, "unrelated-object"), "keep");
        const fault = failPut(variant);
        await expect(fixture.files.upload(imageFile(), params(), actor)).rejects.toThrow("UPLOAD_CLEANUP_PENDING");
        const record = (await fixture.db.getRepository(OssEntity).find())[0];
        expect(record.status).toBe("pending");
        await expect(fixture.files.readKey(record.fileKey)).rejects.toThrow("MEDIA_NOT_READY");
        const operation = (await fixture.db.getRepository(StorageOperation).find({ kind: "upload" }))[0];
        expect(operation.status).toBe("pending_cleanup"); expect(operation.objects).toHaveLength(variant === "original" ? 1 : 2);
        fault.mockRestore();
        expect(await fixture.operations.cleanup(operation.operationId)).toEqual({ complete: true });
        expect(await fixture.db.getRepository(OssEntity).count()).toBe(0);
        expect(await fixture.db.getRepository(MediaObject).count()).toBe(0);
        for (const object of operation.objects) await expect(readFile(join(fixture.directory, object.objectKey))).rejects.toThrow();
        expect(await readFile(join(fixture.directory, "unrelated-object"), "utf8")).toBe("keep");
    });
    it("unknown upstream write results remain attention and are not automatically deleted", async () => {
        const fault = failPut("original", true);
        await expect(fixture.files.upload(imageFile(), params(), actor)).rejects.toThrow("UPLOAD_RESULT_UNKNOWN");
        fault.mockRestore();
        const operation = (await fixture.db.getRepository(StorageOperation).find({ kind: "upload" }))[0];
        expect(operation.status).toBe("attention");
        await fixture.operations.recoverRound();
        expect(await readFile(join(fixture.directory, operation.objects[0].objectKey))).toEqual(imageFile().buffer);
        await expect(fixture.operations.cleanup(operation.operationId, true)).rejects.toThrow("STORAGE_OPERATION_IN_PROGRESS");
        await fixture.db.getRepository(StorageOperation).update(operation.operationId, { leaseUntil: Date.now() - 1 });
        expect(await fixture.operations.cleanup(operation.operationId, true)).toEqual({ complete: true });
    });
    it("registration failure rolls back readiness and retains compensation ownership", async () => {
        const project = jest.spyOn(fixture.catalog, "project").mockRejectedValueOnce(new Error("Synthetic metadata publication failure"));
        await expect(fixture.files.upload(imageFile(), params(), actor)).rejects.toThrow("UPLOAD_CLEANUP_PENDING");
        project.mockRestore();
        const file = (await fixture.db.getRepository(OssEntity).find())[0];
        expect(file.status).toBe("pending");
        const operation = (await fixture.db.getRepository(StorageOperation).find({ kind: "upload" }))[0];
        expect(operation.objects).toHaveLength(2);
        expect((await fixture.operations.cleanup(operation.operationId)).complete).toBe(true);
    });
    it("resends a cleaned failed upload under the same id and target even after the default changes", async () => {
        const input = params(), fault = failPut("thumbnail");
        await expect(fixture.files.upload(imageFile(), input, actor)).rejects.toThrow("UPLOAD_CLEANUP_PENDING"); fault.mockRestore();
        const previous = (await fixture.db.getRepository(StorageOperation).find({ kind: "upload" }))[0];
        expect((await fixture.operations.cleanup(previous.operationId, true)).complete).toBe(true);
        const snapshot = await fixture.configuration.snapshot(), next = await fixture.configuration.create({ key: "new-target", name: "New target", provider: "local", locator: { rootId: "default", prefix: "new" }, expectedConfigRevision: snapshot.configRevision }, "1");
        expect((await fixture.configuration.test(next.storageId, next.revisionId, "1")).passed).toBe(true);
        await fixture.configuration.commit({ expectedConfigRevision: snapshot.configRevision + 1, defaultStorageId: next.storageId, rules: {}, changes: [{ storageId: next.storageId, expectedRowRevision: 0, state: "enabled", revisionId: next.revisionId }] });
        const result = await fixture.files.upload(imageFile(), input, actor), recovered = await fixture.db.getRepository(StorageOperation).findOneOrFail(previous.operationId);
        expect(result.storageId).toBe(previous.storageId);
        expect(recovered.revisionId).toBe(previous.revisionId);
        expect(recovered.objects.map(object => object.objectKey)).toEqual(previous.objects.map(object => object.objectKey));
        expect(recovered.status).toBe("complete"); expect(recovered.errorCode).toBeNull();
        expect((await fixture.files.upload(imageFile(), input, actor)).id).toBe(result.id);
        await fixture.files.delete(result.id, actor);
        await expect(fixture.files.upload(imageFile(), input, actor)).rejects.toThrow("UPLOAD_RESULT_NO_LONGER_AVAILABLE");
    });
    it("retains completed upload identities for at least 24 hours and blocks premature connection deletion", async () => {
        const input = params(), result = await fixture.files.upload(imageFile(), input, actor);
        await fixture.files.delete(result.id, actor);
        const snapshot = await fixture.configuration.snapshot();
        await fixture.configuration.commit({ expectedConfigRevision: snapshot.configRevision, defaultStorageId: null, rules: {}, changes: [] });
        await expect(fixture.configuration.remove(result.storageId, snapshot.configRevision + 1)).rejects.toThrow("STORAGE_UPLOAD_RESULT_RETAINED");
        const operation = (await fixture.db.getRepository(StorageOperation).find({ kind: "upload" }))[0];
        expect(Number(operation.completedAt)).toBeGreaterThan(Date.now() - 10000);
        await fixture.db.getRepository(StorageOperation).update(operation.operationId, { completedAt: Date.now() - 25 * 60 * 60 * 1000 });
        await fixture.configuration.remove(result.storageId, snapshot.configRevision + 1);
        expect((await fixture.configuration.snapshot()).connections).toHaveLength(0);
    });
    it("pauses recovery for disabled connections and retains known objects until the connection is restored", async () => {
        const fault = failPut("original");
        await expect(fixture.files.upload(imageFile(), params(), actor)).rejects.toThrow("UPLOAD_CLEANUP_PENDING"); fault.mockRestore();
        const operation = (await fixture.db.getRepository(StorageOperation).find({ kind: "upload" }))[0], snapshot = await fixture.configuration.snapshot(), connection = snapshot.connections[0];
        await fixture.configuration.commit({ expectedConfigRevision: snapshot.configRevision, defaultStorageId: null, rules: {}, changes: [{ storageId: connection.storageId, expectedRowRevision: connection.rowRevision, state: "disabled", confirmAffectedFiles: 1 }] });
        await fixture.db.getRepository(StorageOperation).update(operation.operationId, { nextAttemptAt: 0 });
        await fixture.operations.recoverRound();
        expect(await readFile(join(fixture.directory, operation.objects[0].objectKey))).toEqual(imageFile().buffer);
        expect((await fixture.db.getRepository(StorageOperation).findOneOrFail(operation.operationId)).attempts).toBe(0);
        await expect(fixture.operations.cleanup(operation.operationId, true)).rejects.toThrow("STORAGE_OPERATION_PAUSED");
        const disabled = await fixture.configuration.snapshot();
        await fixture.configuration.commit({ expectedConfigRevision: disabled.configRevision, defaultStorageId: connection.storageId, rules: {}, changes: [{ storageId: connection.storageId, expectedRowRevision: disabled.connections[0].rowRevision, state: "enabled" }] });
        expect((await fixture.operations.cleanup(operation.operationId, true)).complete).toBe(true);
    });
    it("concurrent same-operation uploads publish one file and report the in-flight duplicate", async () => {
        const input = params(), acquire = fixture.registry.acquire.bind(fixture.registry);
        let entered: () => void, release: () => void, first = true;
        const start = new Promise<void>(resolve => { entered = resolve; }), hold = new Promise<void>(resolve => { release = resolve; });
        jest.spyOn(fixture.registry, "acquire").mockImplementation(async (connection, revision, kind) => {
            const lease = await acquire(connection, revision, kind);
            return { ...lease, driver: { put: async input => { if (first) { first = false; entered(); await hold; } await lease.driver.put(input); }, head: lease.driver.head.bind(lease.driver), getStream: lease.driver.getStream.bind(lease.driver), delete: lease.driver.delete.bind(lease.driver) } };
        });
        const pending = fixture.files.upload(imageFile(), input, actor);
        await start;
        await expect(fixture.files.upload(imageFile(), input, actor)).rejects.toThrow("UPLOAD_IN_PROGRESS_OR_CLEANUP_PENDING");
        release(); await pending;
        expect(await fixture.db.getRepository(OssEntity).count()).toBe(1);
        expect(await fixture.db.getRepository(StorageOperation).count({ kind: "upload", status: "complete" })).toBe(1);
    });
    it("partial deletion retains metadata until every known object is gone, then explicit retry finalizes", async () => {
        const file = await fixture.files.upload(imageFile(), params(), actor), acquire = fixture.registry.acquire.bind(fixture.registry);
        const fault = jest.spyOn(fixture.registry, "acquire").mockImplementation(async (connection, revision, kind) => {
            const lease = await acquire(connection, revision, kind);
            return { ...lease, driver: { put: lease.driver.put.bind(lease.driver), head: lease.driver.head.bind(lease.driver), getStream: lease.driver.getStream.bind(lease.driver), delete: async input => { if (kind === "thumbnail") throw new Error("Synthetic 403"); await lease.driver.delete(input); } } };
        });
        const result = await fixture.files.delete(file.id, actor);
        expect(result.deleted).toBe(false); expect(result.cleanupPending).toBe(true);
        expect((await fixture.db.getRepository(OssEntity).findOne(file.id)).status).toBe("deleting");
        expect(await fixture.db.getRepository(MediaObject).count({ fileId: file.id })).toBe(2);
        await expect(fixture.files.readKey(file.fileKey)).rejects.toThrow("MEDIA_NOT_READY");
        fault.mockRestore();
        expect((await fixture.operations.cleanup(result.operationId, true)).complete).toBe(true);
        expect(await fixture.db.getRepository(OssEntity).findOne(file.id)).toBeUndefined();
    });
    it("bounded automatic retries stop at attention and expired running work never becomes a successful upload", async () => {
        const fault = failPut("original");
        await expect(fixture.files.upload(imageFile(), params(), actor)).rejects.toThrow("UPLOAD_CLEANUP_PENDING"); fault.mockRestore();
        const operation = (await fixture.db.getRepository(StorageOperation).find({ kind: "upload" }))[0], acquire = fixture.registry.acquire.bind(fixture.registry);
        const cleanupFault = jest.spyOn(fixture.registry, "acquire").mockImplementation(async (connection, revision, kind) => { const lease = await acquire(connection, revision, kind); return { ...lease, driver: { ...lease.driver, delete: async () => { throw new Error("Synthetic cleanup 403"); } } as any }; });
        for (let i = 0; i < 5; i++) { await fixture.db.getRepository(StorageOperation).update(operation.operationId, { nextAttemptAt: 0 }); await fixture.operations.recoverRound(); }
        expect(await fixture.db.getRepository(StorageOperation).findOne(operation.operationId)).toMatchObject({ status: "attention", attempts: 5 });
        cleanupFault.mockRestore();
        await fixture.db.getRepository(StorageOperation).update(operation.operationId, { status: "running", leaseUntil: Date.now() - 1, leaseToken: randomUUID() });
        await fixture.operations.recoverRound();
        expect(await fixture.db.getRepository(StorageOperation).findOne(operation.operationId)).toMatchObject({ status: "attention", errorCode: "UPSTREAM_RESULT_UNKNOWN" });
        expect((await fixture.db.getRepository(OssEntity).find())[0].status).toBe("pending");
    });
    it("unknown delete outcomes stop automatic retries and preserve ownership for explicit recovery", async () => {
        const file = await fixture.files.upload(imageFile(), params(), actor), acquire = fixture.registry.acquire.bind(fixture.registry);
        const fault = jest.spyOn(fixture.registry, "acquire").mockImplementation(async (connection, revision, kind) => {
            const lease = await acquire(connection, revision, kind);
            return { ...lease, driver: { ...lease.driver, delete: async () => { throw new UncertainObjectDelete(); } } as any };
        });
        const result = await fixture.files.delete(file.id, actor); fault.mockRestore();
        expect(result.deleted).toBe(false);
        expect(await fixture.db.getRepository(StorageOperation).findOneOrFail(result.operationId)).toMatchObject({ status: "attention", errorCode: "UPSTREAM_RESULT_UNKNOWN" });
        await fixture.operations.recoverRound();
        expect((await fixture.db.getRepository(OssEntity).findOneOrFail(file.id)).status).toBe("deleting");
        await expect(fixture.operations.cleanup(result.operationId, true)).rejects.toThrow("STORAGE_OPERATION_IN_PROGRESS");
        await fixture.db.getRepository(StorageOperation).update(result.operationId, { leaseUntil: Date.now() - 1 });
        expect((await fixture.operations.cleanup(result.operationId, true)).complete).toBe(true);
    });
    it("finds older unfinished work before pagination rather than hiding it behind completed history", async () => {
        const fault = failPut("original");
        await expect(fixture.files.upload(imageFile(), params(), actor)).rejects.toThrow("UPLOAD_CLEANUP_PENDING"); fault.mockRestore();
        const pending = (await fixture.db.getRepository(StorageOperation).find({ kind: "upload" }))[0];
        await fixture.db.getRepository(StorageOperation).update(pending.operationId, { createdAt: 0 });
        for (let index = 0; index < 22; index++) await fixture.files.upload(imageFile(), { ...params(), needThumbnail: false }, actor);
        expect((await fixture.operations.list()).items.some(item => item.operationId === pending.operationId)).toBe(false);
        const unfinished = await fixture.operations.list({ status: "unfinished", pageSize: 1 });
        expect(unfinished.total).toBe(1); expect(unfinished.items[0].operationId).toBe(pending.operationId);
        expect(unfinished.items[0]).not.toHaveProperty("objects");
        const first = await fixture.operations.list({ status: "complete", page: 1, pageSize: 1 }), second = await fixture.operations.list({ status: "complete", page: 2, pageSize: 1 });
        expect(first.items[0].operationId).not.toBe(second.items[0].operationId);
        await expect(fixture.operations.list({ status: "invalid" as any })).rejects.toThrow("INVALID_STORAGE_OPERATION_QUERY");
    });
    it("retains immutable old credential/revision snapshots while unfinished work references them", async () => {
        const previousKey = process.env.MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY;
        process.env.MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY = randomBytes(32).toString("base64");
        try {
            const snapshot = await fixture.configuration.snapshot(), oldSecret = { accessKeyId: "synthetic-old-access", secretAccessKey: "synthetic-old-secret" };
            const created = await fixture.configuration.create({ key: "remote-retention", name: "Remote retention", provider: "s3", locator: { region: "us-east-1", bucket: "private-test", prefix: "" }, credentials: oldSecret, expectedConfigRevision: snapshot.configRevision }, "1");
            const first = await fixture.db.getRepository(StorageRevision).findOneOrFail(created.revisionId), operationId = randomUUID();
            await fixture.tx.run(async manager => {
                await manager.getRepository(StorageOperation).insert({ operationId, kind: "probe", actorScope: "admin:1", clientOperationId: operationId, fingerprint: "a".repeat(64), storageId: created.storageId, revisionId: first.revisionId, fileId: null, objects: [{ objectKey: `._mosaic_probe/${operationId}/original`, locationKind: "original", size: 1, contentType: "application/octet-stream", checksum: createHash("sha256").update("x").digest("hex") }], status: "attention", leaseToken: null, leaseUntil: null, attempts: 0, nextAttemptAt: Date.now(), errorCode: "UPSTREAM_RESULT_UNKNOWN", createdAt: Date.now() });
            });
            await fixture.configuration.candidate(created.storageId, { expectedRowRevision: 0, credentials: { accessKeyId: "synthetic-new-access", secretAccessKey: "synthetic-new-secret" } }, "1");
            await expect(fixture.configuration.remove(created.storageId, (await fixture.configuration.snapshot()).configRevision)).rejects.toThrow("STORAGE_HAS_DEPENDENCIES");
            expect(await fixture.db.getRepository(StorageCredential).count({ storageId: created.storageId })).toBe(2);
            expect(await fixture.credentials.read(fixture.db.manager, created.storageId, first.credentialRef)).toEqual(oldSecret);
        } finally { if (previousKey === undefined) delete process.env.MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY; else process.env.MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY = previousKey; }
    });
    it("closes a definitively rejected first write without phantom files or unauthorized cleanup requests", async () => {
        const acquire = fixture.registry.acquire.bind(fixture.registry), deletes = jest.fn();
        jest.spyOn(fixture.registry, "acquire").mockImplementation(async (connection, revision, kind) => {
            const lease = await acquire(connection, revision, kind);
            return { ...lease, driver: { ...lease.driver, put: async () => { throw new RejectedObjectWrite(403); }, delete: deletes } as any };
        });
        await expect(fixture.files.upload(imageFile(), params(), actor)).rejects.toThrow("STORAGE_WRITE_REJECTED");
        expect(await fixture.db.getRepository(OssEntity).count()).toBe(0);
        expect(await fixture.db.getRepository(MediaObject).count()).toBe(0);
        const journal = (await fixture.db.getRepository(StorageOperation).find({ kind: "upload" }))[0];
        expect(journal.status).toBe("complete"); expect(journal.errorCode).toBe("STORAGE_WRITE_REJECTED"); expect(journal.objects).toEqual([]);
        await fixture.operations.recoverRound(); expect(deletes).not.toHaveBeenCalled();
    });
});
