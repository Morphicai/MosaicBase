import { MfNamespace, reserveMfNamespace } from "../../federation/capability-discovery.entity";
import { MfProducer } from "../../federation/capability-registry.entity";
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { Interval } from "@nestjs/schedule";
import { InjectRepository } from "@nestjs/typeorm";
import { createHash } from "node:crypto";
import { EntityManager, IsNull, Not, Repository } from "typeorm";
import { ApplicationDeclaration, applicationFingerprints, MANIFEST_PATH, parseApplicationDeclaration } from "@mosaic-base/app-runtime/protocol";
import { INTERNAL_APP_ROOT, isReservedRootedPattern, parseRoutePattern, routeStaticRoot } from "@mosaic-base/common";
import { deploymentWriteLock, lockDeployableApp } from "../../deploy/apps/deployable-app-lock";
import { DeployIntegrationEntity } from "../../deploy/entities/deploy-integration.entity";
import { DeploymentEntity } from "../../deploy/entities/deployment.entity";
import { DeployableAppEntity } from "../../deploy/entities/deployable-app.entity";
import { APPLICATION_OBSERVATION_INTERVAL_MS, applicationDeclarationWithProof, applicationRuntimeEvidence } from "../../deploy/orchestration/application-runtime-evidence";
import { databaseTransaction } from "../../../shared/database/transaction";
import { PortalDomainService } from "../portal-domain.service";
import { ServiceEventEntity } from "../entities/service-event.entity";
import { ServiceRegistryEntity } from "../service-registry.entity";
import { ServiceEntry, ServiceRegistryService } from "../service-registry.service";
import { forEachServiceBounded, serviceCheck } from "../service-check";
import { assertServiceBaseline, ServiceConfigurationBaseline } from "../service-configuration";
import { GRANT_CODES } from "../service-trust.constants";
import { assertOriginAvailableForDeclaration, findDeclarationAtOrigin, isCommerceInstancePage, rootOrigin, serviceRegistrationTransaction } from "../service-registration";
import { ApplicationCandidate, ApplicationDeclarationEntity } from "./application-declaration.entity";
import { blogEntryKey, legacyBlogEntries } from "./bundled-blog";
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
    expectedCommerceImpact?: string;
    grants: string[];
    esmAppEntries?: string[];
    pageEntries?: Array<{
        id: string;
        name: string;
        portalVisibility: "primary" | "mapped-only";
        pathMode: "declared" | "internal";
    }>;
    selectedPages?: string[];
    disabledPages?: string[];
    primaryAssets?: string[];
    trustEsmAppCode?: true;
};
type Removal = ServiceConfigurationBaseline & { expectedSourceRevision: number };

function declarationEntryKey(serviceId: number, identity: string) {
    return `decl-${serviceId}-${createHash("sha256").update(identity).digest("hex").slice(0, 24)}`;
}

function pageKey(service: ServiceRegistryEntity, identity: string) {
    return blogEntryKey(service, identity) ?? declarationEntryKey(service.id, identity);
}

function sameCommerceRuntime(service: ServiceRegistryEntity, entry: ServiceEntry, grants: string[]) {
    const previous = service.gatewayTargets ?? {};
    const next = entry.gatewayTargets ?? {};
    const orderedSet = (values: string[]) => JSON.stringify([...new Set(values)].sort());
    const basePath = (value?: string) => (value ?? "").replace(/\/+$/, "");
    return service.entryType === entry.entryType && service.scope === entry.scope &&
        Object.keys(previous).length === Object.keys(next).length &&
        Object.entries(next).every(([plane, target]) => previous[plane]?.serviceKey === target.serviceKey &&
            basePath(previous[plane]?.basePath) === basePath(target.basePath)) &&
        orderedSet(service.permCodes?.length ? service.permCodes : service.permCode ? [service.permCode] : []) ===
            orderedSet(entry.permCodes ?? []) && orderedSet(service.grants ?? []) === orderedSet(grants);
}

function declaredAdminPermissions(key: string, entry: Extract<ApplicationDeclaration["entries"][number], { type: "admin" }>) {
    const prefix = `${key}:`;
    return [...new Set([entry.permission, ...(entry.permCodes ?? [])]
        .map(code => code.startsWith(prefix) ? code : prefix + code))];
}

