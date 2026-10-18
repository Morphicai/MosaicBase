import { BadRequestException, ConflictException, Injectable, NotFoundException, OnApplicationBootstrap, ServiceUnavailableException } from "@nestjs/common";
import { createHash, randomUUID } from "crypto";
import { Connection, EntityManager, Not } from "typeorm";
import { OssEntity } from "./oss.entity";
import { FileStorageProvider } from "./interfaces/config.interface";
import { StorageConnection, StorageLocator, StorageOperation, StoragePolicy, StoragePurpose, StorageRevision, StorageRuntimeOptions, StorageState, StoredObject, StorageCredential } from "./storage.entity";
import { StorageTransactions } from "./storage-transaction.service";
import { StorageCredentialService, StorageSecret } from "./storage-credential.service";
import { StorageRegistry } from "./storage-registry.service";
import { localRoots, validateRuntime, validateStorageLocator } from "./storage-deployment";
import { ConfigLoader } from "./config/config-loader";
import { UncertainObjectWrite } from "./object-storage.driver";

export const STORAGE_PURPOSES: StoragePurpose[] = ["media", "article-image", "site-brand", "client-media"];
export interface ConfigurationCommit {
    expectedConfigRevision: number;
    defaultStorageId: string | null;
    rules: Partial<Record<StoragePurpose, string>>;
    changes: { storageId: string; expectedRowRevision: number; state: StorageState; revisionId?: string; name?: string; confirmAffectedFiles?: number }[];
}
export const storageFingerprint = (connection: StorageConnection, revision: StorageRevision) => createHash("sha256").update(JSON.stringify([connection.provider, connection.locator, revision.runtimeOptions, revision.credentialRef])).digest("hex");

@Injectable()
export class StorageConfigurationService implements OnApplicationBootstrap {
    constructor(private readonly db: Connection, private readonly tx: StorageTransactions, private readonly credentials: StorageCredentialService, private readonly registry: StorageRegistry) {}

    async snapshot() {
        const policy = await this.db.getRepository(StoragePolicy).findOne("main");
        const connections = await this.db.getRepository(StorageConnection).find({ order: { key: "ASC" } });
        const revisions = await this.db.getRepository(StorageRevision).find();
        const summaries = await Promise.all(connections.map(async connection => ({ ...connection, affectedFiles: await this.db.getRepository(OssEntity).count({ storageId: connection.storageId }), pendingOperations: await this.db.getRepository(StorageOperation).count({ storageId: connection.storageId, status: Not("complete" as const) }), revisions: revisions.filter(item => item.storageId === connection.storageId).map(item => ({ ...item, credentialsConfigured: !!item.credentialRef })) })));
        return { configRevision: policy?.configRevision ?? 0, defaultStorageId: policy?.defaultStorageId ?? null, rules: policy?.rules ?? {}, status: await this.db.getRepository(OssEntity).count({ status: "unbound" }) ? "setup_required" : policy ? "ready" : "setup_required", localRootIds: Object.keys(localRoots()), connections: summaries };
    }

    async create(input: { key: string; name: string; provider: FileStorageProvider; locator: StorageLocator; runtimeOptions?: StorageRuntimeOptions; credentials?: StorageSecret; expectedConfigRevision: number }, actor: string) {
        if (!/^[a-z][a-z0-9-]{0,63}$/.test(input.key) || typeof input.name !== "string" || !input.name.trim() || input.name.length > 100) throw new BadRequestException("INVALID_STORAGE_NAME");
        const locator = validateStorageLocator(input.provider, input.locator), runtimeOptions = validateRuntime(input.runtimeOptions);
        const storageId = randomUUID(), revisionId = randomUUID();
        await this.tx.run(async (manager, policy) => {
            if (await manager.getRepository(StorageConnection).findOne({ key: input.key })) throw new ConflictException("STORAGE_KEY_EXISTS");
            await manager.getRepository(StorageConnection).insert({ storageId, key: input.key, name: input.name.trim(), provider: input.provider, locator, state: "draft", activeRevisionId: null, rowRevision: 0, health: "unknown", healthCheckedAt: null });
            if (input.provider === "local" && input.credentials) throw new BadRequestException("LOCAL_STORAGE_HAS_NO_CREDENTIALS");
            const credentialRef = input.credentials ? await this.credentials.create(manager, storageId, input.credentials) : null;
            if (input.provider !== "local" && !credentialRef) throw new BadRequestException("STORAGE_CREDENTIAL_REQUIRED");
            await manager.getRepository(StorageRevision).insert({ revisionId, storageId, runtimeOptions, credentialRef, validation: "untested", validatedAt: null, validationFingerprint: null, createdBy: actor });
            policy.configRevision++;
        }, input.expectedConfigRevision);
        return { storageId, revisionId };
    }

