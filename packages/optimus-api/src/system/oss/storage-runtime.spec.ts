import { randomUUID, createHash } from "crypto";
import { writeFile, mkdir, readFile, symlink, rename, rm } from "fs/promises";
import { join } from "path";
import { storageFixture, imageFile, streamBytes } from "./test-helpers/storage-fixture";
import { MediaObject, StorageConnection, StorageOperation, StoragePolicy, StorageRevision } from "./storage.entity";
import { OssEntity } from "./oss.entity";
import { publicFileUrl } from "./file-key";
import { LocalStorageService } from "./local-storage.service";
import { StorageRegistry } from "./storage-registry.service";
import { SiteEntity } from "../site/site.entity";

const admin = { kind: "admin" as const, userId: "1", account: "admin" };
const input = () => ({ uploadId: randomUUID(), purpose: "media" as const, business: "test", accessType: "public" as const, needThumbnail: true });

describe("multi-connection file runtime (real local bytes and migrations)", () => {
    let fixture: Awaited<ReturnType<typeof storageFixture>>;
    beforeEach(async () => { fixture = await storageFixture(); });
    afterEach(async () => { await fixture.close(); });

    it("bootstraps once without Redis/key and preserves a deliberately empty default", async () => {
        const snapshot = await fixture.configuration.snapshot();
        expect(snapshot.connections).toHaveLength(1);
        await fixture.configuration.commit({ expectedConfigRevision: snapshot.configRevision, defaultStorageId: null, rules: {}, changes: [] });
        await fixture.configuration.onApplicationBootstrap();
        expect((await fixture.configuration.snapshot()).defaultStorageId).toBeNull();
        await expect(fixture.files.upload(imageFile(), input(), admin)).rejects.toThrow("STORAGE_UPLOAD_POSITION_NOT_CONFIGURED");
    });
    it("registers exact originals/thumbnails, streams the actual bytes and deletes both", async () => {
        const file = imageFile(), result = await fixture.files.upload(file, input(), admin);
        expect(result.status).toBe("ready"); expect(result.thumbnail_url).toMatch(/^\/api\/proxy\/file\//);
        expect(await streamBytes(await fixture.files.readKey(result.fileKey))).toEqual(file.buffer);
        const thumbKey = decodeURIComponent(result.thumbnail_url.split("/api/proxy/file/")[1]);
        const thumb = await streamBytes(await fixture.files.readKey(thumbKey));
        expect(thumb.subarray(0, 3)).toEqual(Buffer.from([255, 216, 255]));
        const objects = await fixture.db.getRepository(MediaObject).find({ fileId: result.id });
        expect(objects).toHaveLength(2);
        expect((await fixture.files.delete(result.id, admin)).deleted).toBe(true);
        for (const object of objects) await expect(readFile(join(fixture.directory, object.objectKey))).rejects.toThrow();
        expect(await fixture.db.getRepository(OssEntity).findOne(result.id)).toBeUndefined();
    });
    it("isolates private admin/client identities and client realms, including thumbnail access", async () => {
        const result = await fixture.files.upload(imageFile(), { ...input(), accessType: "private" }, admin);
        await expect(fixture.files.readKey(result.fileKey)).rejects.toThrow("MEDIA_OWNER_REQUIRED");
        await expect(fixture.files.readFile(result.id, "original", { ...admin, userId: "2" })).rejects.toThrow("MEDIA_OWNER_REQUIRED");
        await expect(fixture.files.readFile(result.id, "original", { ...admin, kind: "client", realm: "public" })).rejects.toThrow("MEDIA_OWNER_REQUIRED");
        expect(await streamBytes(await fixture.files.readFile(result.id, "thumbnail", admin))).not.toHaveLength(0);
        const client = { ...admin, kind: "client" as const, realm: "public" };
        const owned = await fixture.files.upload(imageFile(), { ...input(), purpose: "client-media", accessType: "private" }, client);
        await expect(fixture.files.readFile(owned.id, "original", admin)).rejects.toThrow("MEDIA_OWNER_REQUIRED");
        await expect(fixture.files.readFile(owned.id, "original", { ...client, realm: "other" })).rejects.toThrow("MEDIA_OWNER_REQUIRED");
        expect(await streamBytes(await fixture.files.readFile(owned.id, "original", client))).toEqual(imageFile().buffer);
    });
    it("makes a lost-response retry idempotent and rejects changed content under the same upload id", async () => {
        const params = input();
        const result = await fixture.files.upload(imageFile(), params, admin);
        expect((await fixture.files.upload(imageFile(), params, admin)).id).toBe(result.id);
        await expect(fixture.files.upload(imageFile(), { ...params, business: "different" }, admin)).rejects.toThrow("UPLOAD_ID_CONTENT_CONFLICT");
        expect(await fixture.db.getRepository(OssEntity).count()).toBe(1);
        const second = await fixture.files.upload(imageFile(), params, { ...admin, userId: "2" });
        expect(second.id).not.toBe(result.id);
    });
    it("applies defaults atomically while retaining the old connection's bytes", async () => {
        const old = await fixture.files.upload(imageFile(), input(), admin), snapshot = await fixture.configuration.snapshot();
        const next = await fixture.configuration.create({ key: "second", name: "Second", provider: "local", locator: { rootId: "default", prefix: "second" }, expectedConfigRevision: snapshot.configRevision }, admin.userId);
        expect((await fixture.configuration.test(next.storageId, next.revisionId, admin.userId)).passed).toBe(true);
        const current = await fixture.configuration.snapshot();
        await fixture.configuration.commit({ expectedConfigRevision: current.configRevision, defaultStorageId: next.storageId, rules: {}, changes: [{ storageId: next.storageId, expectedRowRevision: 0, state: "enabled", revisionId: next.revisionId }] });
        const fresh = await fixture.files.upload(imageFile(), input(), admin);
        expect(fresh.storageId).toBe(next.storageId); expect(old.storageId).not.toBe(fresh.storageId);
        expect(await streamBytes(await fixture.files.readKey(old.fileKey))).toEqual(imageFile().buffer);
        expect(await streamBytes(await fixture.files.readKey(fresh.fileKey))).toEqual(imageFile().buffer);
        await expect(fixture.configuration.commit({ expectedConfigRevision: current.configRevision, defaultStorageId: null, rules: {}, changes: [] })).rejects.toThrow("STORAGE_CONFIG_CONFLICT");
    });
    it("rejects unsafe local keys and symbolic links instead of decoding them again", async () => {
        const driver = new LocalStorageService(fixture.directory, (await fixture.configuration.snapshot()).connections[0].locator.rootIdentity);
        await expect(driver.put({ objectKey: "../escape", locationKind: "original", bytes: Buffer.from("bad"), contentType: "text/plain" })).rejects.toThrow();
        await symlink(fixture.directory, join(fixture.directory, "linked"));
        await expect(driver.put({ objectKey: "linked/escape", locationKind: "original", bytes: Buffer.from("bad"), contentType: "text/plain" })).rejects.toThrow("Unsafe object path");
        await driver.put({ objectKey: "%2F-exact", locationKind: "original", bytes: Buffer.from("exact"), contentType: "text/plain" });
        expect(await readFile(join(fixture.directory, "%2F-exact"), "utf8")).toBe("exact");
    });
    it("reports stored deployment constraints as unavailable after a restart without changing saved ownership", async () => {
        const snapshot = await fixture.configuration.snapshot();
        const connection = await fixture.db.getRepository(StorageConnection).findOne(snapshot.defaultStorageId);
        const revision = await fixture.db.getRepository(StorageRevision).findOne(connection.activeRevisionId);
        process.env.MOSAIC_STORAGE_LOCAL_ROOTS = JSON.stringify({ replacement: fixture.directory });
        const restarted = new StorageRegistry(fixture.db, fixture.credentials);
        try {
            await expect(restarted.acquire(connection, revision, "original")).rejects.toMatchObject({ status: 503, message: "STORAGE_DEPLOYMENT_CONFIGURATION_UNAVAILABLE" });
            expect((await fixture.db.getRepository(StorageConnection).findOne(connection.storageId)).locator).toEqual(connection.locator);
        } finally { restarted.onModuleDestroy(); }
    });
    it("rejects a missing/replaced local volume instead of creating a new empty upload position", async () => {
        const file = await fixture.files.upload(imageFile(), input(), admin), original = fixture.directory + ".original";
        await rename(fixture.directory, original); await mkdir(fixture.directory);
        try {
            await fixture.configuration.onApplicationBootstrap();
            expect((await fixture.configuration.snapshot()).connections[0].health).toBe("unhealthy");
            await expect(fixture.files.readKey(file.fileKey)).rejects.toThrow("STORAGE_LOCAL_ROOT_UNAVAILABLE");
            await expect(fixture.files.upload(imageFile(), input(), admin)).rejects.toThrow("UPLOAD_CLEANUP_PENDING");
            expect(await fixture.db.getRepository(OssEntity).count({ status: "ready" })).toBe(1);
        } finally { await rm(fixture.directory, { recursive: true, force: true }); await rename(original, fixture.directory); }
        await fixture.configuration.checkHealth();
        expect(await streamBytes(await fixture.files.readKey(file.fileKey))).toEqual(imageFile().buffer);
        for (const operation of await fixture.db.getRepository(StorageOperation).find({ status: "pending_cleanup" })) expect((await fixture.operations.cleanup(operation.operationId, true)).complete).toBe(true);
    });
});

describe("explicit existing-media conversion", () => {
    let fixture: Awaited<ReturnType<typeof storageFixture>>;
    beforeEach(async () => { fixture = await storageFixture(); });
    afterEach(async () => { await fixture.close(); });
    async function existing(fileKey: string) {
        const bytes = imageFile().buffer, thumbKey = `${fileKey}.__thumb.jpg`;
        await mkdir(join(fixture.directory, "legacy"), { recursive: true });
        await writeFile(join(fixture.directory, "legacy", "original"), bytes); await writeFile(join(fixture.directory, "legacy", "thumbnail"), bytes);
        return fixture.db.getRepository(OssEntity).save({ status: "unbound", storageId: null, ownerKind: null, ownerRealm: null, fileKey, ossKey: fileKey, userId: "1", userAccount: "admin", accessType: "public", url: publicFileUrl(fileKey) + "?provider=local", thumbnail_url: publicFileUrl(thumbKey), originalName: "existing.png", size: bytes.length, type: "image/png", business: "legacy", location: "", storageProvider: "local" });
    }
    async function mapping(id: number) {
        const inventory = await fixture.inventory.inventory(), item = inventory.records.find(record => record.fileId === id);
        return { fileId: id, recordFingerprint: item.recordFingerprint, storageId: (await fixture.configuration.snapshot()).defaultStorageId, ownerKind: "admin" as const, ownerRealm: null, objects: (["original", "thumbnail"] as const).map(variant => ({ variant, locationKind: variant, fileKey: variant === "original" ? item.fileKey : decodeURIComponent(item.thumbnailUrl.split("/api/proxy/file/")[1]), objectKey: `legacy/${variant}`, checksum: createHash("sha256").update(imageFile().buffer).digest("hex"), size: imageFile().size, contentType: "image/png" })) };
    }
    it("requires an explicit map, keeps id/URLs/encoded keys and verifies both actual objects", async () => {
        const file = await existing("legacy/中文/%2F/Case.png");
        await expect(fixture.files.upload(imageFile(), input(), admin)).rejects.toThrow("STORAGE_SETUP_REQUIRED");
        const before = { id: file.id, url: file.url, thumbnail_url: file.thumbnail_url };
        expect(await fixture.inventory.apply([await mapping(file.id)])).toEqual({ applied: 1 });
        expect(await fixture.db.getRepository(OssEntity).findOne(file.id)).toMatchObject(before);
        expect(await streamBytes(await fixture.files.readKey(file.fileKey))).toEqual(imageFile().buffer);
        expect(await streamBytes(await fixture.files.readKey(file.fileKey + ".__thumb.jpg"))).toEqual(imageFile().buffer);
        await fixture.db.getRepository(SiteEntity).save({ key: "main", config: { logoUrl: file.url } as any, updatedBy: "1" });
        await expect(fixture.files.delete(file.id, admin)).rejects.toThrow("MEDIA_REFERENCED_BY_SITE");
    });
    it("allows the same physical key under distinct, explicitly mapped platform identities", async () => {
        const one = await existing("platform-a"), two = await existing("platform-b");
        const secondary = join(fixture.directory, "secondary");
        const otherBytes: Buffer = await require("sharp")({ create: { width: 3, height: 2, channels: 4, background: "#d05544" } }).png().toBuffer();
        await mkdir(join(secondary, "legacy"), { recursive: true });
        await writeFile(join(secondary, "legacy", "original"), otherBytes); await writeFile(join(secondary, "legacy", "thumbnail"), otherBytes);
        await fixture.db.getRepository(OssEntity).update(two.id, { size: otherBytes.length });
        process.env.MOSAIC_STORAGE_LOCAL_ROOTS = JSON.stringify({ default: fixture.directory, secondary });
        const before = await fixture.configuration.snapshot();
        const created = await fixture.configuration.create({ key: "secondary", name: "Secondary", provider: "local", locator: { rootId: "secondary", prefix: "" }, expectedConfigRevision: before.configRevision }, "1");
        expect((await fixture.configuration.test(created.storageId, created.revisionId, "1")).passed).toBe(true);
        await fixture.configuration.commit({ expectedConfigRevision: before.configRevision + 1, defaultStorageId: before.defaultStorageId, rules: {}, changes: [{ storageId: created.storageId, expectedRowRevision: 0, state: "enabled", revisionId: created.revisionId }] });
        const secondMapping = { ...await mapping(two.id), storageId: created.storageId };
        secondMapping.objects = secondMapping.objects.map(object => ({ ...object, size: otherBytes.length, checksum: createHash("sha256").update(otherBytes).digest("hex") }));
        await fixture.inventory.apply([await mapping(one.id), secondMapping]);
        expect(await streamBytes(await fixture.files.readKey(one.fileKey))).toEqual(imageFile().buffer);
        expect(await streamBytes(await fixture.files.readKey(two.fileKey))).toEqual(otherBytes);
        expect((await fixture.db.getRepository(MediaObject).find({ variant: "original" })).map(item => item.objectKey)).toEqual(["legacy/original", "legacy/original"]);
    });
    it("rejects two owners of the same actual object without partial assignment", async () => {
        const one = await existing("alias-a"), two = await existing("alias-b");
        await expect(fixture.inventory.apply([await mapping(one.id), await mapping(two.id)])).rejects.toThrow("AMBIGUOUS_PHYSICAL_OBJECT_OWNER");
        expect(await fixture.db.getRepository(MediaObject).count()).toBe(0);
    });
    it("rejects ambiguity and a bad checksum without assigning any row in the batch", async () => {
        const one = await existing("one"), two = await existing("two"), maps = [await mapping(one.id), await mapping(two.id)];
        maps[1].objects[0].checksum = "0".repeat(64);
        await expect(fixture.inventory.apply(maps)).rejects.toThrow("MEDIA_OBJECT_CHECKSUM_MISMATCH");
        expect(await fixture.db.getRepository(MediaObject).count()).toBe(0);
        await existing("one");
        await expect(fixture.inventory.apply([maps[0]])).rejects.toThrow("AMBIGUOUS_PLATFORM_FILE_KEY");
        expect(await fixture.db.getRepository(OssEntity).count({ status: "unbound" })).toBe(3);
    });
});
