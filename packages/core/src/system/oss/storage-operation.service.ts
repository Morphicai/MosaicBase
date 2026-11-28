import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { randomUUID } from "crypto";
import { Connection, FindConditions, In, LessThanOrEqual, Not } from "typeorm";
import { MediaObject, OperationStatus, StorageConnection, StorageOperation, StorageRevision } from "./storage.entity";
import { StorageTransactions } from "./storage-transaction.service";
import { StorageRegistry } from "./storage-registry.service";
import { OssEntity } from "./oss.entity";
import { FileNotFoundException } from "./exceptions/storage.exception";
import { UncertainObjectDelete } from "./object-storage.driver";
import { MEDIA_DATABASE } from "./media-database";

@Injectable()
export class StorageOperationService {
    constructor(@Inject(MEDIA_DATABASE) private readonly db: Connection, private readonly tx: StorageTransactions, private readonly registry: StorageRegistry) {}

    async summary() {
        const repo = this.db.getRepository(StorageOperation);
        const [unfinished, attention] = await Promise.all([
            repo.count({ where: { status: In<OperationStatus>(["running", "pending_cleanup", "attention"]) } }),
            repo.count({ where: { status: "attention" } }),
        ]);
        return { unfinished, attention };
    }

    async list(query: { storageId?: string; status?: OperationStatus | "all" | "unfinished"; page?: number; pageSize?: number } = {}) {
        const page = query.page ?? 1, pageSize = query.pageSize ?? 20;
        if (!Number.isInteger(page) || page < 1 || page > 100000 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100 || query.status && !["all", "unfinished", "running", "pending_cleanup", "attention", "complete"].includes(query.status)) throw new BadRequestException("INVALID_STORAGE_OPERATION_QUERY");
        const where: FindConditions<StorageOperation> = { ...(query.storageId ? { storageId: query.storageId } : {}) };
        if (query.status && query.status !== "all") where.status = query.status === "unfinished" ? Not("complete" as const) : query.status;
        const [records, total] = await this.db.getRepository(StorageOperation).findAndCount({ where, order: { createdAt: "DESC", operationId: "ASC" }, skip: (page - 1) * pageSize, take: pageSize });
        const states = new Map((await this.db.getRepository(StorageConnection).find()).map(connection => [connection.storageId, connection.state]));
        return { items: records.map(item => ({ operationId: item.operationId, kind: item.kind, storageId: item.storageId, revisionId: item.revisionId, fileId: item.fileId, status: item.status, leased: Number(item.leaseUntil || 0) > Date.now(), paused: item.status !== "complete" && !(["enabled", "draining"].includes(states.get(item.storageId)) || states.get(item.storageId) === "draft" && item.kind === "probe"), attempts: item.attempts, nextAttemptAt: Number(item.nextAttemptAt), errorCode: item.errorCode, objectCount: item.objects.length, createdAt: Number(item.createdAt), completedAt: item.completedAt === null ? null : Number(item.completedAt) })), total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
    }
    async cleanup(operationId: string, explicit = false) {
        const operation = await this.tx.run(async manager => {
            const repo = manager.getRepository(StorageOperation), item = await repo.findOne(operationId);
            if (!item) throw new NotFoundException("STORAGE_OPERATION_NOT_FOUND");
            if (item.status === "complete") return null;
            const connection = await manager.getRepository(StorageConnection).findOne(item.storageId);
            if (!connection || !(["enabled", "draining"].includes(connection.state) || connection.state === "draft" && item.kind === "probe")) {
                if (explicit) throw new ServiceUnavailableException("STORAGE_OPERATION_PAUSED");
                await repo.update(operationId, { nextAttemptAt: Date.now() + 300000 });
                return false as const;
            }
            if (Number(item.leaseUntil || 0) > Date.now()) throw new ConflictException("STORAGE_OPERATION_IN_PROGRESS");
            if (!explicit && item.status === "attention") return false as const;
            item.leaseToken = randomUUID(); item.leaseUntil = Date.now() + 180000; item.attempts++;
            await repo.save(item);
            return item;
        });
        if (operation === false) return { complete: false };
        if (!operation) return { complete: true };
        let failed = false, uncertain = false;
        try {
            const connection = await this.db.getRepository(StorageConnection).findOneOrFail(operation.storageId);
            const revision = await this.db.getRepository(StorageRevision).findOneOrFail(operation.revisionId);
            for (const object of operation.objects) {
                const lease = await this.registry.acquire(connection, revision, object.locationKind);
                try {
                    try { await lease.driver.delete(object); }
                    catch (error) { if (!(error instanceof FileNotFoundException)) throw error; }
                    let gone = false;
                    try { await lease.driver.head(object); } catch (error) { if (error instanceof FileNotFoundException) gone = true; else throw error; }
                    if (!gone) throw new Error("Object deletion not confirmed");
                } finally { lease.release(); }
            }
        } catch (error) { failed = true; uncertain = error instanceof UncertainObjectDelete; }
        await this.tx.run(async manager => {
            const repo = manager.getRepository(StorageOperation), current = await repo.findOneOrFail(operationId);
            if (current.leaseToken !== operation.leaseToken) throw new ConflictException("STORAGE_OPERATION_LEASE_LOST");
            if (!failed && operation.fileId !== null) {
                await manager.getRepository(MediaObject).delete({ fileId: operation.fileId });
                await repo.update({ fileId: operation.fileId }, { fileId: null });
                await manager.getRepository(OssEntity).delete(operation.fileId);
            }
            await repo.update(operationId, { ...(failed ? {} : { fileId: null, completedAt: Date.now() }), status: uncertain ? "attention" : failed ? current.attempts >= 5 ? "attention" : "pending_cleanup" : "complete", errorCode: uncertain ? "UPSTREAM_RESULT_UNKNOWN" : failed ? "OBJECT_CLEANUP_UNCONFIRMED" : current.errorCode, nextAttemptAt: Date.now() + Math.min(3600000, 30000 * 2 ** current.attempts), leaseToken: null, leaseUntil: uncertain ? Date.now() + 180000 : null });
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
