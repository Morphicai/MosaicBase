import { BadRequestException, ConflictException, Injectable, Logger } from "@nestjs/common";
import { Interval } from "@nestjs/schedule";
import { Connection, EntityManager } from "typeorm";
import { verifyReleaseFiles } from "@mosaic-base/app-runtime/protocol";
import { databaseTransaction } from "../../shared/database/transaction";
import { ApplicationDeclarationEntity } from "../service-ops/manifest/application-declaration.entity";
import { readDeclaredRelease } from "../service-ops/manifest/application-mf-preview";
import { ServiceRegistryEntity } from "../service-ops/service-registry.entity";
import { forEachServiceBounded } from "../service-ops/service-check";
import { CapabilityRegistry } from "./capability-registry.service";
import { TARGETS, Target, PackageDeclaration } from "./capability-registry.contract";
import { Bundle, VerifiedBundle, verifyBundle } from "./capability-artifacts";
import { mfExtensions, mfNodeExtensions } from "./capability-identity.service";
import { MfNamespace, reserveMfNamespace } from "./capability-discovery.entity";

async function artifact(url: string, limit: number, budget: AbortSignal): Promise<Buffer> {
    // Core's pinned Node types predate the Node 22 runtime's AbortSignal.any().
    const signal = (AbortSignal as typeof AbortSignal & { any(signals: AbortSignal[]): AbortSignal })
        .any([budget, AbortSignal.timeout(4_000)]);
    const response = await fetch(url, { signal, redirect: "error", headers: { "cache-control": "no-cache" } });
    if (!response.ok || !response.body) {
        await response.body?.cancel();
        throw new BadRequestException(`MF_DISCOVERY_FILE_HTTP_${response.status}`);
    }
    const reader = response.body.getReader();
    try {
        const chunks: Buffer[] = [];
        let size = 0;
        for (;;) {
            const part = await reader.read();
            if (part.done) return Buffer.concat(chunks, size);
            size += part.value.byteLength;
            if (size > limit) throw new BadRequestException("MF_DISCOVERY_FILE_BUDGET_EXCEEDED");
            chunks.push(Buffer.from(part.value));
        }
    } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}

@Injectable()
export class CapabilityDiscoveryService {
    private readonly logger = new Logger(CapabilityDiscoveryService.name);
    private readonly inFlight = new Map<number, Promise<void>>();
    private sweeping = false;

    constructor(private readonly db: Connection, private readonly registry: CapabilityRegistry) {}

    list() { return this.db.getRepository(MfNamespace).find({ order: { publisherKey: "ASC" } }); }

    async publisherDetails(owners: string[]): Promise<Map<string, { key: string; name: string; description: string | null }>> {
        const ids = [...new Set(owners.map(Number))].filter(id => Number.isSafeInteger(id) && id > 0);
        if (!ids.length) return new Map();
        const [services, sources] = await Promise.all([
            this.db.getRepository(ServiceRegistryEntity).findByIds(ids, { select: ["id", "name", "key"] }),
            this.db.getRepository(ApplicationDeclarationEntity).findByIds(ids, { select: ["serviceId", "activeDeclaration", "candidate", "error"] }),
        ]);
        const byId = new Map(sources.map(source => [source.serviceId, source]));
        return new Map(services.map(service => {
            const source = byId.get(service.id);
            const declaration = (!source?.error && source?.candidate?.declaration) || source?.activeDeclaration;
            return [String(service.id), { key: service.key, name: declaration?.name ?? service.name,
                description: declaration?.description ?? null }];
        }));
    }

    private async source(tx: EntityManager, serviceId: number) {
        const service = await tx.getRepository(ServiceRegistryEntity).findOne(serviceId);
        const source = await tx.getRepository(ApplicationDeclarationEntity).findOne(serviceId);
        if (!service?.enabled || !source) throw new ConflictException("MF_DISCOVERY_SOURCE_CHANGED");
        return { service, source };
    }

    async authorizeFirst(tx: EntityManager, owner: string, producer: string) {
        const publisherKey = producer.split(".")[1];
        const namespace = await tx.getRepository(MfNamespace).findOne({
            where: { publisherKey },
            ...(["mysql", "postgres"].includes(tx.connection.options.type) ? { lock: { mode: "pessimistic_write" as const } } : {}),
        });
        if (!namespace || String(namespace.serviceId) !== owner) throw new ConflictException("MF_NAMESPACE_NOT_OWNED");
        const { service, source } = await this.source(tx, namespace.serviceId);
        if (!source.activeFingerprint || source.activeDeclaration?.appKey !== publisherKey || service.baseUrl !== source.origin)
            throw new ConflictException("MF_APPLICATION_NOT_INTEGRATED");
    }