function commerceAdoptionEntry(service: ServiceRegistryEntity, source: ApplicationDeclarationEntity, app: ApplicationDeclaration): ServiceEntry | null {
    if (service.key !== "order-service" || service.trustLevel !== "first-party" ||
        source.deploymentAttempt !== null || app.appKey !== service.key) return null;
    const admin = app.entries.find(entry => entry.type === "admin");
    const publicApi = app.entries.find(entry => entry.type === "publicApi");
    const internal = app.entries.find(entry => entry.type === "internalApi");
    if (rootOrigin(service.baseUrl) !== source.origin || app.entries.length !== 3 ||
        admin?.type !== "admin" || !admin.esmApp || admin.embedPath !== "/admin" || admin.scope !== "commerce" ||
        publicApi?.type !== "publicApi" || publicApi.basePath !== "/public" || publicApi.scope !== "commerce" ||
        internal?.type !== "internalApi" || internal.basePath !== "/" || internal.scope !== "commerce")
        throw new BadRequestException("APPLICATION_COMMERCE_DECLARATION_INVALID");
    return { name: app.name, baseUrl: source.origin, entryType: "embed", scope: "commerce", permCodes: declaredAdminPermissions(service.key, admin),
        gatewayTargets: {
            admin: { serviceKey: service.key, basePath: admin.embedPath },
            publicApi: { serviceKey: service.key, basePath: publicApi.basePath },
            internal: { serviceKey: service.key, basePath: internal.basePath },
        },
    };
}

