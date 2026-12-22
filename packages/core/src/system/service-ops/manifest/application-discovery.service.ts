import { MfNamespace, reserveMfNamespace } from "../../federation/capability-discovery.entity";
import { MfProducer } from "../../federation/capability-registry.entity";
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { Interval } from "@nestjs/schedule";
import { InjectRepository } from "@nestjs/typeorm";
import { createHash } from "node:crypto";
import { EntityManager, IsNull, Not, Repository } from "typeorm";
import { ApplicationDeclaration, applicationFingerprints, MANIFEST_PATH, parseApplicationDeclaration } from "@mosaic-base/app-runtime/protocol";
import { parseRoutePattern } from "@mosaic-base/common";
import { deploymentWriteLock, lockDeployableApp } from "../../deploy/apps/deployable-app-lock";
import { DeployIntegrationEntity } from "../../deploy/entities/deploy-integration.entity";
import { DeploymentEntity } from "../../deploy/entities/deployment.entity";
import { DeployableAppEntity } from "../../deploy/entities/deployable-app.entity";
import { APPLICATION_OBSERVATION_INTERVAL_MS, applicationDeclarationWithProof, applicationRuntimeEvidence } from "../../deploy/orchestration/application-runtime-evidence";
import { databaseTransaction } from "../../../shared/database/transaction";
import { ServiceEventEntity } from "../entities/service-event.entity";
import { ServiceRegistryEntity } from "../service-registry.entity";
import { ServiceEntry, ServiceRegistryService } from "../service-registry.service";
import { forEachServiceBounded, serviceCheck } from "../service-check";
import { assertServiceBaseline, ServiceConfigurationBaseline } from "../service-configuration";
import { GRANT_CODES } from "../service-trust.constants";
import { assertOriginAvailableForDeclaration, findDeclarationAtOrigin, rootOrigin, serviceRegistrationTransaction } from "../service-registration";
import { ApplicationCandidate, ApplicationDeclarationEntity } from "./application-declaration.entity";
import { previewMf } from "./application-mf-preview";

export const DEPLOYMENT_IDENTITY_HEADER = "x-mosaic-deployment-identity";
export { DEPLOYMENT_IDENTITY_ENV, digestDeploymentIdentity } from "./deployment-identity";
import { digestDeploymentIdentity } from "./deployment-identity";
const TIMEOUT_MS = 4_000;
const UNVERIFIED = "APPLICATION_SOURCE_UNVERIFIED";
type Approval = ServiceConfigurationBaseline & {
    expectedSourceRevision: number;
    expectedDeploymentAttempt: string | null;
    expectedFingerprint: string;
    grants: string[];
};
type Removal = ServiceConfigurationBaseline & { expectedSourceRevision: number };

function discoveryError(cause: unknown): string {
    const message = cause instanceof Error ? cause.message : "";
    if (message.startsWith("APP_")) return "APPLICATION_DECLARATION_INVALID";
    return /^(APPLICATION_|SERVICE_CHECK_)[A-Z0-9_]+$/.test(message) ? message : "APPLICATION_DISCOVERY_UNAVAILABLE";
}

async function fetchDeclaration(origin: string, verifyHeaders?: (headers: Headers) => void): Promise<ApplicationDeclaration> {
    const response = await serviceCheck(new URL(MANIFEST_PATH, origin).href, {
        timeoutMs: TIMEOUT_MS, json: true, headers: { accept: "application/json", "cache-control": "no-cache" }, verifyHeaders,
    });
    if (!response.ok) throw new Error(`APPLICATION_DISCOVERY_HTTP_${response.status}`);
    const declaration = parseApplicationDeclaration(response.data);
    if (declaration.requests?.some(request => !GRANT_CODES.includes(request.code as never))) throw new Error("APPLICATION_UNKNOWN_GRANT");
    return declaration;
}

