import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { createHash, randomUUID } from "crypto";
import { Connection } from "typeorm";
import { OssEntity } from "./oss.entity";
import { MediaObject, StorageConnection, StorageRevision, LocationKind } from "./storage.entity";
import { StorageTransactions } from "./storage-transaction.service";
import { StorageRegistry } from "./storage-registry.service";
import { fileKeyDigest, keyFromPublicUrl } from "./file-key";
import { MEDIA_DATABASE } from "./media-database";

export interface FileMapping {
    fileId: number;
    recordFingerprint: string;
    storageId: string;
    ownerKind: "admin" | "client";
    ownerRealm: string | null;
    objects: { variant: LocationKind; fileKey: string; objectKey: string; locationKind: LocationKind; checksum: string; size: number; contentType: string }[];
}
const fingerprint = (file: OssEntity) => createHash("sha256").update(JSON.stringify([file.id, file.fileKey, file.url, file.thumbnail_url, file.userId, file.accessType, file.size, file.type])).digest("hex");
function physicalIdentity(connection: StorageConnection, object: { objectKey: string; locationKind: LocationKind }) {
    const locator = connection.locator;
    return JSON.stringify([connection.provider === "local" ? ["local", locator.rootIdentity] : [connection.provider === "aliyun" ? "aliyun" : "s3", locator.endpoint || locator.region, object.locationKind === "thumbnail" ? locator.thumbnailBucket || locator.bucket : locator.bucket], object.objectKey]);
}