    @Interval(60_000)
    async sweep() {
        if (this.sweeping || !mfExtensions()) return;
        this.sweeping = true;
        try {
            const rows = await this.db.getRepository(ApplicationDeclarationEntity).createQueryBuilder("d")
                .innerJoin(ServiceRegistryEntity, "s", "s.id = d.service_id AND s.enabled = :enabled", { enabled: true })
                .leftJoin(MfNamespace, "n", "n.service_id = d.service_id")
                .where("d.active_fingerprint IS NOT NULL")
                .orderBy("n.checkedAt", "ASC").addOrderBy("d.serviceId", "ASC").limit(12).getMany();
            await forEachServiceBounded(rows, async row => {
                try { await this.observe(row.serviceId); }
                catch { this.logger.warn(`Could not persist MF discovery for service ${row.serviceId}`); }
            });
        } finally { this.sweeping = false; }
    }

    observe(serviceId: number): Promise<void> {
        if (!mfExtensions()) return Promise.resolve();
        const current = this.inFlight.get(serviceId);
        if (current) return current;
        const run = this.pull(serviceId).finally(() => this.inFlight.delete(serviceId));
        this.inFlight.set(serviceId, run);
        return run;
    }

    private async pull(serviceId: number) {
        const namespaces = this.db.getRepository(MfNamespace);
        const { service, source } = await this.source(this.db.manager, serviceId);
        if (!source.activeDeclaration || service.baseUrl !== source.origin) return;
        const publisherKey = source.activeDeclaration.appKey;
        const namespace = await databaseTransaction(this.db.manager, tx => reserveMfNamespace(tx, serviceId, publisherKey));
        const update = (error: string | null) => namespaces.update({ serviceId, publisherKey }, { checkedAt: new Date(), error });
        try {
            const candidate = source.candidate;
            if (!candidate || source.error || candidate.serviceRevision !== service.configurationRevision ||
                candidate.integrationFingerprint !== source.activeFingerprint) {
                await update("MF_DISCOVERY_WAITING_FOR_APPLICATION_DECLARATION");
                return;
            }
            if (candidate.declaration.appKey !== namespace.publisherKey)
                throw new ConflictException("MF_DISCOVERY_PUBLISHER_MISMATCH");
            const deadline = AbortSignal.timeout(30_000);
            const owner = { id: String(serviceId), key: publisherKey };
            let remaining = 48 * 1024 * 1024;
            for (const reference of candidate.declaration.mfReleases ?? []) {
                const url = new URL(reference, source.origin);
                const release = await readDeclaredRelease(source.origin, reference, owner.key, deadline);
                if (release.targets.node && !mfNodeExtensions()) throw new BadRequestException("MF_NODE_EXTENSIONS_NOT_ENABLED");
                const targets: PackageDeclaration["targets"] = {};
                const bundles: Partial<Record<Target, VerifiedBundle>> = {};
                for (const target of TARGETS) {
                    const index = release.targets[target];
                    if (!index) continue;
                    const files: Bundle = new Map();
                    let targetBudget = 24 * 1024 * 1024;
                    for (const path of Object.keys(index.files)) {
                        const bytes = await artifact(new URL(`./${target}/${path}`, url).href, Math.min(remaining, targetBudget), deadline);
                        remaining -= bytes.length;
                        targetBudget -= bytes.length;
                        files.set(path, bytes);
                    }
                    verifyReleaseFiles(index, files);
                    bundles[target] = verifyBundle(files, release.producer, target);
                    targets[target] = { manifest: index.manifest, digest: index.digest };
                }
                await this.registry.submit(release.producer, owner, {
                    version: release.version, targets, capabilities: release.capabilities,
                }, bundles, async tx => {
                    deadline.throwIfAborted();
                    const current = await tx.getRepository(MfNamespace).findOne({ where: { serviceId },
                        ...(["mysql", "postgres"].includes(tx.connection.options.type) ? { lock: { mode: "pessimistic_write" as const } } : {}) });
                    const latest = await this.source(tx, serviceId);
                    if (current?.publisherKey !== publisherKey || latest.source.activeFingerprint !== source.activeFingerprint ||
                        latest.service.configurationRevision !== service.configurationRevision || latest.source.revision !== source.revision ||
                        latest.source.error || latest.source.candidate?.discoveryFingerprint !== candidate.discoveryFingerprint)
                        throw new ConflictException("MF_DISCOVERY_SOURCE_CHANGED");
                });
            }
            await update(null);
        } catch (cause) {
            const message = cause instanceof Error ? cause.message : "";
            await update(/^MF_/.test(message) ? message.slice(0, 500) : "MF_DISCOVERY_UNAVAILABLE");
        }
    }
}
