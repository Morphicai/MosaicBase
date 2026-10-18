import "reflect-metadata";
import { randomUUID } from "crypto";
import { readdirSync } from "fs";
import { join } from "path";
import { createConnection } from "typeorm";
import { StorageConnections1792200000000 } from "../1792200000000-StorageConnections";
import { StorageOperationRetention1792300000000 } from "../1792300000000-StorageOperationRetention";
import { STORAGE_ENTITIES, StorageConnection, StorageRevision, MediaObject } from "../../system/oss/storage.entity";
import { OssEntity } from "../../system/oss/oss.entity";

const history = readdirSync(join(__dirname, "..")).filter(name => /^\d{13}-.+\.ts$/.test(name)).sort().flatMap(name => Object.values(require(join(__dirname, "..", name)))) as any[];

it("migrates without assigning existing media, enforces ownership/references and roundtrips exact keys", async () => {
    const connection: any = process.env.MOSAIC_STORAGE_TEST_MYSQL_PORT ? { type: "mysql", host: "127.0.0.1", port: Number(process.env.MOSAIC_STORAGE_TEST_MYSQL_PORT), username: "root", password: process.env.MOSAIC_STORAGE_TEST_MYSQL_PASSWORD, database: "storage_acceptance" } : { type: "better-sqlite3", database: ":memory:" };
    const db = await createConnection({ name: randomUUID(), ...connection, synchronize: false, entities: [...STORAGE_ENTITIES, OssEntity], migrations: history.filter(item => item !== StorageConnections1792200000000 && item !== StorageOperationRetention1792300000000) });
    try {
        await db.runMigrations();
        await db.query("INSERT INTO op_sys_oss(user_id,user_account,url,ossKey,thumbnail_url,size,type,business,location,file_key) VALUES ('existing','existing','/api/proxy/file/old','old','',4,'image/png','test','','old')");
        const runner = db.createQueryRunner(), migration = new StorageConnections1792200000000();
        await migration.up(runner); await migration.up(runner);
        const retention = new StorageOperationRetention1792300000000();
        await retention.up(runner); await retention.up(runner);
        const old = (await db.query("SELECT * FROM op_sys_oss"))[0];
        expect(old).toMatchObject({ file_key: "old", storage_id: null, owner_kind: null, status: "unbound" });
        const repo = db.getRepository(StorageConnection);
        const a = { storageId: randomUUID(), key: "local-a", name: "A", provider: "local" as const, state: "draft" as const, locator: { rootId: "default", prefix: "" }, activeRevisionId: null, rowRevision: 0, health: "unknown", healthCheckedAt: null };
        const b = { ...a, storageId: randomUUID(), key: "local-b" };
        await repo.save([a, b]);
        await expect(repo.save({ ...b, storageId: randomUUID() })).rejects.toThrow();
        const revision = { revisionId: randomUUID(), storageId: a.storageId, runtimeOptions: {}, credentialRef: null, validation: "untested" as const, validationFingerprint: null, validatedAt: null, createdBy: "test" };
        await db.getRepository(StorageRevision).save(revision);
        await expect(repo.update(b.storageId, { activeRevisionId: revision.revisionId })).rejects.toThrow();
        await repo.update(a.storageId, { activeRevisionId: revision.revisionId });
        await db.getRepository(OssEntity).update(old.id, { storageId: a.storageId, ownerKind: "admin", status: "ready" });
        const objects = db.getRepository(MediaObject);
        const object = { objectId: randomUUID(), fileId: old.id, variant: "original" as const, fileKey: "中文/%2F/Case", lookupDigest: "a".repeat(64), objectKey: "identical-key", locationKind: "original" as const, contentType: "image/png", size: 4, checksum: "b".repeat(64) };
        await objects.save(object);
        expect((await objects.findOne(object.objectId)).fileKey).toBe(object.fileKey);
        await expect(objects.save({ ...object, objectId: randomUUID(), variant: "thumbnail" })).rejects.toThrow();
        await expect(repo.delete(a.storageId)).rejects.toThrow();
        await expect(db.getRepository(OssEntity).delete(old.id)).rejects.toThrow();
        expect((await runner.getTable("op_storage_operation")).indices.map(index => index.name)).toContain("idx_storage_operation_recovery");
        expect((await runner.getTable("op_storage_operation")).indices.map(index => index.name)).toContain("idx_storage_operation_retention");
        expect((await runner.getTable("op_sys_oss")).indices.map(index => index.name)).toContain("idx_oss_owner");
        await runner.release();
    } finally { await db.close(); }
}, 120000);
