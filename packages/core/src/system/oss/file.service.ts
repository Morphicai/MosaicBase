import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { createHash, randomUUID } from "crypto";
import { Readable } from "stream";
import { Connection } from "typeorm";
import { OssEntity } from "./oss.entity";
import { FileActor, FileCatalog } from "./file-catalog.service";
import { MediaObject, StorageConnection, StorageOperation, StoragePurpose, StorageRevision, StoredObject, LocationKind } from "./storage.entity";
import { StorageConfigurationService } from "./storage-configuration.service";
import { StorageRegistry } from "./storage-registry.service";
import { StorageTransactions } from "./storage-transaction.service";
import { StorageOperationService } from "./storage-operation.service";
import { fileKeyDigest, publicFileUrl } from "./file-key";
import { UploadExtraParamsDto } from "./dto/upload-file-oss.dto";
import { validateUpload } from "./utils/upload-validation";
import { jpegThumbnail } from "./utils/jpeg-thumbnail";
import { RejectedObjectWrite, UncertainObjectWrite } from "./object-storage.driver";
import { isContentMediaDatabase, MEDIA_DATABASE } from "./media-database";

const hash = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

@Injectable()
export class FileService {
    constructor(@Inject(MEDIA_DATABASE) private readonly db: Connection, private readonly tx: StorageTransactions, private readonly configuration: StorageConfigurationService, private readonly registry: StorageRegistry, private readonly catalog: FileCatalog, private readonly operations: StorageOperationService) {}