/** Explicit one-time ownership conversion. No provider inference, URL aliases, object copies or network in DDL. */
@Injectable()
export class StorageInventoryService {
    constructor(@Inject(MEDIA_DATABASE) private readonly db: Connection, private readonly tx: StorageTransactions, private readonly registry: StorageRegistry) {}
    async inventory() {
        const records = await this.db.getRepository(OssEntity).find({ status: "unbound" });
        const counts = new Map<string, number>();
        for (const record of records) counts.set(record.fileKey, (counts.get(record.fileKey) || 0) + 1);
        return { total: records.length, records: records.map(record => ({ fileId: record.id, recordFingerprint: fingerprint(record), fileKey: record.fileKey, originalUrl: record.url, thumbnailUrl: record.thumbnail_url, userId: record.userId, providerHint: record.storageProvider, size: record.size, type: record.type, duplicateKey: counts.get(record.fileKey) > 1, required: ["storageId", "ownerKind", "ownerRealm", "explicit original/thumbnail object mapping and byte checksum"] })) };
    }
    async apply(mappings: FileMapping[]): Promise<{ applied: number }> {
        if (!Array.isArray(mappings) || !mappings.length || mappings.length > 500 || new Set(mappings.map(item => item.fileId)).size !== mappings.length) throw new BadRequestException("INVALID_STORAGE_MAPPING");
        const digests = new Set<string>();
        const verified: { mapping: FileMapping; revisionId: string }[] = [];
        for (const mapping of mappings) {
            const file = await this.db.getRepository(OssEntity).findOne(mapping.fileId);
            if (!file) throw new NotFoundException("MEDIA_NOT_FOUND");
            if (file.status !== "unbound" || fingerprint(file) !== mapping.recordFingerprint) throw new ConflictException("STORAGE_MAPPING_SOURCE_CHANGED");
            if (!["admin", "client"].includes(mapping.ownerKind) || (mapping.ownerKind === "client" ? !mapping.ownerRealm || mapping.ownerRealm.length > 64 : mapping.ownerRealm !== null)) throw new BadRequestException("EXPLICIT_MEDIA_OWNER_REQUIRED");
            if (!Array.isArray(mapping.objects) || mapping.objects.length !== (file.thumbnail_url ? 2 : 1) || mapping.objects.filter(item => item.variant === "original").length !== 1 || (file.thumbnail_url && mapping.objects.filter(item => item.variant === "thumbnail").length !== 1)) throw new BadRequestException("EXPLICIT_MEDIA_OBJECT_MAPPING_REQUIRED");
            const connection = await this.db.getRepository(StorageConnection).findOne(mapping.storageId);
            const revision = connection?.activeRevisionId ? await this.db.getRepository(StorageRevision).findOne(connection.activeRevisionId) : null;
            if (!connection || !revision || !["enabled", "draining"].includes(connection.state)) throw new BadRequestException("STORAGE_MAPPING_CONNECTION_UNAVAILABLE");
            for (const object of mapping.objects) {
                const expectedKey = object.variant === "original" ? file.fileKey : keyFromPublicUrl(file.thumbnail_url);
                if (!expectedKey || object.fileKey !== expectedKey || !["original", "thumbnail"].includes(object.locationKind) || !/^[a-f0-9]{64}$/.test(object.checksum) || !Number.isInteger(object.size) || object.size < 1 || object.size > 10 * 1024 * 1024 || typeof object.contentType !== "string" || object.contentType.length > 100) throw new BadRequestException("INVALID_MEDIA_OBJECT_MAPPING");
                if (object.variant === "original" && (object.size !== file.size || object.contentType !== file.type)) throw new BadRequestException("MEDIA_OBJECT_METADATA_MISMATCH");
                const digest = fileKeyDigest(object.fileKey);
                if (digests.has(digest) || await this.db.getRepository(MediaObject).findOne({ lookupDigest: digest })) throw new ConflictException("AMBIGUOUS_PLATFORM_FILE_KEY");
                digests.add(digest);
                // Detect another unbound row even if the operator accidentally omitted it from this batch.
                const duplicates = await this.db.getRepository(OssEntity).find({ fileKey: object.fileKey });
                if (duplicates.some(item => String(item.id) !== String(file.id) && item.fileKey === object.fileKey)) throw new ConflictException("AMBIGUOUS_PLATFORM_FILE_KEY");
                const lease = await this.registry.acquire(connection, revision, object.locationKind);
                try {
                    if ((await lease.driver.head(object)).size !== object.size) throw new BadRequestException("MEDIA_OBJECT_SIZE_MISMATCH");
                    const stream = await lease.driver.getStream(object), checksum = createHash("sha256");
                    let size = 0;
                    const timer = setTimeout(() => stream.destroy(new Error("Mapping read timeout")), 15000);
                    try { for await (const chunk of stream) { size += chunk.length; if (size > object.size) throw new BadRequestException("MEDIA_OBJECT_SIZE_MISMATCH"); checksum.update(chunk); } }
                    finally { clearTimeout(timer); stream.destroy(); }
                    if (size !== object.size || checksum.digest("hex") !== object.checksum) throw new BadRequestException("MEDIA_OBJECT_CHECKSUM_MISMATCH");
                } finally { lease.release(); }
            }
            verified.push({ mapping, revisionId: revision.revisionId });
        }
        // All supplied sources/objects must verify before any media row is assigned.
        await this.tx.run(async manager => {
            const connections = new Map((await manager.getRepository(StorageConnection).find()).map(connection => [connection.storageId, connection]));
            const fileConnections = new Map((await manager.getRepository(OssEntity).find()).map(file => [String(file.id), connections.get(file.storageId)]));
            const existingObjects = await manager.getRepository(MediaObject).find();
            const physical = new Set(existingObjects.map(object => physicalIdentity(fileConnections.get(String(object.fileId)), object)));
            for (const { mapping, revisionId } of verified) {
                const file = await manager.getRepository(OssEntity).findOneOrFail(mapping.fileId);
                const connection = await manager.getRepository(StorageConnection).findOneOrFail(mapping.storageId);
                if (file.status !== "unbound" || fingerprint(file) !== mapping.recordFingerprint || connection.activeRevisionId !== revisionId || !["enabled", "draining"].includes(connection.state)) throw new ConflictException("STORAGE_MAPPING_SOURCE_CHANGED");
                for (const object of mapping.objects) {
                    if (await manager.getRepository(MediaObject).findOne({ lookupDigest: fileKeyDigest(object.fileKey) })) throw new ConflictException("AMBIGUOUS_PLATFORM_FILE_KEY");
                    const identity = physicalIdentity(connection, object);
                    if (physical.has(identity)) throw new ConflictException("AMBIGUOUS_PHYSICAL_OBJECT_OWNER");
                    physical.add(identity);
                    await manager.getRepository(MediaObject).insert({ ...object, objectId: randomUUID(), fileId: file.id, lookupDigest: fileKeyDigest(object.fileKey) });
                }
                await manager.getRepository(OssEntity).update(file.id, { storageId: mapping.storageId, ownerKind: mapping.ownerKind, ownerRealm: mapping.ownerRealm, status: "ready", storageProvider: connection.provider });
            }
        });
        return { applied: verified.length };
    }
}