    async candidate(storageId: string, input: { expectedRowRevision: number; runtimeOptions?: StorageRuntimeOptions; credentials?: StorageSecret }, actor: string) {
        const runtimeOptions = validateRuntime(input.runtimeOptions), revisionId = randomUUID();
        await this.tx.run(async manager => {
            const connection = await manager.getRepository(StorageConnection).findOne(storageId);
            if (!connection) throw new NotFoundException("STORAGE_NOT_FOUND");
            if (connection.rowRevision !== input.expectedRowRevision) throw new ConflictException("STORAGE_CONFIG_CONFLICT");
            const previous = connection.activeRevisionId ? await manager.getRepository(StorageRevision).findOne(connection.activeRevisionId) : null;
            const credentialRef = input.credentials ? await this.credentials.create(manager, storageId, input.credentials) : previous?.credentialRef ?? null;
            if (connection.provider === "local" ? !!credentialRef : !credentialRef) throw new BadRequestException("INVALID_STORAGE_CREDENTIAL");
            await manager.getRepository(StorageRevision).insert({ revisionId, storageId, runtimeOptions, credentialRef, validation: "untested", validatedAt: null, validationFingerprint: null, createdBy: actor });
            await manager.getRepository(StorageConnection).update(storageId, { rowRevision: connection.rowRevision + 1 });
        });
        return { revisionId };
    }

