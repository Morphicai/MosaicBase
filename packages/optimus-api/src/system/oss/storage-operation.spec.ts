import { randomUUID } from "crypto";
import { writeFile, readFile } from "fs/promises";
import { join } from "path";
import { storageFixture, imageFile } from "./test-helpers/storage-fixture";
import { MediaObject, StorageOperation } from "./storage.entity";
import { OssEntity } from "./oss.entity";
import { UncertainObjectWrite } from "./object-storage.driver";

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
        expect(operation.status).toBe("pending_cleanup"); expect(operation.objects).toHaveLength(2);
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
});