    async upload(file: Express.Multer.File, input: UploadExtraParamsDto, actor: FileActor) {
        if (!actor.userId || (actor.kind === "client" && !actor.realm)) throw new ForbiddenException("MEDIA_OWNER_REQUIRED");
        const accessType = input.accessType || "private", purpose: StoragePurpose = actor.kind === "client" ? "client-media" : input.purpose;
        if (actor.kind === "client" && (input.purpose !== "client-media" || accessType === "public")) throw new ForbiddenException("CLIENT_UPLOAD_PURPOSE_FORBIDDEN");
        validateUpload(file, accessType, purpose === "media" && isContentMediaDatabase(this.db));
        const name = normalizeMulterFilename(file.originalname).split(/[\\/]/).pop().replace(/[\x00-\x1f\x7f]/g, "").slice(0, 255);
        const thumbnailOptions = { width: input.width || 200, height: input.height || 200, quality: input.quality || 80 };
        const thumbnail = input.needThumbnail ? await jpegThumbnail(file.buffer, thumbnailOptions) : null;
        const fingerprint = hash(JSON.stringify([actor.kind, actor.realm || "", actor.userId, purpose, input.business, accessType, name, hash(file.buffer), file.mimetype, thumbnail ? thumbnailOptions : null]));
        const actorScope = `${actor.kind}:${actor.realm || ""}:${actor.userId}`;
        const operationId = randomUUID(), leaseToken = randomUUID();
        const admission = await this.tx.run(async (manager, policy) => {
            const existing = await manager.getRepository(StorageOperation).findOne({ actorScope, clientOperationId: input.uploadId });
            if (existing) {
                if (existing.fingerprint !== fingerprint) throw new ConflictException("UPLOAD_ID_CONTENT_CONFLICT");
                if (existing.status !== "complete") throw new ConflictException({ message: "UPLOAD_IN_PROGRESS_OR_CLEANUP_PENDING", operationId: existing.operationId });
                if (existing.fileId) {
                    const record = await manager.getRepository(OssEntity).findOne(existing.fileId);
                    if (!record || record.status !== "ready") throw new ConflictException("UPLOAD_RESULT_NO_LONGER_AVAILABLE");
                    return { existing: await this.catalog.project(record, manager) };
                }
                // Only a confirmed cleanup of a failed upload permits resending bytes under that id.
                // A previously successful file deleted by its owner must not be silently recreated.
                if (existing.kind !== "upload" || !existing.errorCode) throw new ConflictException("UPLOAD_RESULT_NO_LONGER_AVAILABLE");
            }
            const target = existing ? {
                connection: await manager.getRepository(StorageConnection).findOne(existing.storageId),
                revision: await manager.getRepository(StorageRevision).findOne(existing.revisionId),
            } : await this.configuration.select(manager, policy, purpose);
            const { connection, revision } = target;
            if (!connection || connection.state !== "enabled" || !revision) throw new ServiceUnavailableException("STORAGE_CONNECTION_UNAVAILABLE");
            const admittedId = existing?.operationId || operationId;
            const fileKey = randomUUID();
            const record = await manager.getRepository(OssEntity).save({ storageId: connection.storageId, status: "pending", ownerKind: actor.kind, ownerRealm: actor.kind === "client" ? actor.realm : null, userId: actor.userId, userAccount: actor.account.slice(0, 32), accessType, url: accessType === "public" ? publicFileUrl(fileKey) : "", thumbnail_url: "", ossKey: fileKey, originalName: name || null, size: file.buffer.length, type: file.mimetype.slice(0, 20), business: input.business, location: "", storageProvider: connection.provider, fileKey, cdnUrl: null });
            const bytes: { variant: LocationKind; buffer: Buffer; contentType: string; fileKey: string }[] = [{ variant: "original", buffer: file.buffer, contentType: file.mimetype, fileKey }];
            if (thumbnail) bytes.push({ variant: "thumbnail", buffer: thumbnail, contentType: "image/jpeg", fileKey: randomUUID() });
            const objects = bytes.map(item => ({ objectId: randomUUID(), fileId: record.id, variant: item.variant, fileKey: item.fileKey, lookupDigest: fileKeyDigest(item.fileKey), objectKey: `${connection.locator.prefix ? connection.locator.prefix + "/" : ""}media/${admittedId}/${item.variant}`, locationKind: item.variant, contentType: item.contentType, size: item.buffer.length, checksum: hash(item.buffer) }));
            await manager.getRepository(MediaObject).insert(objects);
            if (thumbnail && accessType === "public") await manager.getRepository(OssEntity).update(record.id, { thumbnail_url: publicFileUrl(objects[1].fileKey) });
            const journal = { operationId: admittedId, kind: "upload" as const, actorScope, clientOperationId: input.uploadId, fingerprint, storageId: connection.storageId, revisionId: revision.revisionId, fileId: record.id, objects: objects.map(({ objectKey, locationKind, contentType, size, checksum }) => ({ objectKey, locationKind, contentType, size, checksum })), status: "running" as const, leaseToken, leaseUntil: Date.now() + 180000, nextAttemptAt: Date.now(), attempts: 0, errorCode: null, completedAt: null, createdAt: existing?.createdAt || Date.now() };
            if (existing) await manager.getRepository(StorageOperation).update(admittedId, journal);
            else await manager.getRepository(StorageOperation).insert(journal);
            return { connection, revision, record, objects, bytes, operationId: admittedId };
        });
        if ("existing" in admission) return admission.existing;
        const leases = [];
        const attempted: StoredObject[] = [];
        try {
            // Hold every location lease through metadata publication/compensation admission.
            // A configuration rotation cannot retire the original client between the two writes.
            for (const object of admission.objects) leases.push(await this.registry.acquire(admission.connection, admission.revision, object.locationKind));
            for (let index = 0; index < admission.objects.length; index++) {
                const object = admission.objects[index], lease = leases[index];
                const { objectKey, locationKind, contentType, size, checksum } = object;
                attempted.push({ objectKey, locationKind, contentType, size, checksum });
                await lease.driver.put({ ...object, bytes: admission.bytes[index].buffer });
                if ((await lease.driver.head(object)).size !== object.size) throw new Error("Uploaded object size mismatch");
            }
            return await this.tx.run(async manager => {
                const operation = await manager.getRepository(StorageOperation).findOneOrFail(admission.operationId);
                if (operation.leaseToken !== leaseToken || operation.status !== "running") throw new ConflictException("STORAGE_OPERATION_LEASE_LOST");
                await manager.getRepository(OssEntity).update(admission.record.id, { status: "ready" });
                await manager.getRepository(StorageOperation).update(admission.operationId, { status: "complete", errorCode: null, completedAt: Date.now(), leaseToken: null, leaseUntil: null });
                return this.catalog.project(await manager.getRepository(OssEntity).findOneOrFail(admission.record.id), manager);
            });
        } catch (error) {
            if (error instanceof RejectedObjectWrite) attempted.pop();
            await this.tx.run(async manager => {
                if (!attempted.length) {
                    await manager.getRepository(MediaObject).delete({ fileId: admission.record.id });
                    await manager.getRepository(StorageOperation).update(admission.operationId, { fileId: null, objects: [], status: "complete", completedAt: Date.now(), errorCode: error instanceof RejectedObjectWrite ? "STORAGE_WRITE_REJECTED" : "UPLOAD_UNCONFIRMED", leaseToken: null, leaseUntil: null });
                    await manager.getRepository(OssEntity).delete(admission.record.id);
                } else await manager.getRepository(StorageOperation).update(admission.operationId, { objects: attempted, status: error instanceof UncertainObjectWrite ? "attention" : "pending_cleanup", errorCode: error instanceof UncertainObjectWrite ? "UPSTREAM_RESULT_UNKNOWN" : "UPLOAD_UNCONFIRMED", leaseToken: null, leaseUntil: error instanceof UncertainObjectWrite ? Date.now() + 180000 : null, nextAttemptAt: Date.now() + 30000 });
            });
            throw new ServiceUnavailableException({ message: error instanceof RejectedObjectWrite ? "STORAGE_WRITE_REJECTED" : error instanceof UncertainObjectWrite ? "UPLOAD_RESULT_UNKNOWN" : "UPLOAD_CLEANUP_PENDING", operationId: admission.operationId });
        } finally { for (const lease of leases) lease.release(); }
    }