function approvalGrants(app: ApplicationDeclaration, value: unknown): string[] {
    const requested = new Set(app.requests?.map(request => request.code));
    if (!Array.isArray(value) || value.some(code => !requested.has(code)))
        throw new BadRequestException("APPLICATION_GRANT_NOT_REQUESTED");
    return [...new Set(value)].sort();
}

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
        private readonly domains?: PortalDomainService,
    ) {}

    async register(originInput: string, actor: string, expectedAppKey?: string) {
        const origin = normalizeDiscoveryOrigin(originInput);
        const checkedAt = new Date();
        let declaration: ApplicationDeclaration;
        try { declaration = await fetchDeclaration(origin); }
        catch (cause) { throw new BadRequestException(discoveryError(cause)); }
        const key = declaration.appKey;
        if (expectedAppKey !== undefined && expectedAppKey !== key)
            throw new ConflictException("APPLICATION_KEY_CHANGED");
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
            if (existing && (await sources.findOne(existing.id)))
                throw new ConflictException("APPLICATION_KEY_IN_USE");
            const managed = await sources.find({ where: { deploymentAttempt: Not(IsNull()) },
                select: ["serviceId", "candidate", "activeDeclaration", "error"] });
            if (managed.some(source => source.activeDeclaration?.appKey === key ||
                (!source.error && source.candidate?.declaration.appKey === key))) throw new ConflictException("APPLICATION_KEY_IN_USE");
            const trustedExisting = existing?.trustLevel === "first-party" && existing.enabled && rootOrigin(existing.baseUrl) === origin;
            const bundledCommerce = key === "order-service" && trustedExisting &&
                ["none", "embed"].includes(existing.entryType) && existing.scope === "commerce";
            const adopting = bundledCommerce || (trustedExisting && key === "zone-content" && existing.entryType === "none");
            if ((existing && !adopting) || (key === "order-service" && !bundledCommerce))
                throw new ConflictException("APPLICATION_MANUAL_ENTRY_EXISTS");
            const entry = existing ?? await this.registry.upsert(key, {
                name: declaration.name, baseUrl: origin, enabled: true, entryType: "none", trustLevel: "third-party", grants: [],
            }, actor, { expectedRevision: 0 }, manager);
            const legacy = existing ? await legacyBlogEntries(manager, existing, origin, declaration) : new Map();
            const instanceIds = bundledCommerce ? (await manager.getRepository(ServiceRegistryEntity).find())
                .filter(row => rootOrigin(row.baseUrl) === origin && row.trustLevel === "first-party" &&
                    !row.grants?.length && isCommerceInstancePage(row)).map(row => row.id) : [];
            await this.configure(manager, entry.id, origin, undefined, [...legacy.values()].map(row => row.id).concat(instanceIds));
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
        managed?: { deploymentAttempt: string; runtimeProof: string | null }, adoptedIds?: number[],
    ): Promise<void> {
        const origin = normalizeDiscoveryOrigin(originInput);
        const sources = manager.getRepository(ApplicationDeclarationEntity);
        const existing = await sources.findOne({ where: { serviceId } });
        const deploymentAttempt = managed?.deploymentAttempt ?? null;
        if (existing && existing.origin === origin && existing.deploymentAttempt === deploymentAttempt) return;
        if (existing?.deploymentAttempt != null &&
            (deploymentAttempt == null || BigInt(existing.deploymentAttempt) >= BigInt(deploymentAttempt)))
            throw new ConflictException("APPLICATION_DISCOVERY_SOURCE_CONFLICT");
        await assertOriginAvailableForDeclaration(manager, origin, serviceId, adoptedIds);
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

    async previewCommerceApproval(key: string, baseline: Pick<Approval,
        "expectedRevision" | "expectedServiceId" | "expectedSourceRevision" | "expectedFingerprint" | "grants">) {
        if (key !== "order-service") throw new NotFoundException("APPLICATION_COMMERCE_PREVIEW_UNAVAILABLE");
        if (!baseline) throw new BadRequestException("APPLICATION_COMMERCE_PREVIEW_BASELINE_REQUIRED");
        return databaseTransaction(this.sources.manager, async manager => {
            const service = await this.registry.getRawByKey(key, manager);
            assertServiceBaseline(service ?? null, baseline);
            const source = service && await applicationDeclarationWithProof(manager, service.id);
            const candidate = source?.candidate;
            if (!service?.enabled || service.manifestVersion !== 2 || !source || !candidate || source.error ||
                source.revision !== baseline.expectedSourceRevision || candidate.integrationFingerprint !== baseline.expectedFingerprint ||
                candidate.serviceRevision !== service.configurationRevision)
                throw new ConflictException("APPLICATION_CANDIDATE_CHANGED");
            const proposed = commerceAdoptionEntry(service, source, candidate.declaration);
            if (!proposed) throw new NotFoundException("APPLICATION_COMMERCE_PREVIEW_UNAVAILABLE");
            return this.commerceImpact(manager, service, source, proposed, approvalGrants(candidate.declaration, baseline.grants));
        });
    }

    private async commerceImpact(manager: EntityManager, service: ServiceRegistryEntity, source: ApplicationDeclarationEntity,
        proposed: ServiceEntry, grants: string[]) {
        const currentPermissions = service.entryType === "embed"
            ? service.permCodes?.length ? service.permCodes : service.permCode ? [service.permCode] : []
            : [];
        const change = (current: readonly string[], next: readonly string[]) => ({
            current: [...new Set(current)].sort(),
            proposed: [...new Set(next)].sort(),
            added: next.filter(code => !current.includes(code)).sort(),
            removed: current.filter(code => !next.includes(code)).sort(),
        });
        const revisionChanges = !sameCommerceRuntime(service, proposed, grants);
        const identities = await this.domains?.serviceIdentityImpact(service, manager);
        const blockers = [
            ...(!identities ? ["COMMERCE_IDENTITY_IMPACT_UNAVAILABLE"] : []),
            ...(revisionChanges && identities?.some(item => item.state === "active")
                ? ["PORTAL_MIGRATION_REQUIRES_EXPLICIT_APPROVAL"] : []),
        ];
        const view = {
            key: service.key, serviceId: service.id, serviceRevision: service.configurationRevision,
            sourceRevision: source.revision, candidateFingerprint: source.candidate!.integrationFingerprint,
            adminPermissions: change(currentPermissions, proposed.permCodes ?? []),
            grants: change(service.grants ?? [], grants),
            currentTargets: service.gatewayTargets ?? {}, proposedTargets: proposed.gatewayTargets ?? {},
            revisionChanges, identities: identities ?? [], blockers,
        };
        return { ...view, fingerprint: createHash("sha256").update(JSON.stringify(view)).digest("hex") };
    }

    private async describe(service: ServiceRegistryEntity, source: ApplicationDeclarationEntity) {
        const key = service.key;
        const candidate = source.candidate;
        const evidence = service.enabled && !source.error && candidate && source.deploymentAttempt != null
            ? await applicationRuntimeEvidence(this.sources.manager, service, source) : null;
        const supportsEsmApp = candidate?.declaration.entries.some(entry => entry.type === "admin" && entry.esmApp);
        const canApproveEsmApp = !!(supportsEsmApp && evidence &&
            (await applicationRuntimeEvidence(this.sources.manager, service, source, false, true, true)).verified);
        const declaredAdmin = source.activeDeclaration?.entries.filter(entry => entry.type === "admin" && entry.esmApp) ?? [];
        const projected = declaredAdmin.length
            ? await this.sources.manager.getRepository(ServiceRegistryEntity).find({ where: { declarationOwnerId: service.id },
                select: ["key", "adminEsmApp"] })
            : [];
        const activeEsmAppEntries = declaredAdmin.filter(entry => entry.type === "admin" &&
            projected.some(row => row.key === declarationEntryKey(service.id, `scope:${entry.scope ?? key}`) && row.adminEsmApp?.codeTrust === "first-party"))
            .map(entry => entry.id);
        const pageEntries = source.activeDeclaration?.entries.some(entry => entry.type === "page" || entry.type === "asset")
            ? (await this.sources.manager.getRepository(ServiceRegistryEntity).find({
                where: { declarationOwnerId: service.id, entryType: "zone" },
                select: ["key", "id", "pageEntryName", "pathPattern", "portalVisibility", "portalAsset", "enabled"],
            }))
            : [];
        const esmAppReleaseChanged = declaredAdmin.length > 0 && source.activeDeploymentAttempt !== source.deploymentAttempt;
        const state = !service.enabled ? "stopped"
            : source.error === UNVERIFIED || (evidence?.requiresVerification && !evidence.verified) ? "unverified"
            : source.error ? "failed"
            : !candidate ? "waiting"
            : esmAppReleaseChanged || candidate.integrationFingerprint !== source.activeFingerprint || rootOrigin(service.baseUrl) !== source.origin ? "pending"
            : "active";
        return {
            key, serviceId: service.id, serviceRevision: service.configurationRevision, origin: source.origin,
            sourceRevision: source.revision, deploymentAttempt: source.deploymentAttempt, activeDeploymentAttempt: source.activeDeploymentAttempt, checkedAt: source.checkedAt,
            state, error: source.error, candidate, activeFingerprint: source.activeFingerprint,
            activeDeclaration: source.activeDeclaration,
            activePageEntries: source.activeDeclaration?.entries.flatMap(entry => {
                if (entry.type !== "page" && entry.type !== "asset") return [];
                const row = pageEntries.find(item => item.key === pageKey(service, `${entry.type}:${entry.id}`));
                return row ? [{ ...row, entryId: entry.id, declaredPath: entry.pathPattern }] : [];
            }) ?? [],
            activeGrants: service.grants ?? [],
            canApproveEsmApp, activeEsmAppEntries: esmAppReleaseChanged ? [] : activeEsmAppEntries,
            hasEsmAppApproval: activeEsmAppEntries.length > 0,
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

    async approve(key: string, approval: Approval, actor: string, policy?: {
        authorize?: (manager: EntityManager, service: ServiceRegistryEntity, source: ApplicationDeclarationEntity) => Promise<void>;
        approveEsmApp?: boolean;
    }) {
        const modes = approval?.esmAppEntries;
        if (modes !== undefined && (!Array.isArray(modes) || new Set(modes).size !== modes.length))
            throw new BadRequestException("APPLICATION_ESMAPP_ENTRIES_INVALID");
        if (modes !== undefined && !policy?.approveEsmApp)
            throw new ForbiddenException("APPLICATION_ESMAPP_APPROVAL_REQUIRED");
        if (modes?.length && approval.trustEsmAppCode !== true)
            throw new ForbiddenException("APPLICATION_ESMAPP_CODE_TRUST_REQUIRED");
        await serviceRegistrationTransaction(this.sources.manager, async manager => {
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
            await policy?.authorize?.(manager, service, source);
            const runtime = await applicationRuntimeEvidence(manager, service, source, true, !!policy?.authorize || !!modes?.length, !!modes?.length);
            if (modes?.length && !runtime.verified)
                throw new ConflictException("APPLICATION_ESMAPP_DEPLOYMENT_UNVERIFIED");
            if (runtime.requiresVerification && !runtime.verified)
                throw new ConflictException(policy?.authorize ? "DEPLOYMENT_APPROVAL_RUNTIME_UNVERIFIED" : "APPLICATION_CANDIDATE_CHANGED");
            const app = candidate.declaration;
            // Keep the bundled Commerce identity and existing Admin entry key during in-place approval.
            const commercePreview = commerceAdoptionEntry(service, source, app);
            const bundledCommerce = commercePreview !== null;
            const grants = approvalGrants(app, approval.grants);
            if (approval.expectedCommerceImpact !== undefined && !commercePreview)
                throw new BadRequestException("APPLICATION_COMMERCE_PREVIEW_UNAVAILABLE");
            if (commercePreview && (approval.expectedCommerceImpact !== undefined || !sameCommerceRuntime(service, commercePreview, grants))) {
                const impact = await this.commerceImpact(manager, service, source, commercePreview, grants);
                if (approval.expectedCommerceImpact !== undefined && impact.fingerprint !== approval.expectedCommerceImpact)
                    throw new ConflictException("APPLICATION_COMMERCE_PREVIEW_CHANGED");
                if (impact.blockers.length) throw new ConflictException(impact.blockers[0]);
            }
            if (modes?.some(id => !app.entries.some(entry => entry.id === id && entry.type === "admin" && entry.esmApp)))
                throw new BadRequestException("APPLICATION_ESMAPP_ENTRIES_INVALID");
            const pages = approval.pageEntries;
            if (pages !== undefined && (!Array.isArray(pages) || pages.length > 32 ||
                pages.some(page => !page || Object.keys(page).some(key => !["id", "name", "portalVisibility", "pathMode"].includes(key)) ||
                    !app.entries.some(entry => entry.id === page.id && entry.type === "page") ||
                    typeof page.name !== "string" || !/^[a-z][a-z0-9-]{0,49}$/.test(page.name) ||
                    !["primary", "mapped-only"].includes(page.portalVisibility) ||
                    !["declared", "internal"].includes(page.pathMode) ||
                    page.pathMode === "internal" && page.portalVisibility !== "mapped-only") ||
                new Set(pages.map(page => page.id)).size !== pages.length ||
                new Set(pages.map(page => page.name)).size !== pages.length)) {
                throw new BadRequestException("APPLICATION_PAGE_APPROVAL_INVALID");
            }
            const bundledBlog = Boolean(blogEntryKey(service, "page:blog"));
            const selectionValid = (ids: string[] | undefined, type: "page" | "asset") => ids === undefined ||
                Array.isArray(ids) && ids.length <= 32 && new Set(ids).size === ids.length &&
                ids.every(id => app.entries.some(entry => entry.type === type && entry.id === id));
            if ((!bundledBlog && approval.selectedPages !== undefined) ||
                !selectionValid(approval.selectedPages, "page") || !selectionValid(approval.disabledPages, "page") ||
                !selectionValid(approval.primaryAssets, "asset"))
                throw new BadRequestException("APPLICATION_PAGE_APPROVAL_INVALID");
            const legacy = await legacyBlogEntries(manager, service, source.origin, app);
            if (bundledBlog)
                await assertOriginAvailableForDeclaration(manager, source.origin, service.id, [...legacy.values()].map(row => row.id));
            const { mfReleases, ...activeDeclaration } = app;
            const activePages = new Set(source.activeDeclaration?.entries.filter(entry => entry.type === "page").map(entry => entry.id));
            if (approval.selectedPages !== undefined || bundledBlog) {
                const legacyPages = app.entries.filter(entry => legacy.has(pageKey(service, `${entry.type}:${entry.id}`))).map(entry => entry.id);
                const selection = new Set(approval.selectedPages ?? (source.activeDeclaration ? activePages : ["blog", ...legacyPages]));
                activeDeclaration.entries = app.entries.filter(entry => entry.type !== "page" || selection.has(entry.id));
            }
            await reserveMfNamespace(manager, service.id, app.appKey);
            const permissionSummary = Object.fromEntries(Object.entries(app.permissions ?? {}).map(([resource, entry]) => [
                resource, Array.isArray(entry)
                    ? { actions: Object.fromEntries(entry.map(action => [action, { source: "explicit" }])) }
                    : entry,
            ]));
            const projected = new Map<string, ServiceEntry>();
            const pageApprovals = new Map<string, { name: string; internalRoot?: string } | { asset: true; internalRoot?: string }>();
            const base = { name: app.name, baseUrl: source.origin, enabled: true, trustLevel: service.trustLevel, grants: [] };
            const previouslyOwned = await services.find({ where: { declarationOwnerId: service.id } });
            const owned = new Map([...legacy, ...previouslyOwned.map(entry => [entry.key, entry] as const)]);
            const entryKey = (identity: string) => declarationEntryKey(service.id, identity);
            for (const entry of activeDeclaration.entries) {
                if (entry.type === "page") {
                    const page = pageKey(service, `page:${entry.id}`);
                    const pattern = parseRoutePattern(entry.pathPattern);
                    if (!pattern || isReservedRootedPattern(entry.pathPattern))
                        throw new BadRequestException("APPLICATION_PAGE_PATTERN_INVALID");
                    const previous = owned.get(page);
                    const selection = pages?.find(item => item.id === entry.id);
                    const pageName = selection?.name ?? previous?.pageEntryName;
                    if (entry.entryName && !pageName) throw new BadRequestException("APPLICATION_PAGE_APPROVAL_REQUIRED");
                    if (selection && previous?.pageEntryName && selection.name !== previous.pageEntryName)
                        throw new ConflictException("APPLICATION_PAGE_NAME_IMMUTABLE");
                    const prefix = routeStaticRoot(pattern);
                    const internal = selection
                        ? selection.pathMode === "internal"
                        : previous?.pathPattern?.startsWith(INTERNAL_APP_ROOT + "/");
                    const root = internal ? `${INTERNAL_APP_ROOT}/${app.appKey}/${page}` : undefined;
                    const suffix = prefix === "/" && entry.pathPattern !== "/" ? entry.pathPattern : entry.pathPattern.slice(prefix.length);
                    const pathPattern = root ? root + suffix : entry.pathPattern;
                    if (pageName) pageApprovals.set(page, { name: pageName, internalRoot: root });
                    projected.set(page, { ...base, entryType: "zone", pathPattern,
                        enabled: approval.disabledPages ? !approval.disabledPages.includes(entry.id) : previous?.enabled ?? true,
                        ...(blogEntryKey(service, `page:${entry.id}`) && {
                            scope: previous?.scope ?? page, parentKey: key, healthPath: "/api/health",
                            ...(entry.id === "blog" && !previous && { menuTitle: "Blog" }),
                        }),
                        portalVisibility: selection?.portalVisibility ?? previous?.portalVisibility ?? "primary",
                        gatewayTargets: { page: { serviceKey: key, basePath: entry.basePath ?? (prefix === "/" ? "" : prefix) } } });
                    continue;
                }
                if (entry.type === "asset") {
                    const asset = pageKey(service, `asset:${entry.id}`);
                    const pattern = parseRoutePattern(entry.pathPattern);
                    if (!pattern || isReservedRootedPattern(entry.pathPattern))
                        throw new BadRequestException("APPLICATION_ASSET_PATTERN_INVALID");
                    const previous = owned.get(asset);
                    const primary = approval.primaryAssets ? approval.primaryAssets.includes(entry.id) :
                        previous ? previous.portalVisibility === "primary" :
                            bundledBlog && pages?.some(page => page.id === "blog" && page.portalVisibility === "primary");
                    const internalRoot = primary ? undefined : `${INTERNAL_APP_ROOT}/${app.appKey}/${asset}`;
                    const pathPattern = internalRoot ? internalRoot + entry.pathPattern.slice(routeStaticRoot(pattern).length) : entry.pathPattern;
                    projected.set(asset, { ...base, entryType: "zone", pathPattern, portalVisibility: primary ? "primary" : "mapped-only",
                        enabled: previous?.enabled ?? true,
                        ...(blogEntryKey(service, `asset:${entry.id}`) && { scope: previous?.scope ?? asset, parentKey: key, healthPath: "/api/health" }),
                        gatewayTargets: { page: { serviceKey: key, basePath: entry.basePath } } });
                    pageApprovals.set(asset, { asset: true, internalRoot });
                    continue;
                }
                const scope = entry.scope ?? key;
                const partition = bundledCommerce ? key : entryKey(`scope:${scope}`);
                const current = projected.get(partition) ?? { ...base, scope, entryType: "none", gatewayTargets: {} };
                const plane = entry.type === "internalApi" ? "internal" : entry.type;
                if (Object.hasOwn(current.gatewayTargets!, plane))
                    throw new BadRequestException(`APPLICATION_DUPLICATE_PLANE: ${entry.id}`);
                if (entry.type === "admin") {
                    const prefix = `${key}:`;
                    const permissions = declaredAdminPermissions(key, entry).map(code => {
                        const local = code.slice(prefix.length);
                        const [resource, action, extra] = local.split(":");
                        if (extra || !Object.hasOwn(permissionSummary, resource) ||
                            !Object.hasOwn(permissionSummary[resource].actions, action))
                            throw new BadRequestException(`APPLICATION_ADMIN_PERMISSION_NOT_DECLARED: ${entry.id}`);
                        return code;
                    });
                    const [permCode] = permissions;
                    const previous = owned.get(partition);
                    const previousTarget = previous?.gatewayTargets?.admin;
                    const keepApproval = previous?.adminEsmApp?.codeTrust === "first-party" && previous.adminEsmApp.appId === app.appKey
                        && previous.adminEsmApp.deploymentId === source.deploymentAttempt
                        && previous.baseUrl === source.origin
                        && previousTarget?.serviceKey === key && previousTarget.basePath === entry.embedPath;
                    const esmApp = entry.esmApp && (modes ? modes.includes(entry.id) : keepApproval);
                    Object.assign(current, { entryType: "embed", permCode, permCodes: [...new Set(permissions)],
                        menuTitle: entry.menuTitle ?? app.name, menuIcon: entry.menuIcon ?? null,
                        adminEsmApp: esmApp && source.deploymentAttempt ? { appId: app.appKey, deploymentId: source.deploymentAttempt, codeTrust: "first-party" } : null });
                }
                current.gatewayTargets![plane] = { serviceKey: key, basePath: entry.type === "admin" ? entry.embedPath : entry.basePath };
                projected.set(partition, current);
            }
            const mounted = new Map<string, { contract: string; root: string }>();
            for (const rowKey of owned.keys()) {
                if (!bundledBlog || !projected.has(rowKey)) continue;
                const zone = await this.registry.portalZone(rowKey, manager, true);
                if (zone) mounted.set(rowKey, { contract: zone.contract, root: routeStaticRoot(zone.pattern) });
            }
            // Clear only this app's prior route claims inside the transaction, so approved entries can swap patterns.
            if (bundledBlog) {
                for (const previous of previouslyOwned) {
                    const next = projected.get(previous.key);
                    if (!next || previous.scope !== (next.scope ?? null) || previous.pathPattern !== (next.pathPattern ?? null))
                        await services.update({ id: previous.id }, { scope: null, pathPattern: null });
                }
            } else {
                await services.update({ declarationOwnerId: service.id }, { scope: null, pathPattern: null });
            }
            const commerceEntry = bundledCommerce ? projected.get(key) : undefined;
            if (bundledCommerce && (!commerceEntry || commerceEntry.entryType !== "embed" ||
                !commerceEntry.gatewayTargets?.publicApi || !commerceEntry.gatewayTargets?.internal))
                throw new BadRequestException("APPLICATION_COMMERCE_DECLARATION_INVALID");
            for (const [rowKey, entry] of projected) {
                if (bundledCommerce && rowKey === key) continue;
                const previous = owned.get(rowKey);
                const result = await this.registry.upsert(rowKey, entry, actor, previous
                    ? { expectedRevision: previous.configurationRevision, expectedServiceId: previous.id }
                    : { expectedRevision: 0 }, manager, pageApprovals.get(rowKey));
                await services.update({ id: result.id }, { declarationOwnerId: service.id });
            }
            for (const row of previouslyOwned) {
                if (!projected.has(row.key)) await services.delete({ id: row.id, declarationOwnerId: service.id });
            }
            const equivalentCommerce = commerceEntry !== undefined && sameCommerceRuntime(service, commerceEntry, grants);
            const protectedDomains = commerceEntry && !equivalentCommerce && this.domains
                ? await this.domains.activeSiteIdentityConfigurations(manager) : [];
            const projectedOwner = commerceEntry && !equivalentCommerce ? await this.registry.upsert(key, {
                ...commerceEntry, healthPath: app.healthPath ?? null, metricsPath: service.metricsPath,
                toolsPath: service.toolsPath, grants, parentKey: service.parentKey, menuTitleReference: service.menuTitleReference,
            }, actor, { expectedRevision: service.configurationRevision, expectedServiceId: service.id }, manager) : service;
            if (protectedDomains.length)
                await this.domains?.assertSiteIdentityContinuity(protectedDomains, manager);
            // Equivalent in-place discovery changes metadata only. The live revision is also bound to
            // approved site identities and Commerce return destinations, including in-flight sessions.
            const serviceRevision = commerceEntry ? projectedOwner.configurationRevision : service.configurationRevision + 1;
            const applied = await services.update({ id: service.id, configurationRevision: projectedOwner.configurationRevision }, {
                name: app.name, baseUrl: equivalentCommerce ? service.baseUrl : source.origin,
                healthPath: app.healthPath ?? null, grants,
                manifest: { permissions: permissionSummary, ...(app.install ? { install: app.install } : {}) },
                manifestFingerprint: candidate.integrationFingerprint, manifestFetchedAt: source.checkedAt,
                configurationRevision: serviceRevision,
            });
            if (applied.affected !== 1) throw new ConflictException("APPLICATION_CANDIDATE_CHANGED");
            if (mounted.size) await this.domains?.rebindEntryMounts(mounted, actor, manager);
            const activated = await sources.update({ serviceId: service.id, revision: source.revision }, {
                activeFingerprint: candidate.integrationFingerprint,
                activeDeploymentAttempt: candidate.deploymentAttempt,
                activeDeclaration,
                candidate: { ...candidate, serviceRevision },
            });
            if (activated.affected !== 1) throw new ConflictException("APPLICATION_CANDIDATE_CHANGED");
            const previousModes = previouslyOwned.filter(row => row.adminEsmApp).map(row => row.key).sort();
            const nextModes = [...projected].filter(([, entry]) => entry.adminEsmApp).map(([entryKey]) => entryKey).sort();
            if (modes?.length || JSON.stringify(previousModes) !== JSON.stringify(nextModes))
                await manager.getRepository(ServiceEventEntity).save({
                    source: "mosaic-core", type: "service.admin-render-mode.approved", by: actor,
                    payload: { key, deploymentAttempt: source.deploymentAttempt, fingerprint: candidate.integrationFingerprint,
                        previousEntries: previousModes, entries: nextModes, ...(modes?.length && { codeTrust: "first-party" }) },
                });
        });
        return this.status(key);
    }

    async revokeEsmApp(key: string, baseline: ServiceConfigurationBaseline, actor: string) {
        await databaseTransaction(this.sources.manager, async manager => {
            const services = manager.getRepository(ServiceRegistryEntity);
            const service = await services.findOne({ where: { key }, ...deploymentWriteLock(manager) });
            assertServiceBaseline(service ?? null, baseline);
            if (!service || service.manifestVersion !== 2) throw new NotFoundException("APPLICATION_DISCOVERY_NOT_REGISTERED");
            const source = await manager.getRepository(ApplicationDeclarationEntity).findOne({ serviceId: service.id });
            if (!source) throw new NotFoundException("APPLICATION_DISCOVERY_NOT_REGISTERED");
            const entries = (await services.find({ where: { declarationOwnerId: service.id } })).filter(row => row.adminEsmApp);
            if (!entries.length) return;
            const revision = service.configurationRevision + 1;
            const updated = await services.update({ id: service.id, configurationRevision: service.configurationRevision }, { configurationRevision: revision });
            if (updated.affected !== 1) throw new ConflictException("SERVICE_CONFIGURATION_CONFLICT");
            for (const entry of entries) {
                const projected = await services.update({ id: entry.id, configurationRevision: entry.configurationRevision },
                    { adminEsmApp: null, configurationRevision: entry.configurationRevision + 1 });
                if (projected.affected !== 1) throw new ConflictException("SERVICE_CONFIGURATION_CONFLICT");
            }
            if (source.candidate?.serviceRevision === service.configurationRevision)
                await manager.getRepository(ApplicationDeclarationEntity).update({ serviceId: service.id, revision: source.revision },
                    { candidate: { ...source.candidate, serviceRevision: revision } });
            await manager.getRepository(ServiceEventEntity).save({
                source: "mosaic-core", type: "service.admin-render-mode.approved", by: actor,
                payload: { key, previousEntries: entries.map(entry => entry.key), entries: [] },
            });
        });
        return this.status(key);
    }

    async setPagesEnabled(key: string, baseline: ServiceConfigurationBaseline, enabled: boolean) {
        if (typeof enabled !== "boolean") throw new BadRequestException("APPLICATION_ENABLED_REQUIRED");
        await serviceRegistrationTransaction(this.sources.manager, async manager => {
            const services = manager.getRepository(ServiceRegistryEntity);
            const service = await services.findOne({ where: { key }, ...deploymentWriteLock(manager) });
            assertServiceBaseline(service ?? null, baseline);
            const sources = manager.getRepository(ApplicationDeclarationEntity);
            const source = service?.manifestVersion === 2 && await sources.findOne(service.id);
            if (!service?.enabled || !source || !source.activeDeclaration)
                throw new ConflictException("APPLICATION_NOT_INTEGRATED");
            const result = await services.createQueryBuilder().update()
                .set({ enabled, configurationRevision: () => "configuration_revision + 1" })
                .where("declaration_owner_id = :id AND entry_type = :zone AND portal_asset = :asset AND enabled != :enabled",
                    { id: service.id, zone: "zone", asset: false, enabled }).execute();
            if (!result.affected) return;
            const configurationRevision = service.configurationRevision + 1;
            const updated = await services.update({ id: service.id, configurationRevision: service.configurationRevision }, { configurationRevision });
            if (updated.affected !== 1) throw new ConflictException("SERVICE_CONFIGURATION_CONFLICT");
            if (source.candidate?.serviceRevision === service.configurationRevision)
                await sources.update({ serviceId: service.id, revision: source.revision },
                    { candidate: { ...source.candidate, serviceRevision: configurationRevision } });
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
            // Page rows keep their own saved switch. The directory checks the owner for effective page routing.
            await services.createQueryBuilder().update().set({ enabled, configurationRevision: () => "configuration_revision + 1" })
                .where("declaration_owner_id = :id AND (entry_type != :zone OR portal_asset = :asset)",
                    { id: service.id, zone: "zone", asset: true }).execute();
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
            if (service.key === "order-service" && service.trustLevel === "first-party")
                throw new ConflictException("APPLICATION_SOURCE_MANAGED_BY_DEPLOYMENT");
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