    async test(storageId: string, revisionId: string, actor: string) {
        const operationId = randomUUID(), leaseToken = randomUUID(), bytes = Buffer.from(`mosaic-storage-probe:${operationId}`);
        const checksum = createHash("sha256").update(bytes).digest("hex");
        const admitted = await this.tx.run(async manager => {
            const connection = await manager.getRepository(StorageConnection).findOne(storageId);
            const revision = await manager.getRepository(StorageRevision).findOne({ revisionId, storageId });
            if (!connection || !revision) throw new NotFoundException("STORAGE_REVISION_NOT_FOUND");
            const objects: StoredObject[] = (["original", "thumbnail"] as const).map(locationKind => ({ objectKey: `${connection.locator.prefix ? connection.locator.prefix + "/" : ""}._mosaic_probe/${operationId}/${locationKind}`, locationKind, contentType: "application/octet-stream", size: bytes.length, checksum }));
            await manager.getRepository(StorageOperation).insert({ operationId, kind: "probe", actorScope: `admin:${actor}`, clientOperationId: operationId, fingerprint: storageFingerprint(connection, revision), storageId, revisionId, fileId: null, objects, status: "running", leaseToken, leaseUntil: Date.now() + 180000, nextAttemptAt: Date.now(), attempts: 0, errorCode: null, createdAt: Date.now() });
            return { connection, revision, objects };
        });
        let passed = false, cleanup = true, uncertain = false;
        try {
            for (const object of admitted.objects) {
                const lease = await this.registry.acquire(admitted.connection, admitted.revision, object.locationKind);
                try {
                    await lease.driver.put({ ...object, bytes });
                    if ((await lease.driver.head(object)).size !== bytes.length) throw new Error("Probe size mismatch");
                    const stream = await lease.driver.getStream(object), chunks: Buffer[] = [];
                    const timer = setTimeout(() => stream.destroy(new Error("Probe timeout")), 15000);
                    try { for await (const chunk of stream) { chunks.push(Buffer.from(chunk)); if (chunks.reduce((sum, part) => sum + part.length, 0) > 4096) throw new Error("Probe oversized"); } }
                    finally { clearTimeout(timer); stream.destroy(); }
                    if (!Buffer.concat(chunks).equals(bytes)) throw new Error("Probe content mismatch");
                    if (lease.driver.presignGet) {
                        const url = await lease.driver.presignGet(object, 60);
                        const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(15000) });
                        if (!response.ok || !Buffer.from(await response.arrayBuffer()).equals(bytes)) throw new Error("Probe signed read failed");
                    }
                } finally { lease.release(); }
            }
            passed = true;
        } catch (error) { passed = false; uncertain = error instanceof UncertainObjectWrite; }
        finally {
            for (const object of uncertain ? [] : admitted.objects) {
                let lease;
                try { lease = await this.registry.acquire(admitted.connection, admitted.revision, object.locationKind); await lease.driver.delete(object); }
                catch { cleanup = false; } finally { lease?.release(); }
            }
            if (uncertain) cleanup = false;
        }
        await this.tx.run(async manager => {
            await manager.getRepository(StorageRevision).update(revisionId, { validation: passed && cleanup ? "passed" : "failed", validatedAt: Date.now(), validationFingerprint: storageFingerprint(admitted.connection, admitted.revision) });
            await manager.getRepository(StorageConnection).update(storageId, { health: passed && cleanup ? "healthy" : "unhealthy", healthCheckedAt: Date.now() });
            await manager.getRepository(StorageOperation).update(operationId, { status: uncertain ? "attention" : cleanup ? "complete" : "pending_cleanup", leaseToken: null, leaseUntil: uncertain ? Date.now() + 180000 : null, nextAttemptAt: Date.now() + 30000, errorCode: uncertain ? "UPSTREAM_RESULT_UNKNOWN" : passed && cleanup ? null : cleanup ? "PROBE_FAILED" : "PROBE_CLEANUP_PENDING" });
        });
        return { operationId, passed: passed && cleanup, cleanupPending: !cleanup };
    }

    async commit(input: ConfigurationCommit) {
        if (!Array.isArray(input.changes) || input.changes.length > 100 || !input.rules || Array.isArray(input.rules) || Object.keys(input.rules).some(key => !STORAGE_PURPOSES.includes(key as StoragePurpose)) || !(input.defaultStorageId === null || typeof input.defaultStorageId === "string") || new Set(input.changes.map(item => item.storageId)).size !== input.changes.length) throw new BadRequestException("INVALID_STORAGE_CONFIGURATION");
        const retired = await this.tx.run(async (manager, policy) => {
            const repo = manager.getRepository(StorageConnection), connections = await repo.find();
            for (const change of input.changes) {
                const connection = connections.find(item => item.storageId === change.storageId);
                if (!connection) throw new NotFoundException("STORAGE_NOT_FOUND");
                if (connection.rowRevision !== change.expectedRowRevision) throw new ConflictException("STORAGE_CONFIG_CONFLICT");
                if (!["draft", "enabled", "draining", "disabled"].includes(change.state)) throw new BadRequestException("INVALID_STORAGE_STATE");
                if (change.state === "disabled" && connection.state !== "disabled") {
                    const count = await manager.getRepository(OssEntity).count({ storageId: connection.storageId });
                    if (count > 0 && change.confirmAffectedFiles !== count) throw new ConflictException("STORAGE_IMPACT_CONFIRMATION_REQUIRED");
                }
                if (change.name !== undefined) { if (typeof change.name !== "string" || !change.name.trim() || change.name.length > 100) throw new BadRequestException("INVALID_STORAGE_NAME"); connection.name = change.name.trim(); }
                if (change.revisionId) connection.activeRevisionId = change.revisionId;
                if (["enabled", "draining"].includes(change.state) || change.revisionId) {
                    const revision = await manager.getRepository(StorageRevision).findOne({ storageId: connection.storageId, revisionId: connection.activeRevisionId });
                    if (!revision || revision.validation !== "passed" || revision.validationFingerprint !== storageFingerprint(connection, revision)) throw new BadRequestException("STORAGE_TEST_REQUIRED");
                }
                connection.state = change.state;
                connection.rowRevision++;
            }
            for (const target of [input.defaultStorageId, ...Object.values(input.rules)].filter(value => value !== null)) {
                if (typeof target !== "string" || !connections.some(item => item.storageId === target && item.state === "enabled" && item.activeRevisionId)) throw new BadRequestException("STORAGE_UPLOAD_TARGET_UNAVAILABLE");
            }
            await repo.save(connections);
            policy.defaultStorageId = input.defaultStorageId;
            policy.rules = { ...input.rules };
            policy.configRevision++;
            return connections;
        }, input.expectedConfigRevision);
        for (const connection of retired) this.registry.retire(connection.storageId, connection.activeRevisionId);
        return this.snapshot();
    }

    async remove(storageId: string, expectedConfigRevision: number) {
        await this.tx.run(async (manager, policy) => {
            if (!await manager.getRepository(StorageConnection).findOne(storageId)) throw new NotFoundException("STORAGE_NOT_FOUND");
            if (policy.defaultStorageId === storageId || Object.values(policy.rules).includes(storageId) || await manager.getRepository(OssEntity).count({ storageId }) || await manager.getRepository(StorageOperation).count({ storageId, status: Not("complete" as const) }) || this.registry.hasLeases(storageId)) throw new ConflictException("STORAGE_HAS_DEPENDENCIES");
            await manager.getRepository(StorageOperation).delete({ storageId });
            await manager.getRepository(StorageConnection).update(storageId, { activeRevisionId: null });
            await manager.getRepository(StorageRevision).delete({ storageId });
            await manager.getRepository(StorageCredential).delete({ storageId });
            await manager.getRepository(StorageConnection).delete(storageId);
            policy.configRevision++;
        }, expectedConfigRevision);
        this.registry.retire(storageId, null);
    }

    async select(manager: EntityManager, policy: StoragePolicy, purpose: StoragePurpose) {
        if (await manager.getRepository(OssEntity).count({ status: "unbound" })) throw new ServiceUnavailableException("STORAGE_SETUP_REQUIRED");
        const storageId = policy.rules[purpose] ?? policy.defaultStorageId;
        if (!storageId) throw new ServiceUnavailableException("STORAGE_UPLOAD_POSITION_NOT_CONFIGURED");
        const connection = await manager.getRepository(StorageConnection).findOne(storageId);
        const revision = connection?.activeRevisionId ? await manager.getRepository(StorageRevision).findOne(connection.activeRevisionId) : null;
        if (!connection || connection.state !== "enabled" || !revision) throw new ServiceUnavailableException("STORAGE_CONNECTION_UNAVAILABLE");
        return { connection, revision };
    }

    async onApplicationBootstrap() {
        if (await this.db.getRepository(StoragePolicy).findOne("main")) return;
        // Existing media require an operator-supplied mapping, never an inferred provider/bucket.
        if (await this.db.getRepository(OssEntity).count()) { await this.tx.run(async () => undefined); return; }
        const config = ConfigLoader.loadStorageConfig();
        let locator: StorageLocator, secret: StorageSecret | undefined, runtimeOptions: StorageRuntimeOptions = {};
        if (config.provider === "local") locator = { rootId: "default", prefix: "" };
        else if (config.aliyun) {
            locator = { region: config.aliyun.region, endpoint: config.aliyun.endpoint, bucket: config.aliyun.bucket, thumbnailBucket: config.aliyun.thumbnailBucket, prefix: "" };
            secret = { accessKeyId: config.aliyun.accessKeyId, secretAccessKey: config.aliyun.accessKeySecret };
        } else {
            locator = { region: config.s3.region, endpoint: config.s3.endpoint, bucket: config.s3.bucket, prefix: "" };
            secret = { accessKeyId: config.s3.accessKeyId, secretAccessKey: config.s3.secretAccessKey, ...(config.s3.sessionToken ? { sessionToken: config.s3.sessionToken } : {}) };
            runtimeOptions = { forcePathStyle: config.s3.forcePathStyle };
        }
        const created = await this.create({ key: "default", name: "Default storage", provider: config.provider, locator: JSON.parse(JSON.stringify(locator)), credentials: secret, runtimeOptions, expectedConfigRevision: 0 }, "bootstrap");
        const result = await this.test(created.storageId, created.revisionId, "bootstrap");
        if (!result.passed) throw new ServiceUnavailableException("STORAGE_BOOTSTRAP_PROBE_FAILED");
        await this.commit({ expectedConfigRevision: 1, defaultStorageId: created.storageId, rules: {}, changes: [{ storageId: created.storageId, expectedRowRevision: 0, revisionId: created.revisionId, state: "enabled" }] });
    }
}