    async readKey(key: string, actor?: FileActor) {
        const snapshot = await this.tx.run(async manager => {
            const { file, object } = await this.catalog.byKey(key, manager);
            return { file, object, ...await this.catalog.admittedRead(file, actor, manager) };
        });
        return this.stream(snapshot);
    }
    async readFile(fileId: number, variant: string, actor: FileActor) {
        if (!["original", "thumbnail"].includes(variant)) throw new BadRequestException("INVALID_MEDIA_VARIANT");
        const snapshot = await this.tx.run(async manager => {
            const file = await manager.getRepository(OssEntity).findOne(fileId);
            if (!file) throw new NotFoundException("MEDIA_NOT_FOUND");
            const admitted = await this.catalog.admittedRead(file, actor, manager);
            const object = await manager.getRepository(MediaObject).findOne({ fileId, variant: variant as LocationKind });
            if (!object) throw new NotFoundException("MEDIA_VARIANT_NOT_FOUND");
            return { file, object, ...admitted };
        });
        return this.stream(snapshot);
    }
    private async stream(snapshot: { file: OssEntity; object: MediaObject; connection: StorageConnection; revision: StorageRevision }) {
        const lease = await this.registry.acquire(snapshot.connection, snapshot.revision, snapshot.object.locationKind);
        try {
            const stream = await lease.driver.getStream(snapshot.object);
            stream.once("end", lease.release); stream.once("close", lease.release); stream.once("error", lease.release);
            return { stream, contentType: snapshot.object.contentType, size: Number(snapshot.object.size), name: snapshot.file.originalName, private: snapshot.file.accessType !== "public" };
        } catch (error) { lease.release(); throw error; }
    }

    async delete(fileId: number, actor: FileActor) {
        const operationId = randomUUID();
        await this.tx.run(async manager => {
            const file = await manager.getRepository(OssEntity).findOne(fileId);
            if (!file) throw new NotFoundException("MEDIA_NOT_FOUND");
            this.catalog.assertOwner(file, actor);
            const { connection, revision } = await this.catalog.admittedRead(file, actor, manager);
            await this.catalog.assertUnreferenced(file, manager);
            const objects = await manager.getRepository(MediaObject).find({ fileId });
            await manager.getRepository(OssEntity).update(fileId, { status: "deleting" });
            await manager.getRepository(StorageOperation).insert({ operationId, kind: "delete", actorScope: `admin:${actor.userId}`, clientOperationId: operationId, fingerprint: hash(String(fileId)), storageId: connection.storageId, revisionId: revision.revisionId, fileId, objects: objects.map(({ objectKey, locationKind, contentType, size, checksum }) => ({ objectKey, locationKind, contentType, size, checksum })), status: "pending_cleanup", leaseToken: null, leaseUntil: null, nextAttemptAt: Date.now(), attempts: 0, errorCode: null, createdAt: Date.now() });
        });
        const result = await this.operations.cleanup(operationId);
        return { operationId, deleted: result.complete, cleanupPending: !result.complete };
    }
}

export function normalizeMulterFilename(value = ""): string {
    if (/[^\x00-\xff]/.test(value)) return value;
    const decoded = Buffer.from(value, "latin1").toString("utf8");
    return decoded.includes("\ufffd") ? value : decoded;
}