export function normalizeDiscoveryOrigin(value: unknown): string {
    if (typeof value !== "string" || value.length > 500 || /[\u0000-\u0020\u007f\\]/.test(value))
        throw new BadRequestException("APPLICATION_DISCOVERY_ORIGIN_INVALID");
    try {
        const origin = rootOrigin(value);
        if (!origin || !/^https?:\/\/[^/?#]+\/?$/i.test(value)) throw new Error();
        return origin;
    } catch { throw new BadRequestException("APPLICATION_DISCOVERY_ORIGIN_INVALID"); }
}

@Injectable()
export class ApplicationDiscoveryService {
    private readonly logger = new Logger(ApplicationDiscoveryService.name);
    private readonly inFlight = new Map<number, Promise<void>>();
    private sweeping = false;

    constructor(
        @InjectRepository(ApplicationDeclarationEntity) private readonly sources: Repository<ApplicationDeclarationEntity>,
        private readonly registry: ServiceRegistryService,
    ) {}

    async register(originInput: string, actor: string) {
        const origin = normalizeDiscoveryOrigin(originInput);
        const checkedAt = new Date();
        let declaration: ApplicationDeclaration;
        try { declaration = await fetchDeclaration(origin); }
        catch (cause) { throw new BadRequestException(discoveryError(cause)); }
        const key = declaration.appKey;
        const fingerprints = applicationFingerprints(declaration);
        const mfPreview = await previewMf(origin, declaration);
        const registration = await serviceRegistrationTransaction(this.sources.manager, async manager => {
            const sources = manager.getRepository(ApplicationDeclarationEntity);
            const claimed = await findDeclarationAtOrigin(manager, origin);
            if (claimed) {
                const owner = await manager.getRepository(ServiceRegistryEntity).findOne(claimed.serviceId);
                const claimedKey = claimed.candidate?.declaration.appKey ?? claimed.activeDeclaration?.appKey
                    ?? (claimed.deploymentAttempt === null ? owner?.key : undefined);
                if (owner && key === claimedKey) return { id: owner.id, key: owner.key, created: false };
                throw new ConflictException(claimed.deploymentAttempt === null ? "APPLICATION_KEY_CHANGED" : "APPLICATION_ORIGIN_IN_USE");
            }
            const existing = await this.registry.getRawByKey(key, manager);
            if (existing) {
                const source = await sources.findOne(existing.id);
                throw new ConflictException(source ? "APPLICATION_KEY_IN_USE" : "APPLICATION_MANUAL_ENTRY_EXISTS");
            }
            const managed = await sources.find({ where: { deploymentAttempt: Not(IsNull()) },
                select: ["serviceId", "candidate", "activeDeclaration", "error"] });
            if (managed.some(source => source.activeDeclaration?.appKey === key ||
                (!source.error && source.candidate?.declaration.appKey === key))) throw new ConflictException("APPLICATION_KEY_IN_USE");
            const entry = await this.registry.upsert(key, {
                name: declaration.name, baseUrl: origin, enabled: true, entryType: "none", trustLevel: "third-party", grants: [],
            }, actor, { expectedRevision: 0 }, manager);
            await this.configure(manager, entry.id, origin);
            await sources.update({ serviceId: entry.id }, { checkedAt, candidate: {
                declaration, integrationFingerprint: fingerprints.integration, discoveryFingerprint: fingerprints.discovery,
                serviceRevision: entry.configurationRevision, sourceRevision: 1, deploymentAttempt: null, mfPreview,
            } });
            return { id: entry.id, key, created: true };
        });
        // Keep the initial read as the candidate. Reopening an existing source is a read only operation.
        const status = await this.status(registration.key);
        if (status.serviceId !== registration.id) throw new ConflictException("APPLICATION_DISCOVERY_SOURCE_CONFLICT");
        return { ...status, created: registration.created };
    }

    async configure(manager: EntityManager, serviceId: number, originInput: string,
        managed?: { deploymentAttempt: string; runtimeProof: string | null },
    ): Promise<void> {
        const origin = normalizeDiscoveryOrigin(originInput);
        const sources = manager.getRepository(ApplicationDeclarationEntity);
        const existing = await sources.findOne({ where: { serviceId } });
        const deploymentAttempt = managed?.deploymentAttempt ?? null;
        if (existing && existing.origin === origin && existing.deploymentAttempt === deploymentAttempt) return;
        if (existing?.deploymentAttempt != null &&
            (deploymentAttempt == null || BigInt(existing.deploymentAttempt) >= BigInt(deploymentAttempt)))
            throw new ConflictException("APPLICATION_DISCOVERY_SOURCE_CONFLICT");
        await assertOriginAvailableForDeclaration(manager, origin, serviceId);
        const fields = { origin, deploymentAttempt, runtimeProof: managed?.runtimeProof ?? null, candidate: null,
            checkedAt: null, runtimeVerifiedAt: null, error: deploymentAttempt === null ? null : UNVERIFIED };
        try {
            if (existing) {
                const result = await sources.update({ serviceId, revision: existing.revision }, { ...fields, revision: existing.revision + 1 });
                if (result.affected !== 1) throw new ConflictException("APPLICATION_DISCOVERY_SOURCE_CONFLICT");
            } else {
                await sources.insert({ serviceId, ...fields, revision: 1 });
            }
        } catch (error) {
            if (["SQLITE_CONSTRAINT_UNIQUE", "ER_DUP_ENTRY", "23505"].includes(error?.driverError?.code || error?.code))
                throw new ConflictException("APPLICATION_ORIGIN_IN_USE");
            throw error;
        }
        // This marker excludes the row from the existing v1 poll/reconcile path before the first read.
        await manager.getRepository(ServiceRegistryEntity).update({ id: serviceId }, { manifestVersion: 2 });
    }

    async status(key: string) {
        const service = await this.registry.getRawByKey(key);
        const source = service && await applicationDeclarationWithProof(this.sources.manager, service.id);
        if (!service || !source) throw new NotFoundException("APPLICATION_DISCOVERY_NOT_REGISTERED");
        return this.describe(service, source);
    }

    async list() {
        const sources = await this.sources.createQueryBuilder("source").addSelect("source.runtimeProof").orderBy("source.serviceId", "ASC").getMany();
        const services = await this.sources.manager.getRepository(ServiceRegistryEntity).findByIds(sources.map(source => source.serviceId));
        const owners = new Map(services.map(service => [service.id, service]));
        return Promise.all(sources.flatMap(source => owners.has(source.serviceId) ? [this.describe(owners.get(source.serviceId)!, source)] : []));
    }

    private async describe(service: ServiceRegistryEntity, source: ApplicationDeclarationEntity) {
        const key = service.key;
        const candidate = source.candidate;
        const evidence = service.enabled && !source.error && candidate && source.deploymentAttempt != null
            ? await applicationRuntimeEvidence(this.sources.manager, service, source) : null;
        const state = !service.enabled ? "stopped"
            : source.error === UNVERIFIED || (evidence?.requiresVerification && !evidence.verified) ? "unverified"
            : source.error ? "failed"
            : !candidate ? "waiting"
            : candidate.integrationFingerprint !== source.activeFingerprint || service.baseUrl !== source.origin ? "pending"
            : "active";
        return {
            key, serviceId: service.id, serviceRevision: service.configurationRevision, origin: source.origin,
            sourceRevision: source.revision, deploymentAttempt: source.deploymentAttempt, checkedAt: source.checkedAt,
            state, error: source.error, candidate, activeFingerprint: source.activeFingerprint,
            activeDeclaration: source.activeDeclaration,
            activeGrants: service.grants ?? [],
            publicEnabled: source.publicEnabled,
            publicPath: `/.well-known/mosaic/apps/${key}.json`,
        };
    }

    @Interval(APPLICATION_OBSERVATION_INTERVAL_MS)
    async sweep(): Promise<void> {
        if (this.sweeping) return;
        this.sweeping = true;
        try {
            const rows = await this.sources.createQueryBuilder("d")
                .innerJoin(ServiceRegistryEntity, "s", "s.id = d.serviceId AND s.enabled = :enabled", { enabled: true })
                .orderBy("d.checkedAt", "ASC").addOrderBy("d.serviceId", "ASC").take(48).getMany();
            await forEachServiceBounded(rows, async row => {
                try { await this.observe(row.serviceId); }
                catch { this.logger.warn(`Could not persist application discovery for service ${row.serviceId}`); }
            });
        } finally { this.sweeping = false; }
    }

    observe(serviceId: number): Promise<void> {
        const current = this.inFlight.get(serviceId);
        if (current) return current;
        const run = this.read(serviceId).finally(() => this.inFlight.delete(serviceId));
        this.inFlight.set(serviceId, run);
        return run;
    }

    private async read(serviceId: number): Promise<void> {
        const con = this.sources.manager;
        const service = await con.getRepository(ServiceRegistryEntity).findOne(serviceId);
        if (!service?.enabled) return;
        const source = await this.sources.createQueryBuilder("d").addSelect("d.runtimeProof")
            .where("d.serviceId = :serviceId", { serviceId }).getOne();
        if (!source) return;
        const started = new Date();
        let error: string | null = null;
        let candidate: ApplicationCandidate | null = null;
        try {
            if (source.deploymentAttempt !== null && !source.runtimeProof) throw new Error(UNVERIFIED);
            const declaration = await fetchDeclaration(source.origin, headers => {
                if (source.deploymentAttempt === null) return;
                const proof = headers.get(DEPLOYMENT_IDENTITY_HEADER);
                if (!proof || !/^[a-f0-9]{64}$/.test(proof) ||
                    digestDeploymentIdentity(proof) !== source.runtimeProof) throw new Error(UNVERIFIED);
            });
            if (source.deploymentAttempt === null && declaration.appKey !== service.key)
                throw new Error("APPLICATION_KEY_CHANGED");
            const { integration, discovery } = applicationFingerprints(declaration);
            candidate = { declaration, integrationFingerprint: integration, discoveryFingerprint: discovery,
                serviceRevision: service.configurationRevision, sourceRevision: source.revision,
                deploymentAttempt: source.deploymentAttempt, mfPreview: await previewMf(source.origin, declaration) };
        } catch (cause) {
            error = discoveryError(cause);
        }
        const dbStarted = con.connection.driver.preparePersistentValue(started, this.sources.metadata.findColumnWithPropertyName("checkedAt")!);
        await serviceRegistrationTransaction(con, async manager => {
            const latest = await manager.getRepository(ServiceRegistryEntity).findOne({
                where: { id: serviceId },
                ...(["mysql", "postgres"].includes(manager.connection.options.type) ? { lock: { mode: "pessimistic_write" as const } } : {}),
            });
            if (!latest?.enabled || latest.configurationRevision !== service.configurationRevision) return;
            let nextCandidate = candidate, failure = error;
            if (nextCandidate && source.deploymentAttempt !== null) {
                const standalone = await this.registry.getRawByKey(nextCandidate.declaration.appKey, manager);
                if (standalone && standalone.id !== serviceId &&
                    await manager.getRepository(ApplicationDeclarationEntity).findOne({ where: { serviceId: standalone.id, deploymentAttempt: IsNull() } })) {
                    nextCandidate = null;
                    failure = "APPLICATION_KEY_IN_USE";
                }
            }
            await manager.createQueryBuilder().update(ApplicationDeclarationEntity).set({
                checkedAt: started,
                runtimeVerifiedAt: nextCandidate && source.deploymentAttempt !== null ? started : null,
                error: failure,
                ...(nextCandidate || failure === UNVERIFIED || failure === "APPLICATION_KEY_IN_USE" ? { candidate: nextCandidate } : {}),
            }).where("service_id = :serviceId AND revision = :revision AND (checked_at IS NULL OR checked_at < :started)",
                { serviceId, revision: source.revision, started: dbStarted }).execute();
        });
    }

    async approve(key: string, approval: Approval, actor: string, delivery?: {
        authorize: (manager: EntityManager, service: ServiceRegistryEntity, source: ApplicationDeclarationEntity) => Promise<void>;
    }) {
        await databaseTransaction(this.sources.manager, async manager => {
            const services = manager.getRepository(ServiceRegistryEntity);
            const sources = manager.getRepository(ApplicationDeclarationEntity);
            // Serialize new release reservations with approval. Keep the same app → directory lock order as deployment.
            const registered = approval.expectedDeploymentAttempt == null ? null : await services.findOne({ key });
            const owner = registered && await manager.getRepository(DeployIntegrationEntity).findOne({ directoryServiceId: registered.id });
            if (owner) await manager.getRepository(DeployableAppEntity).findOne({ where: { appId: owner.appId }, ...deploymentWriteLock(manager) });
            const service = await services.findOne({ where: { key }, ...deploymentWriteLock(manager) });
            assertServiceBaseline(service ?? null, approval);
            if (!service?.enabled || service.manifestVersion !== 2) throw new ConflictException("APPLICATION_DISCOVERY_NOT_ACTIVE");
            const source = await applicationDeclarationWithProof(manager, service.id, true);
            const candidate = source?.candidate;
            if (!candidate || source?.error || source.revision !== approval.expectedSourceRevision ||
                candidate.serviceRevision !== service.configurationRevision || source.deploymentAttempt !== approval.expectedDeploymentAttempt ||
                candidate.integrationFingerprint !== approval.expectedFingerprint)
                throw new ConflictException("APPLICATION_CANDIDATE_CHANGED");
            await delivery?.authorize(manager, service, source);
            const runtime = await applicationRuntimeEvidence(manager, service, source, true, !!delivery);
            if (runtime.requiresVerification && !runtime.verified)
                throw new ConflictException(delivery ? "DEPLOYMENT_APPROVAL_RUNTIME_UNVERIFIED" : "APPLICATION_CANDIDATE_CHANGED");
            const app = candidate.declaration;
            const { mfReleases, ...activeDeclaration } = app;
            await reserveMfNamespace(manager, service.id, app.appKey);
            const requested = new Set(app.requests?.map(request => request.code));
            if (!Array.isArray(approval.grants) || approval.grants.some(code => !requested.has(code)))
                throw new BadRequestException("APPLICATION_GRANT_NOT_REQUESTED");
            const grants = [...new Set(approval.grants)].sort();
            const projected = new Map<string, ServiceEntry>();
            const base = { name: app.name, baseUrl: source.origin, enabled: true, trustLevel: service.trustLevel, grants: [] };
            const entryKey = (identity: string) => `decl-${service.id}-${createHash("sha256").update(identity).digest("hex").slice(0, 24)}`;
            for (const entry of app.entries) {
                if (entry.type === "page") {
                    const page = entryKey(`page:${entry.id}`);
                    const prefix: string[] = [];
                    for (const segment of parseRoutePattern(entry.pathPattern)?.segments ?? []) {
                        if (segment.kind !== "static") break;
                        prefix.push(segment.value!);
                    }
                    projected.set(page, { ...base, entryType: "zone", pathPattern: entry.pathPattern,
                        gatewayTargets: { page: { serviceKey: key, basePath: entry.basePath ?? (prefix.length ? "/" + prefix.join("/") : "") } } });
                    continue;
                }
                const scope = entry.scope ?? key;
                const partition = entryKey(`scope:${scope}`);
                const current = projected.get(partition) ?? { ...base, scope, entryType: "none", gatewayTargets: {} };
                const plane = entry.type === "internalApi" ? "internal" : entry.type;
                if (Object.hasOwn(current.gatewayTargets!, plane))
                    throw new BadRequestException(`APPLICATION_DUPLICATE_PLANE: ${entry.id}`);
                if (entry.type === "admin") {
                    const prefix = `${key}:`;
                    const localPermission = entry.permission.startsWith(prefix) ? entry.permission.slice(prefix.length) : entry.permission;
                    const [resource, action, extra] = localPermission.split(":");
                    if (extra || !app.permissions?.[resource]?.includes(action))
                        throw new BadRequestException(`APPLICATION_ADMIN_PERMISSION_NOT_DECLARED: ${entry.id}`);
                    Object.assign(current, { entryType: "embed", permCode: prefix + localPermission, menuTitle: entry.menuTitle ?? app.name, menuIcon: entry.menuIcon ?? null });
                }
                current.gatewayTargets![plane] = { serviceKey: key, basePath: entry.type === "admin" ? entry.embedPath : entry.basePath };
                projected.set(partition, current);
            }
            const previouslyOwned = await services.find({ where: { declarationOwnerId: service.id } });
            const owned = new Map(previouslyOwned.map(entry => [entry.key, entry]));
            // Clear only this app's prior route claims inside the transaction, so approved entries can swap patterns.
            await services.update({ declarationOwnerId: service.id }, { scope: null, pathPattern: null });
            for (const [rowKey, entry] of projected) {
                const previous = owned.get(rowKey);
                const result = await this.registry.upsert(rowKey, entry, actor, previous
                    ? { expectedRevision: previous.configurationRevision, expectedServiceId: previous.id }
                    : { expectedRevision: 0 }, manager);
                await services.update({ id: result.id }, { declarationOwnerId: service.id });
            }
            for (const row of previouslyOwned) {
                if (!projected.has(row.key)) await services.delete({ id: row.id, declarationOwnerId: service.id });
            }
            const permissionSummary = Object.fromEntries(Object.entries(app.permissions ?? {}).map(([resource, actions]) => [
                resource, { actions: Object.fromEntries(actions.map(action => [action, { source: "explicit" }])) },
            ]));
            const applied = await services.update({ id: service.id, configurationRevision: service.configurationRevision }, {
                name: app.name, baseUrl: source.origin, healthPath: app.healthPath ?? null, grants,
                manifest: { permissions: permissionSummary, ...(app.install ? { install: app.install } : {}) },
                manifestFingerprint: candidate.integrationFingerprint, manifestFetchedAt: source.checkedAt,
                configurationRevision: service.configurationRevision + 1,
            });
            if (applied.affected !== 1) throw new ConflictException("APPLICATION_CANDIDATE_CHANGED");
            const activated = await sources.update({ serviceId: service.id, revision: source.revision }, {
                activeFingerprint: candidate.integrationFingerprint,
                activeDeploymentAttempt: candidate.deploymentAttempt,
                activeDeclaration,
                candidate: { ...candidate, serviceRevision: service.configurationRevision + 1 },
            });
            if (activated.affected !== 1) throw new ConflictException("APPLICATION_CANDIDATE_CHANGED");
        });
        return this.status(key);
    }

    async setEnabled(key: string, baseline: ServiceConfigurationBaseline, enabled: boolean) {
        if (typeof enabled !== "boolean") throw new BadRequestException("APPLICATION_ENABLED_REQUIRED");
        const id = await databaseTransaction(this.sources.manager, async manager => {
            const services = manager.getRepository(ServiceRegistryEntity);
            const service = await services.findOne({ where: { key } });
            assertServiceBaseline(service ?? null, baseline);
            if (!service || service.manifestVersion !== 2) throw new NotFoundException("APPLICATION_DISCOVERY_NOT_REGISTERED");
            const result = await services.update({ id: service.id, configurationRevision: service.configurationRevision }, {
                enabled, configurationRevision: service.configurationRevision + 1,
            });
            if (result.affected !== 1) throw new ConflictException("SERVICE_CONFIGURATION_CONFLICT");
            await services.createQueryBuilder().update().set({ enabled, configurationRevision: () => "configuration_revision + 1" })
                .where("declaration_owner_id = :id", { id: service.id }).execute();
            return service.id;
        });
        if (enabled) await this.observe(id);
        return this.status(key);
    }

    async remove(key: string, baseline: Removal, actor: string) {
        if (!Number.isSafeInteger(baseline?.expectedSourceRevision) || baseline.expectedSourceRevision < 1)
            throw new BadRequestException("APPLICATION_SOURCE_REVISION_REQUIRED");
        return serviceRegistrationTransaction(this.sources.manager, async manager => {
            const services = manager.getRepository(ServiceRegistryEntity);
            const sources = manager.getRepository(ApplicationDeclarationEntity);
            const service = await services.findOne({ where: { key } });
            assertServiceBaseline(service ?? null, baseline);
            const source = service?.manifestVersion === 2 && await sources.findOne(service.id);
            if (!service || !source) throw new NotFoundException("APPLICATION_DISCOVERY_NOT_REGISTERED");
            if (source.revision !== baseline.expectedSourceRevision)
                throw new ConflictException("APPLICATION_DISCOVERY_SOURCE_CONFLICT");
            if (service.enabled) throw new ConflictException("APPLICATION_DISABLE_BEFORE_REMOVAL");
            if (source.deploymentAttempt !== null) {
                const integration = await manager.getRepository(DeployIntegrationEntity).findOne({ deployedAttemptId: source.deploymentAttempt });
                if (integration) {
                    await lockDeployableApp(manager, integration.appId);
                    if (await manager.getRepository(DeploymentEntity).count({ appId: integration.appId,
                        envName: integration.envName, activeKey: Not(IsNull()) }))
                        throw new ConflictException("APPLICATION_DEPLOYMENT_IN_PROGRESS");
                }
            }

            const owned = await services.find({ where: { declarationOwnerId: service.id } });
            const keys = new Set([key, ...owned.map(row => row.key)]);
            const directory = await services.find({ select: ["key", "parentKey", "gatewayTargets"] });
            if (directory.some(row => !keys.has(row.key) && ((row.parentKey && keys.has(row.parentKey)) ||
                Object.values(row.gatewayTargets ?? {}).some(target => keys.has(target.serviceKey)))))
                throw new ConflictException("APPLICATION_DIRECTORY_REFERENCED");

            // Existing MF releases retain their publisher identity. Empty reservations can be reused.
            const namespaces = manager.getRepository(MfNamespace);
            if (await namespaces.findOne(service.id) &&
                !await manager.getRepository(MfProducer).count({ owner: String(service.id) }))
                await namespaces.delete({ serviceId: service.id });
            await services.delete({ declarationOwnerId: service.id });
            const removedSource = await sources.delete({ serviceId: service.id, revision: source.revision });
            const removedService = await services.delete({ id: service.id, configurationRevision: service.configurationRevision, enabled: false });
            if (removedSource.affected !== 1 || removedService.affected !== 1)
                throw new ConflictException("SERVICE_CONFIGURATION_CONFLICT");
            await manager.getRepository(ServiceEventEntity).save({
                source: "mosaic-core", type: "service.removed", by: actor,
                payload: { key, serviceId: service.id, name: service.name, baseUrl: service.baseUrl,
                    deploymentAttempt: source.deploymentAttempt, removedEntries: owned.length },
            });
            return { key, serviceId: service.id, removedEntries: owned.length };
        });
    }

    async setPublic(key: string, baseline: ServiceConfigurationBaseline, publicEnabled: boolean) {
        if (typeof publicEnabled !== "boolean") throw new BadRequestException("APPLICATION_PUBLIC_FLAG_REQUIRED");
        await databaseTransaction(this.sources.manager, async manager => {
            const services = manager.getRepository(ServiceRegistryEntity);
            const sources = manager.getRepository(ApplicationDeclarationEntity);
            const service = await services.findOne({ where: { key } });
            assertServiceBaseline(service ?? null, baseline);
            const source = service && await sources.findOne(service.id);
            if (!source || (publicEnabled && (!source.activeFingerprint || !service.enabled)))
                throw new ConflictException("APPLICATION_NOT_INTEGRATED");
            const result = await services.update({ id: service.id, configurationRevision: service.configurationRevision }, {
                configurationRevision: service.configurationRevision + 1,
            });
            if (result.affected !== 1) throw new ConflictException("SERVICE_CONFIGURATION_CONFLICT");
            const updated = await sources.update({ serviceId: service.id, revision: source.revision }, {
                publicEnabled, ...(source.candidate && source.candidate.serviceRevision === service.configurationRevision
                    ? { candidate: { ...source.candidate, serviceRevision: service.configurationRevision + 1 } } : {}),
            });
            if (updated.affected !== 1) throw new ConflictException("APPLICATION_DISCOVERY_SOURCE_CONFLICT");
        });
        return this.status(key);
    }

    async changeOrigin(key: string, baseline: ServiceConfigurationBaseline, originInput: string) {
        const origin = normalizeDiscoveryOrigin(originInput);
        const serviceId = await serviceRegistrationTransaction(this.sources.manager, async manager => {
            const services = manager.getRepository(ServiceRegistryEntity);
            const service = await services.findOne({ where: { key } });
            assertServiceBaseline(service ?? null, baseline);
            const source = service && await manager.getRepository(ApplicationDeclarationEntity).findOne(service.id);
            if (!source) throw new NotFoundException("APPLICATION_DISCOVERY_NOT_REGISTERED");
            if (source.deploymentAttempt !== null) throw new ConflictException("APPLICATION_SOURCE_MANAGED_BY_DEPLOYMENT");
            if (source.origin === origin) return service.id;
            // Bind all future approvals to the new source, but keep the old live origin until approval.
            const result = await services.update({ id: service.id, configurationRevision: service.configurationRevision }, {
                configurationRevision: service.configurationRevision + 1,
            });
            if (result.affected !== 1) throw new ConflictException("SERVICE_CONFIGURATION_CONFLICT");
            await this.configure(manager, service.id, origin);
            return service.id;
        });
        // A prior in-flight observation may be discarded; the periodic read will retry.
        await this.observe(serviceId);
        return this.status(key);
    }
}
