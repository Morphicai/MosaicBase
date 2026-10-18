import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { randomUUID } from "crypto";
import { Connection, LessThanOrEqual } from "typeorm";
import { MediaObject, StorageConnection, StorageOperation, StorageRevision } from "./storage.entity";
import { StorageTransactions } from "./storage-transaction.service";
import { StorageRegistry } from "./storage-registry.service";
import { OssEntity } from "./oss.entity";
import { FileNotFoundException } from "./exceptions/storage.exception";

@Injectable()
export class StorageOperationService {
    constructor(private readonly db: Connection, private readonly tx: StorageTransactions, private readonly registry: StorageRegistry) {}
    async list(storageId?: string) {
        const records = await this.db.getRepository(StorageOperation).find({ where: storageId ? { storageId } : {}, order: { createdAt: "DESC" }, take: 100 });
        return records.map(item => ({ operationId: item.operationId, kind: item.kind, storageId: item.storageId, revisionId: item.revisionId, fileId: item.fileId, status: item.status, attempts: item.attempts, nextAttemptAt: Number(item.nextAttemptAt), errorCode: item.errorCode, objectCount: item.objects.length, createdAt: Number(item.createdAt) }));
    }
    async cleanup(operationId: string, explicit = false) {
        const operation = await this.tx.run(async manager => {
            const repo = manager.getRepository(StorageOperation), item = await repo.findOne(operationId);
            if (!item) throw new NotFoundException("STORAGE_OPERATION_NOT_FOUND");
            if (item.status === "complete") return null;
            if (Number(item.leaseUntil || 0) > Date.now()) throw new ConflictException("STORAGE_OPERATION_IN_PROGRESS");
            if (!explicit && item.status === "attention") return null;
            item.leaseToken = randomUUID(); item.leaseUntil = Date.now() + 180000; item.attempts++;
            await repo.save(item);
            return item;
        });
        if (!operation) return { complete: true };
        let failed = false;
        try {
            const connection = await this.db.getRepository(StorageConnection).findOneOrFail(operation.storageId);
            const revision = await this.db.getRepository(StorageRevision).findOneOrFail(operation.revisionId);
            for (const object of operation.objects) {
                const lease = await this.registry.acquire(connection, revision, object.locationKind);
                try {
                    await lease.driver.delete(object);
                    let gone = false;
                    try { await lease.driver.head(object); } catch (error) { if (error instanceof FileNotFoundException) gone = true; else throw error; }
                    if (!gone) throw new Error("Object deletion not confirmed");
                } finally { lease.release(); }
            }
        } catch { failed = true; }
        await this.tx.run(async manager => {
            const repo = manager.getRepository(StorageOperation), current = await repo.findOneOrFail(operationId);
            if (current.leaseToken !== operation.leaseToken) throw new ConflictException("STORAGE_OPERATION_LEASE_LOST");
            if (!failed && operation.fileId !== null) {
                await manager.getRepository(MediaObject).delete({ fileId: operation.fileId });
                await repo.update({ fileId: operation.fileId }, { fileId: null });
                await manager.getRepository(OssEntity).delete(operation.fileId);
            }
            await repo.update(operationId, { ...(failed ? {} : { fileId: null }), status: failed ? current.attempts >= 5 ? "attention" : "pending_cleanup" : "complete", errorCode: failed ? "OBJECT_CLEANUP_UNCONFIRMED" : current.errorCode, nextAttemptAt: Date.now() + Math.min(3600000, 30000 * 2 ** current.attempts), leaseToken: null, leaseUntil: null });
        });
        return { complete: !failed };
    }

    @Cron("*/30 * * * * *")
    async recoverRound(): Promise<void> {
        // A lost process cannot replay request bytes. Unknown upstream outcomes need explicit handling;
        // expired leases are never represented as successful uploads.
        const expired = await this.db.getRepository(StorageOperation).find({ where: { status: "running", leaseUntil: LessThanOrEqual(Date.now()) }, take: 20 });
        for (const item of expired) await this.tx.run(async manager => {
            const current = await manager.getRepository(StorageOperation).findOne(item.operationId);
            if (current?.status === "running" && Number(current.leaseUntil) <= Date.now()) await manager.getRepository(StorageOperation).update(item.operationId, { status: "attention", errorCode: "UPSTREAM_RESULT_UNKNOWN", leaseToken: null, leaseUntil: null });
        });
        const ready = await this.db.getRepository(StorageOperation).find({ where: { status: "pending_cleanup", nextAttemptAt: LessThanOrEqual(Date.now()) }, order: { nextAttemptAt: "ASC" }, take: 20 });
        for (const item of ready) { try { await this.cleanup(item.operationId); } catch { /* Another admitted owner may hold the operation lease. */ } }
    }
}
