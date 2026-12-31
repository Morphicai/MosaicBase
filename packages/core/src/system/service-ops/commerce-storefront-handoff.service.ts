import { BadRequestException, ConflictException, ForbiddenException, Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { createHash } from "node:crypto";
import { EntityManager, Repository } from "typeorm";
import { INTERNAL_APP_ROOT, normalizePortalOrigin, routePatternsOverlap } from "@mosaic-base/common";
import { CommerceStorefrontHandoffReceipt, StorefrontHandoffBinding, StorefrontHandoffPlan } from "./commerce-storefront-handoff.entity";
import { PortalDomainService } from "./portal-domain.service";
import { isCommerceInstancePage, serviceRegistrationTransaction } from "./service-registration";
import { ServiceRegistryEntity } from "./service-registry.entity";
import { ServiceRegistryService } from "./service-registry.service";

const operationIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const fingerprintPattern = /^[a-f0-9]{64}$/;
const slug = /^[a-z][a-z0-9-]{0,49}$/;
const addressPath = /^\/[a-z][a-z0-9-]*(?:\/[a-z][a-z0-9-]*)*$/;

function hash(value: unknown) {
    return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

type StorefrontHandoffExecution = {
    plan: StorefrontHandoffPlan;
    operationId: string;
    coreFingerprint: string;
};

@Injectable()
export class CommerceStorefrontHandoffService {
    constructor(
        @InjectRepository(CommerceStorefrontHandoffReceipt) private readonly receipts: Repository<CommerceStorefrontHandoffReceipt>,
        private readonly registry: ServiceRegistryService,
        private readonly domains: PortalDomainService,
    ) {}

    async preview(raw: unknown) {
        const plan = this.plan(raw);
        return serviceRegistrationTransaction(this.receipts.manager, async manager => {
            const { preview: { assetsToAdd: _assets, ...preview } } = await this.inspect(plan, manager);
            return preview;
        });
    }

    async execute(raw: unknown, actor: string) {
        const operation = this.execution(raw);
        return this.terminal(operation, actor, "committed");
    }

    async cancel(raw: unknown, actor: string) {
        const operation = this.execution(raw);
        return this.terminal(operation, actor, "cancelled");
    }

    async confirm(raw: unknown) {
        const operation = this.execution(raw);
        const verificationFingerprint = (raw as { verificationFingerprint?: unknown }).verificationFingerprint;
        if (typeof verificationFingerprint !== "string" || !fingerprintPattern.test(verificationFingerprint))
            throw new BadRequestException("COMMERCE_HANDOFF_VERIFICATION_REQUIRED");

        return serviceRegistrationTransaction(this.receipts.manager, async manager => {
            const repo = manager.getRepository(CommerceStorefrontHandoffReceipt);
            const receipt = await repo.findOne(operation.operationId);
            if (!receipt?.binding) throw new ConflictException("COMMERCE_HANDOFF_COMMIT_REQUIRED");
            this.assertPlan(receipt, operation);
            const observed = await this.observe(receipt, manager);
            if (!observed || hash(observed) !== verificationFingerprint)
                throw new ConflictException("COMMERCE_HANDOFF_VERIFICATION_CHANGED");
            await repo.update(receipt.operationId, { binding: observed });
            return this.result({ ...receipt, binding: observed }, manager);
        });
    }

    private async terminal(operation: StorefrontHandoffExecution, actor: string, status: "committed" | "cancelled") {
        const run = () => serviceRegistrationTransaction(this.receipts.manager, async manager => {
            const repo = manager.getRepository(CommerceStorefrontHandoffReceipt);
            const saved = await repo.findOne(operation.operationId);
            if (saved) {
                this.assertPlan(saved, operation);
                return this.result(saved, manager);
            }

            // Claim the unique operation ID before editing routes. Cancel and execute
            // compete on this row, and the receipt and route edits commit together.
            const receipt = repo.create({ ...operation, status, actor, recordedAt: new Date().toISOString(),
                entryId: null, routeRevision: null, binding: null });
            await repo.insert(receipt);
            if (status === "committed") {
                const { preview, zone } = await this.inspect(operation.plan, manager);
                if (!zone || preview.blockers.length || preview.coreFingerprint !== operation.coreFingerprint)
                    throw new ConflictException({ message: "COMMERCE_HANDOFF_CORE_REQUIRES_NEW_PREVIEW", blockers: preview.blockers });
                const { row } = zone;
                const entry = await this.registry.upsert(row.key, {
                    name: row.name, baseUrl: row.baseUrl, parentKey: row.parentKey ?? undefined,
                    healthPath: row.healthPath ?? undefined, metricsPath: row.metricsPath ?? undefined,
                    toolsPath: row.toolsPath ?? undefined, enabled: row.enabled, entryType: "zone",
                    pathPattern: preview.nextPathPattern, portalVisibility: operation.plan.action === "move" ? "mapped-only" : "primary",
                }, actor, { expectedRevision: row.configurationRevision, expectedServiceId: row.id }, manager, {
                    name: row.pageEntryName ?? row.key,
                    ...(operation.plan.action === "move" && { internalRoot: preview.nextPathPattern.slice(0, -2) }),
                });
                const assetsToAdd = await this.addStorefrontAssets(zone, preview.assetsToAdd, actor, manager);
                await this.domains.rebindEntryMounts(new Map([[row.key, { contract: zone.contract, root: zone.pattern.raw.slice(0, -2) }]]),
                    actor, manager, assetsToAdd);
                const current = await this.registry.portalZone(row.key, manager);
                if (!current || !current.row.scope) throw new ConflictException("COMMERCE_HANDOFF_BINDING_CHANGED");
                const domains = await this.domains.storefrontHandoffSnapshot(current, manager);
                if (domains.blockers.length || domains.assetsToAdd.size || !domains.destinations.length)
                    throw new ConflictException("COMMERCE_HANDOFF_DESTINATION_CHANGED");
                receipt.entryId = entry.id;
                receipt.routeRevision = entry.configurationRevision;
                receipt.binding = {
                    entryId: entry.id, scope: current.row.scope, configurationRevision: entry.configurationRevision,
                    pathPattern: current.pattern.raw, portalVisibility: current.row.portalVisibility,
                    zoneContract: current.contract, targetId: current.target.id,
                    targetRevision: current.target.configurationRevision, targetBaseUrl: current.target.baseUrl,
                    domains: domains.affected, destinations: domains.destinations,
                };
                await repo.update(receipt.operationId, {
                    entryId: receipt.entryId, routeRevision: receipt.routeRevision, binding: receipt.binding,
                });
            }
            return this.result(receipt, manager);
        });
        try {
            return await run();
        } catch (error) {
            // MySQL/PostgreSQL can report the competing receipt as a unique-key
            // violation. Re-read in a fresh transaction after that outcome.
            if (["23505", "ER_DUP_ENTRY", "SQLITE_CONSTRAINT_PRIMARYKEY", "SQLITE_CONSTRAINT_UNIQUE"].includes(error?.driverError?.code))
                return run();
            throw error;
        }
    }

    private async inspect(plan: StorefrontHandoffPlan, manager: EntityManager) {
        const directory = await this.registry.portalDirectory(manager);
        const zone = await this.registry.portalZone(plan.zoneKey, manager);
        const originalPattern = plan.path + "/*";
        const nextPathPattern = plan.action === "move"
            ? `${INTERNAL_APP_ROOT}/order-service/${zone?.row.pageEntryName ?? plan.zoneKey}/*` : originalPattern;
        const allowed = zone && this.isStorefront(zone.row, zone.target);
        if (!allowed) throw new ForbiddenException("COMMERCE_HANDOFF_STOREFRONT_NOT_ELIGIBLE");

        const blockers: string[] = [];
        if (plan.action === "move" && (zone.pattern.raw !== originalPattern || zone.row.portalVisibility !== "primary"))
            blockers.push("COMMERCE_HANDOFF_SOURCE_CHANGED");
        if (plan.action === "restore") {
            const latest = await this.latestCommit(zone.row.id, manager);
            if (!latest || latest.operationId !== plan.restoreOperationId || latest.plan.action !== "move" ||
                latest.plan.origin !== plan.origin || latest.plan.path !== plan.path || latest.plan.zoneKey !== plan.zoneKey ||
                latest.binding?.scope !== zone.row.scope || latest.binding.pathPattern !== zone.pattern.raw ||
                zone.row.portalVisibility !== "mapped-only")
                blockers.push("COMMERCE_HANDOFF_RESTORE_SOURCE_CHANGED");
        }

        const primaryConflicts = this.primaryOwners(directory, plan.zoneKey, originalPattern);
        for (const owner of primaryConflicts) blockers.push("PRIMARY_PATH_ALREADY_OWNED: " + owner.key);
        if (plan.action === "move") {
            for (const row of directory.byId.values()) {
                if (row.key !== plan.zoneKey && row.entryType === "zone" && row.pathPattern &&
                    (routePatternsOverlap(row.pathPattern, nextPathPattern) && row.pathPattern !== "/*" ||
                        row.pageEntryName === (zone.row.pageEntryName ?? zone.row.key)))
                    blockers.push("COMMERCE_HANDOFF_DESTINATION_OWNED: " + row.key);
            }
        }

        const domains = await this.domains.storefrontHandoffSnapshot(zone, manager);
        blockers.push(...domains.blockers, ...domains.rebindBlockers);
        if (!domains.destinations.some(destination => destination.origin.startsWith("https://")))
            blockers.push("COMMERCE_HANDOFF_HTTPS_DESTINATION_REQUIRED");
        const preview = {
            ...plan, scope: zone.row.scope!, entryId: zone.row.id, configurationRevision: zone.row.configurationRevision,
            currentPathPattern: zone.pattern.raw, nextPathPattern, destinations: domains.destinations,
            blockers: [...new Set(blockers)],
            assetMountsToAdd: [...domains.assetsToAdd.values()].flat().map(({ path, zoneKey }) => ({ path, zoneKey })),
            coreFingerprint: hash({ plan, entry: [zone.row.id, zone.row.configurationRevision, zone.contract, zone.row.pageEntryName],
                target: [zone.target.id, zone.target.configurationRevision], nextPathPattern, revisions: domains.revisions,
                primaryConflicts, blockers }),
        };
        return { preview: { ...preview, assetsToAdd: domains.assetsToAdd }, zone };
    }

    private async addStorefrontAssets(zone: NonNullable<Awaited<ReturnType<ServiceRegistryService["portalZone"]>>>,
        additions: Awaited<ReturnType<PortalDomainService["storefrontHandoffSnapshot"]>>["assetsToAdd"],
        actor: string, manager: EntityManager) {
        if (!additions.size) return additions;
        const key = "commerce-assets-" + zone.row.id;
        const root = INTERNAL_APP_ROOT + "/order-service/" + key;
        const existing = await this.registry.portalZone(key, manager);
        if (existing) {
            if (!existing.row.portalAsset || existing.target.id !== zone.target.id ||
                existing.basePath !== "/storefront/assets" || existing.pattern.raw !== root + "/*")
                throw new ConflictException("COMMERCE_HANDOFF_ASSET_ENTRY_OWNED");
        } else {
            await this.registry.upsert(key, {
                name: key, baseUrl: zone.target.baseUrl, entryType: "zone", enabled: true, grants: [],
                trustLevel: "first-party", pathPattern: root + "/*", portalVisibility: "mapped-only",
                gatewayTargets: { page: { serviceKey: "order-service", basePath: "/storefront/assets" } },
            }, actor, { expectedRevision: 0 }, manager, { asset: true, internalRoot: root });
        }
        return additions;
    }

    private async result(receipt: CommerceStorefrontHandoffReceipt, manager: EntityManager) {
        const observed = receipt.binding && await this.observe(receipt, manager);
        const { binding, ...metadata } = receipt;
        return {
            ...metadata,
            binding: binding && {
                entryId: binding.entryId, scope: binding.scope, configurationRevision: binding.configurationRevision,
                pathPattern: binding.pathPattern, portalVisibility: binding.portalVisibility,
                targetId: binding.targetId, targetRevision: binding.targetRevision, domains: binding.domains,
            },
            current: receipt.status === "cancelled" || !!observed && hash(observed) === hash(receipt.binding),
            verificationFingerprint: observed ? hash(observed) : null,
            destinations: observed?.destinations ?? receipt.binding?.destinations ?? [],
        };
    }

    private async observe(receipt: CommerceStorefrontHandoffReceipt, manager: EntityManager): Promise<StorefrontHandoffBinding | null> {
        const { binding, plan } = receipt;
        if (!binding || (await this.latestCommit(binding.entryId, manager))?.operationId !== receipt.operationId)
            return null;
        const zone = await this.registry.portalZone(plan.zoneKey, manager);
        if (!zone || !this.isStorefront(zone.row, zone.target) || zone.row.id !== binding.entryId || zone.row.scope !== binding.scope ||
            zone.pattern.raw !== binding.pathPattern || zone.row.portalVisibility !== binding.portalVisibility ||
            zone.contract !== binding.zoneContract || zone.target.id !== binding.targetId ||
            zone.target.baseUrl !== binding.targetBaseUrl)
            return null;
        if (plan.action === "restore" && this.primaryOwners(await this.registry.portalDirectory(manager), plan.zoneKey, plan.path + "/*").length)
            return null;
        const domains = await this.domains.storefrontHandoffSnapshot(zone, manager);
        if (!domains.destinations.length || domains.blockers.length || domains.assetsToAdd.size ||
            binding.domains.some(saved => !domains.affected.some(current => current.host === saved.host)) ||
            binding.destinations.some(saved => !domains.destinations.some(current =>
                current.origin === saved.origin && current.prefix === saved.prefix && (!saved.identity ||
                    current.identity?.appKey === saved.identity.appKey && current.identity.realmKey === saved.identity.realmKey &&
                    current.identity.applicationKey === saved.identity.applicationKey))) ||
            plan.action === "move" && !domains.destinations.some(destination => destination.identity))
            return null;
        return { ...binding, configurationRevision: zone.row.configurationRevision, targetRevision: zone.target.configurationRevision,
            domains: domains.affected, destinations: domains.destinations };
    }

    private latestCommit(entryId: number, manager: EntityManager) {
        return manager.getRepository(CommerceStorefrontHandoffReceipt).findOne({
            where: { entryId, status: "committed" }, order: { routeRevision: "DESC" },
        });
    }

    private primaryOwners(directory: Awaited<ReturnType<ServiceRegistryService["portalDirectory"]>>, zoneKey: string, pattern: string) {
        return [...directory.entries, ...directory.disabledPrimaryEntries]
            .filter(route => route.key !== zoneKey && route.pathPattern !== "/*" && routePatternsOverlap(pattern, route.pathPattern))
            .sort((left, right) => left.key.localeCompare(right.key));
    }

    private isStorefront(row: ServiceRegistryEntity, target: ServiceRegistryEntity) {
        return row.enabled && row.scope && row.trustLevel === "first-party" && !row.grants?.length &&
            !row.portalAsset && row.declarationOwnerId == null && row.manifestVersion !== 2 && isCommerceInstancePage(row) && row.gatewayTargets?.page.basePath === "/storefront" &&
            target.key === "order-service" && target.trustLevel === "first-party" && target.enabled &&
            target.grants?.includes("auth:introspect");
    }

    private assertPlan(receipt: CommerceStorefrontHandoffReceipt, operation: StorefrontHandoffExecution) {
        if (receipt.coreFingerprint !== operation.coreFingerprint || hash(receipt.plan) !== hash(operation.plan))
            throw new ConflictException("COMMERCE_HANDOFF_OPERATION_MISMATCH");
    }

    private execution(raw: unknown): StorefrontHandoffExecution {
        const plan = this.plan(raw);
        const { operationId, coreFingerprint } = raw as Record<string, unknown>;
        if (typeof operationId !== "string" || !operationIdPattern.test(operationId) ||
            typeof coreFingerprint !== "string" || !fingerprintPattern.test(coreFingerprint))
            throw new BadRequestException("COMMERCE_HANDOFF_OPERATION_INVALID");
        return { plan, operationId, coreFingerprint };
    }

    private plan(raw: unknown): StorefrontHandoffPlan {
        const { action, zoneKey, origin, path, restoreOperationId } = (raw ?? {}) as Record<string, unknown>;
        if ((action !== "move" && action !== "restore") || typeof zoneKey !== "string" || !slug.test(zoneKey) ||
            typeof origin !== "string" || normalizePortalOrigin(origin) !== origin || origin !== this.domains.primaryOrigin() ||
            typeof path !== "string" || path.length > 64 || !addressPath.test(path) ||
            (action === "restore" ? typeof restoreOperationId !== "string" || !operationIdPattern.test(restoreOperationId)
                : restoreOperationId !== undefined))
            throw new BadRequestException("COMMERCE_HANDOFF_PLAN_INVALID");
        return { action, zoneKey, origin, path, ...(typeof restoreOperationId === "string" && { restoreOperationId }) };
    }
}
