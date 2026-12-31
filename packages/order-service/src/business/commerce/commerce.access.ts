import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { normalizePortalOrigin, portalPathSuffix } from "@mosaic-base/common";
import { MosaicServerSdk } from "@mosaic-base/server-sdk";
import { matches } from "@mosaic-base/permission";
import type { EntityManager } from "typeorm";
import type { SiteRequestContext } from "@mosaic-base/server-sdk";
import type { Buyer, CheckoutKind, CheckoutOperation } from "@mosaic-base/commerce-contract";
import { createHash, randomUUID } from "node:crypto";
import { CommerceDatabase, isUniqueViolation } from "./commerce.database";
import { CommerceAppAudit, CommerceAppRecord, CommerceCheckout, CommerceOrder, CommercePayment, CommerceProviderConnection, CommerceStorefrontHandoff } from "./commerce.entity";
import type { StorefrontHandoffPlan } from "./commerce.entity";
import { effectiveCheckoutApplicationKey, effectiveCheckoutPath, effectiveCheckoutPublicOrigin } from "./commerce-checkout-claim";
import type { SaveCommerceAppDto } from "./commerce.dto";
import type { Request } from "express";

export interface CommerceApplication {
    appKey: string;
    realmKey: string;
    publicOrigin: string;
    adminIds: string[];
    serviceKeys: string[];
    shopScope?: string | null;
    shopPath?: string | null;
}

export interface CommerceRequest extends Request {
    user?: { id?: string | number; type?: number; perms?: string[] };
    clientUser?: Buyer;
    siteContext?: SiteRequestContext;
    serviceIdentity?: { key: string; grants?: string[] };
}

/** No site implies the primary site. An empty site grant never means unrestricted. */
export function siteConnections(site?: SiteRequestContext): string[] | undefined {
    if (!site) return undefined;
    if (site.resourceKey) return site.resourceKeys ? [] : [site.resourceKey];
    return site.resourceKeys ?? [];
}

export interface CheckoutAuthorization {
    authorized: boolean;
    resourceKeys?: string[];
    delegatedOperations?: CheckoutOperation[];
    delegatedConnections?: string[];
    returnUrl?: string;
    checkoutReturnBinding?: string;
    shopMounted?: boolean;
}

export type CheckoutSourceOperation =
    | "pay"
    | "checkouts"
    | "v2_create"
    | "v2_read"
    | "v2_quote"
    | "v2_confirm"
    | "v2_handoff"
    | "v2_pay"
    | "v2_refresh"
    | "v2_complete"
    | "v2_cancel";

@Injectable()
export class CommerceAccess {
    private sdk?: MosaicServerSdk;
    private readonly apps = new Map<string, CommerceApplication>();
    constructor(private readonly config: ConfigService, private readonly db?: CommerceDatabase) {
        const applications: CommerceApplication[] = JSON.parse(config.get("COMMERCE_APPS") || "[]");
        for (const app of applications) {
            if (!/^[a-z][a-z0-9-]{0,49}$/.test(app.appKey) || this.apps.has(app.appKey) ||
                typeof app.realmKey !== "string" || !app.realmKey || app.realmKey.length > 100 ||
                !/^https?:/.test(app.publicOrigin) || new URL(app.publicOrigin).origin !== app.publicOrigin ||
                !Array.isArray(app.adminIds) || !app.adminIds.every(id => typeof id === "string" && id.length) ||
                !Array.isArray(app.serviceKeys) || !app.serviceKeys.every(key => typeof key === "string" && key.length)) {
                throw new Error("Invalid COMMERCE_APPS application binding");
            }
            this.apps.set(app.appKey, app);
        }
    }

    async onApplicationBootstrap() {
        if (!this.db) return;
        const fallbackShop = this.config.get<string>("COMMERCE_SHOP_APP_KEY");
        if (!this.apps.size) return;
        await this.db.transaction(async manager => {
            const handoff = await this.db!.lockStorefrontHandoff(manager, false);
            // An interrupted handoff must survive restarts. Allow the service to start so old orders remain readable.
            if (handoff.operation && !handoff.operation.completed) return;
            for (const app of this.apps.values()) {
                if (await manager.findOne(CommerceAppRecord, { appKey: app.appKey })) continue;
                await manager.insert(CommerceAppRecord, { ...app, salesEnabled: true, revision: 1,
                    locales: ["en", "zh-CN"], defaultLocale: "en", currencies: [], defaultCurrency: "USD",
                    ...(fallbackShop === app.appKey && app.shopScope === undefined && app.shopPath === undefined &&
                        { shopScope: "shop", shopPath: "/shop" }),
                });
            }
        });
    }

    async application(appKey: string): Promise<CommerceAppRecord> {
        const app = await this.db?.read(manager => manager.findOne(CommerceAppRecord, { appKey }));
        if (!app) throw new NotFoundException("Application not enabled for Commerce");
        return app;
    }

    // Only public login routing hints belong in the anonymous HTML shell.
    async checkoutLogin(mount: string, sessionId?: string) {
        return this.db!.read(async manager => {
            if (!sessionId) return await manager.count(CommerceAppRecord, { checkoutPath: mount }) ? {} : null;
            const session = await manager.findOne(CommerceCheckout, { sessionId });
            if (!session || effectiveCheckoutPath(session) !== mount) return null;
            const { realmKey, appKey } = session;
            const applicationKey = effectiveCheckoutApplicationKey(session);
            const publicOrigin = effectiveCheckoutPublicOrigin(session);
            const app = await manager.findOne(CommerceAppRecord, { appKey, realmKey, applicationKey, publicOrigin, checkoutPath: mount });
            return app ? { realmKey, applicationKey, appKey } : null;
        });
    }

    async shopApplications(scope: string) {
        if (!scope) return { primary: undefined, apps: [] };
        const apps = await this.db!.read(manager => manager.find(CommerceAppRecord, {
            where: { shopScope: scope }, order: { appKey: "ASC" },
        }));
        const preferred = this.config.get<string>("COMMERCE_SHOP_APP_KEY");
        const primary = apps.find(app => app.appKey === preferred) ?? apps[0];
        return { primary, apps: primary ? apps.filter(app =>
            app.publicOrigin === primary.publicOrigin && app.shopPath === primary.shopPath) : [] };
    }

    async buyer(appKey: string, req: CommerceRequest): Promise<Buyer> {
        const app = await this.application(appKey);
        const buyer = req.clientUser;
        if (!buyer) throw new UnauthorizedException("Sign in to continue");
        const site = req.siteContext;
        if (site && (!siteConnections(site)?.length || site.appKey !== appKey || site.realmKey !== app.realmKey ||
            site.applicationKey !== app.applicationKey || site.origin !== req.get("x-mosaic-portal-origin"))) {
            throw new ForbiddenException("Site is not authorized for this shop");
        }
        if (req.method !== "GET" && req.get("origin") !== (site?.origin ?? app.publicOrigin)) {
            throw new ForbiddenException("Same-origin purchase required");
        }
        if (buyer.realmKey !== app.realmKey) throw new ForbiddenException("Session is outside the application's Realm");
        if (buyer.userId.length > 128) throw new ForbiddenException("Unsupported buyer identity");
        return buyer;
    }

    async adminApplications(req: CommerceRequest): Promise<string[]> {
        const id = String(req.user?.id ?? "");
        const apps = await this.db!.read(manager => manager.find(CommerceAppRecord, { order: { appKey: "ASC" } }));
        return apps.filter(app => app.adminIds.includes(id)).map(app => app.appKey);
    }

    async admin(appKey: string, req: CommerceRequest): Promise<void> {
        const app = await this.application(appKey);
        if (!app.adminIds.includes(String(req.user?.id ?? ""))) throw new ForbiddenException("Application access denied");
    }

    async service(appKey: string, req: CommerceRequest): Promise<void> {
        await this.requireDeliveryService(appKey, req.serviceIdentity?.key ?? "");
    }

    async configurations() {
        const apps = await this.db!.read(manager => manager.find(CommerceAppRecord, { order: { appKey: "ASC" } }));
        return apps.map(({ checkoutReturnBinding: _binding, ...configuration }) => configuration);
    }

    async previewStorefrontHandoff(origin: unknown, path: unknown, request: CommerceRequest) {
        const address = this.storefrontHandoffAddress(origin, path);
        const actor = String(request.user?.id ?? "");
        try {
            return await this.db!.snapshot(manager => this.storefrontHandoffInventory(manager, address, actor));
        } catch (error) {
            if (error instanceof NotFoundException) throw error;
            return { ...address, complete: false as const, blockers: ["COMMERCE_HANDOFF_INVENTORY_INCOMPLETE"] };
        }
    }

    async prepareStorefrontHandoff(origin: unknown, path: unknown, inventoryFingerprint: string, request: CommerceRequest, core?: StorefrontHandoffPlan, destinationCount = 0) {
        const address = this.storefrontHandoffAddress(origin, path);
        const actor = this.storefrontOperator(request);
        return this.db!.transaction(async manager => {
            const handoff = await this.db!.lockStorefrontHandoff(manager, true);
            if (handoff.operation && !handoff.operation.completed) throw new ConflictException("COMMERCE_STOREFRONT_HANDOFF_ACTIVE");
            const preview = await this.storefrontHandoffInventory(manager, address, actor, core?.scope);
            if (!preview.complete || preview.blockers.length || preview.inventoryFingerprint !== inventoryFingerprint ||
                (core?.action === "move" && (preview.ownersMissingIdentity > 0 || preview.ownerCount > destinationCount))) {
                throw new ConflictException("COMMERCE_STOREFRONT_HANDOFF_REQUIRES_NEW_PREVIEW");
            }
            const operation = { ...address, inventoryFingerprint, actor, operationId: randomUUID(), preparedAt: new Date().toISOString(), ...(core && { core }) };
            await manager.update(CommerceStorefrontHandoff, { id: handoff.id }, { revision: handoff.revision + 1, operation });
            return operation;
        });
    }

    async planStorefrontHandoff(input: Partial<StorefrontHandoffPlan> & { inventoryFingerprint?: string }, request: CommerceRequest, prepare: boolean) {
        const { origin, path } = this.storefrontHandoffAddress(input?.origin, input?.path);
        const { action, zoneKey, restoreOperationId } = input;
        if ((action !== "move" && action !== "restore") || typeof zoneKey !== "string" || !/^[a-z][a-z0-9-]{0,79}$/.test(zoneKey) ||
            (action === "move" ? restoreOperationId !== undefined : !this.validHandoffId(restoreOperationId))) {
            throw new BadRequestException("COMMERCE_HANDOFF_PLAN_INVALID");
        }
        const actor = this.storefrontOperator(request);
        const plan = { action, origin, path, zoneKey, ...(restoreOperationId && { restoreOperationId }) };
        const inventory = await this.previewStorefrontHandoff(origin, path, request);
        // Do not expose the directory preview to a caller missing any affected Commerce App.
        if (!inventory.complete) {
            if (prepare) throw new ConflictException("COMMERCE_STOREFRONT_HANDOFF_REQUIRES_NEW_PREVIEW");
            return { inventory, core: null };
        }
        const core = await this.requestCoreHandoff("preview", plan, actor, request);
        if (!Array.isArray(core.destinations) || !Array.isArray(core.blockers) || !core.blockers.every(value => typeof value === "string") ||
            typeof core.coreFingerprint !== "string" || !/^[a-f0-9]{64}$/.test(core.coreFingerprint) ||
            typeof core.scope !== "string") {
            throw new ServiceUnavailableException("COMMERCE_HANDOFF_CORE_REPLY_INVALID");
        }
        if (action === "move" && (inventory.ownersMissingIdentity > 0 || inventory.ownerCount > core.destinations.length)) {
            core.blockers = [...core.blockers, "COMMERCE_HANDOFF_DESTINATION_IDENTITY_REQUIRED"];
        }
        if (!prepare) return { inventory, core };
        if ((core.blockers as string[]).length || input.coreFingerprint !== core.coreFingerprint ||
            input.inventoryFingerprint !== inventory.inventoryFingerprint) {
            throw new ConflictException("COMMERCE_STOREFRONT_HANDOFF_REQUIRES_NEW_PREVIEW");
        }
        return this.prepareStorefrontHandoff(origin, path, inventory.inventoryFingerprint, request, {
            ...plan, coreFingerprint: core.coreFingerprint, scope: core.scope,
        }, core.destinations.length);
    }

    async storefrontHandoffOperation(request: CommerceRequest) {
        const actor = this.storefrontOperator(request);
        return this.db!.snapshot(async manager => {
            await this.assertStorefrontOperator(manager, actor);
            const handoff = await manager.findOne(CommerceStorefrontHandoff, { id: 1 });
            if (!handoff) throw new ServiceUnavailableException("COMMERCE_STOREFRONT_HANDOFF_UNAVAILABLE");
            return handoff.operation;
        });
    }

    async finishStorefrontHandoff(operationId: string, action: "execute" | "cancel" | "confirm", request: CommerceRequest, verificationFingerprint?: string) {
        if (!this.validHandoffId(operationId)) throw new BadRequestException("COMMERCE_HANDOFF_OPERATION_INVALID");
        const actor = this.storefrontOperator(request);
        const operation = await this.storefrontHandoffOperation(request);
        if (operation?.operationId !== operationId || !operation.core) {
            throw new NotFoundException("COMMERCE_HANDOFF_OPERATION_NOT_FOUND");
        }
        if (operation.completed) return operation;
        if (action === "confirm" && (typeof verificationFingerprint !== "string" || !/^[a-f0-9]{64}$/.test(verificationFingerprint))) {
            throw new BadRequestException("COMMERCE_HANDOFF_VERIFICATION_INVALID");
        }
        const { scope, ...plan } = operation.core;
        const address = { origin: operation.origin, path: operation.path };
        if (action !== "cancel") {
            await this.db!.snapshot(async manager => this.verifyPreparedStorefront(manager, address, actor, scope, operation.inventoryFingerprint));
        }
        const receipt = await this.requestCoreHandoff(action, {
            ...plan, operationId, ...(action === "confirm" && { verificationFingerprint }),
        }, actor, request);
        if (receipt.operationId !== operationId || receipt.coreFingerprint !== plan.coreFingerprint ||
            (receipt.status !== "committed" && receipt.status !== "cancelled")) {
            throw new ServiceUnavailableException("COMMERCE_HANDOFF_CORE_REPLY_INVALID");
        }
        if (receipt.status === "committed" && receipt.current !== true) {
            return { ...operation, coreReceipt: receipt };
        }
        return this.db!.transaction(async manager => {
            const handoff = await this.db!.lockStorefrontHandoff(manager, true);
            const active = handoff.operation;
            await this.assertStorefrontOperator(manager, actor);
            if (active?.operationId !== operationId) throw new ConflictException("COMMERCE_HANDOFF_OPERATION_CHANGED");
            if (active.completed) return active;
            if (receipt.status === "committed") {
                await this.verifyPreparedStorefront(manager, address, actor, scope, operation.inventoryFingerprint);
                if (plan.action === "move") {
                    const apps = await manager.find(CommerceAppRecord, {
                        where: { publicOrigin: address.origin, shopPath: address.path, shopScope: scope },
                        select: ["appKey", "realmKey", "applicationKey"],
                    });
                    const destinations = receipt.destinations as Array<{ identity?: { appKey?: string; realmKey?: string; applicationKey?: string } }> | undefined;
                    if (!Array.isArray(destinations) || apps.some(app => !destinations.some(destination =>
                        destination?.identity?.appKey === app.appKey && destination.identity.realmKey === app.realmKey &&
                        destination.identity.applicationKey === app.applicationKey))) {
                        throw new ConflictException("COMMERCE_HANDOFF_DESTINATION_IDENTITY_REQUIRED");
                    }
                }
            }
            const completed = { ...active, completed: receipt.status as "committed" | "cancelled" };
            await manager.update(CommerceStorefrontHandoff, { id: handoff.id }, { revision: handoff.revision + 1, operation: completed });
            return completed;
        });
    }

    private async verifyPreparedStorefront(manager: EntityManager, address: { origin: string; path: string }, actor: string,
        scope: string, fingerprint: string) {
        const inventory = await this.storefrontHandoffInventory(manager, address, actor, scope);
        if (!inventory.complete || inventory.blockers.length || inventory.inventoryFingerprint !== fingerprint) {
            throw new ConflictException("COMMERCE_HANDOFF_INVENTORY_CHANGED");
        }
    }

    private validHandoffId(value: unknown): value is string {
        return typeof value === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value);
    }

    private storefrontOperator(request: CommerceRequest) {
        const actor = String(request.user?.id ?? "");
        if (!actor || (request.user?.type !== 0 && !request.user?.perms?.some(held => matches(held, "order-service:application:write")))) {
            throw new ForbiddenException("Commerce application write permission required");
        }
        return actor;
    }

    private async assertStorefrontOperator(manager: EntityManager, actor: string) {
        const apps = await manager.find(CommerceAppRecord, { select: ["adminIds"], take: 5001 });
        if (!apps.length || apps.length > 5000 || apps.some(app => !app.adminIds.includes(actor))) {
            throw new ForbiddenException("COMMERCE_HANDOFF_INVENTORY_INCOMPLETE");
        }
    }

    private async requestCoreHandoff(action: "preview" | "execute" | "cancel" | "confirm", body: object, actor: string, request: CommerceRequest) {
        const authorization = request.get("x-mosaic-core-authorization");
        if (!authorization?.startsWith("Bearer ")) throw new UnauthorizedException("Platform administrator bearer required");
        let reply: Response;
        let payload: { data?: Record<string, unknown>; msg?: unknown; message?: unknown };
        try {
            reply = await fetch(`${this.apiUrl()}/system/commerce-storefront-handoff/${action}`, {
                method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
                headers: {
                    authorization, "content-type": "application/json",
                    "x-mosaic-commerce-actor": actor,
                    "x-mosaic-commerce-service-token": this.serviceSdk().getServiceToken(),
                },
                body: JSON.stringify(body),
            });
            payload = await reply.json();
        } catch {
            throw new ServiceUnavailableException("COMMERCE_HANDOFF_CORE_UNAVAILABLE");
        }
        if (reply.status === 401 || reply.status === 403) throw new ForbiddenException("Platform administrator approval required");
        if (reply.status === 409 || reply.status === 400 || reply.status === 404) {
            const reason = [payload.msg, payload.message].find(value => typeof value === "string" && /^[A-Z][A-Z0-9_]+(?:: [a-z0-9-]+)?$/.test(value)) as string | undefined;
            throw new ConflictException(reason || "COMMERCE_HANDOFF_CORE_CONFLICT");
        }
        if (!reply.ok || !payload.data || typeof payload.data !== "object") {
            throw new ServiceUnavailableException("COMMERCE_HANDOFF_CORE_REPLY_INVALID");
        }
        return payload.data;
    }

    private storefrontHandoffAddress(origin: unknown, path: unknown) {
        if (typeof origin !== "string" || normalizePortalOrigin(origin) !== origin ||
            typeof path !== "string" || path.length > 64 || !/^\/[a-z][a-z0-9-]*(?:\/[a-z][a-z0-9-]*)*$/.test(path)) {
            throw new BadRequestException("COMMERCE_HANDOFF_ADDRESS_INVALID");
        }
        return { origin, path };
    }

    private async storefrontHandoffInventory(manager: EntityManager, address: { origin: string; path: string }, actor: string, scope?: string) {
        const { origin, path } = address;
        const incomplete = { ...address, complete: false as const, blockers: ["COMMERCE_HANDOFF_INVENTORY_INCOMPLETE"] };
        const matchesPath = (value?: string | null) => !!value && portalPathSuffix(value.split(/[?#]/, 1)[0], path) !== null;
        const matchesAddress = (candidateOrigin?: string, candidatePath?: string | null) =>
            candidateOrigin === origin && matchesPath(candidatePath);
        const batchLimit = 5_000;
        // Return no partial counts if the operator cannot account for every app that might use the old site.
        const apps = await manager.find(CommerceAppRecord, { order: { appKey: "ASC" }, take: batchLimit + 1 });
        if (apps.length > batchLimit || !actor || apps.some(app => !app.adminIds.includes(actor))) return incomplete;
        const owners = apps.filter(app => app.publicOrigin === origin && app.shopPath === path);
        if (!owners.length) throw new NotFoundException("COMMERCE_HANDOFF_STOREFRONT_NOT_FOUND");
        if (scope && owners.some(app => app.shopScope !== scope)) return incomplete;
        const connections = await manager.find(CommerceProviderConnection, { order: { connectionId: "ASC" }, take: batchLimit + 1,
            select: ["appKey", "connectionId", "checkoutOrigin", "executionOrigins", "salesRevision"] });
        const outstanding = await manager.createQueryBuilder(CommerceCheckout, "checkout")
            .leftJoin(CommerceOrder, "orders", "orders.orderNo = checkout.orderNo AND orders.appKey = checkout.appKey")
            .where("checkout.expiresAt > :now", { now: new Date().toISOString() })
            .andWhere("(checkout.orderNo IS NULL OR orders.status IS NULL OR orders.status = :status)", { status: "pending" })
            .take(batchLimit + 1).getMany();
        const attempts = await manager.find(CommercePayment, { where: { status: "pending" }, take: batchLimit + 1,
            select: ["appKey", "checkoutEntry", "status"] });
        if ([connections, outstanding, attempts].some(items => items.length > batchLimit)) return incomplete;
        const counts = {
            returnTemplates: apps.filter(app => matchesAddress(app.publicOrigin, app.checkoutReturnPath) ||
                matchesAddress(app.publicOrigin, app.checkoutPath)).length,
            connectionRecoveryPaths: connections.filter(connection => connection.executionOrigins?.some(item =>
                matchesAddress(item.origin, item.recoveryPath))).length,
            pendingCheckouts: outstanding.filter(checkout => [checkout.source, checkout.handoff].some(binding => binding &&
                (matchesAddress(binding.publicOrigin, binding.checkoutReturnPath) ||
                    matchesAddress(binding.publicOrigin, binding.checkoutPath))) ||
                matchesAddress(checkout.source.site?.origin, checkout.source.site?.prefix) ||
                matchesAddress(checkout.source.origin ?? checkout.source.publicOrigin, checkout.source.shopPath)).length,
            pendingPayments: attempts.filter(attempt => {
                const entry = attempt.checkoutEntry;
                for (const address of [entry?.recoveryUrl, entry?.checkoutUrl]) {
                    if (!address) continue;
                    const url = new URL(address);
                    if (matchesAddress(url.origin, url.pathname)) return true;
                }
                return matchesAddress(entry?.origin, entry?.prefix) ||
                    (!entry?.recoveryUrl && !entry?.checkoutUrl && !entry?.origin && owners.some(app => app.appKey === attempt.appKey));
            }).length,
        };
        const revisions = apps.map(({ appKey, revision }) => ({ appKey, revision }));
        const connectionRevisions = connections.map(({ appKey, connectionId, salesRevision }) => [appKey, connectionId, salesRevision]);
        const inventoryFingerprint = createHash("sha256").update(JSON.stringify({ address: { origin, path }, revisions, connectionRevisions, counts })).digest("hex");
        return { ...address, complete: true as const, counts, revisions, inventoryFingerprint,
            ownerCount: owners.length, ownersMissingIdentity: owners.filter(app => !app.applicationKey || !app.realmKey).length,
            blockers: Object.entries(counts).filter(([, count]) => count > 0).map(([kind]) => kind) };
    }

    async saveConfiguration(appKey: string, input: SaveCommerceAppDto, actor: string) {
        const { expectedRevision, ...configuration } = input;
        if (!/^[a-z][a-z0-9-]{0,49}$/.test(appKey) || !configuration.locales.includes(configuration.defaultLocale)) {
            throw new BadRequestException("Invalid Commerce App settings");
        }
        const current = await this.db!.read(manager => manager.findOne(CommerceAppRecord, { appKey }));
        for (const key of ["shopScope", "shopPath", "checkoutPath", "checkoutReturnPath"] as const) {
            if (configuration[key] === undefined) configuration[key] = current?.[key] ?? null;
        }
        if (configuration.legacyOneTimeEnabled === undefined) {
            configuration.legacyOneTimeEnabled = current?.legacyOneTimeEnabled ?? true;
        }
        if (!!configuration.shopPath !== !!configuration.shopScope ||
            (configuration.checkoutReturnPath && !configuration.checkoutPath)) {
            throw new BadRequestException("Configure a matching shop path and scope, and enable checkout before setting a return path");
        }
        if ((current?.revision ?? 0) !== expectedRevision) throw new ConflictException("Commerce App changed");
        const retainsUnrestrictedCurrencies = current?.currencies.length === 0 && input.currencies.length === 0 &&
            current.defaultCurrency === input.defaultCurrency;
        if (!retainsUnrestrictedCurrencies && !input.currencies.includes(input.defaultCurrency)) {
            throw new BadRequestException("Invalid Commerce App currencies");
        }
        if (current && (current.realmKey !== input.realmKey || (current.applicationKey && current.applicationKey !== input.applicationKey))) {
            throw new ConflictException("App identity binding is fixed");
        }
        const saved = { ...configuration, appKey, revision: expectedRevision + 1 };
        try {
            return await this.db!.storefrontWrite(async manager => {
                const { authorized, checkoutReturnBinding } = await this.checkAuthorization("internal-commerce-app-binding", { ...configuration, appKey });
                if (!authorized || (configuration.checkoutReturnPath && !/^[a-f0-9]{64}$/.test(checkoutReturnBinding ?? ""))) {
                    throw new BadRequestException("App, Realm, shop route, or service binding is not approved");
                }
                const record = { ...saved, checkoutReturnBinding: checkoutReturnBinding ?? null };
                if (current) {
                    const applied = await manager.update(CommerceAppRecord, { appKey, revision: expectedRevision }, record);
                    if (!applied.affected) throw new ConflictException("Commerce App changed");
                } else await manager.insert(CommerceAppRecord, record);
                await manager.insert(CommerceAppAudit, { id: randomUUID(), appKey, actor,
                    createdAt: new Date().toISOString(), configuration: record });
                return saved;
            });
        } catch (error) {
            if (isUniqueViolation(error)) throw new ConflictException("App is already configured");
            throw error;
        }
    }

    async draftAuthorized(appKey: string, serviceKey: string, businessPricing: boolean, manager?: EntityManager): Promise<boolean> {
        const app = manager ? await manager.findOne(CommerceAppRecord, { appKey }) : await this.application(appKey);
        if (!app?.salesEnabled || !app.serviceKeys.includes(serviceKey)) return false;
        return this.authorization("internal-commerce-draft-authorization", { serviceKey, businessPricing });
    }

    async sharedMetadataCandidates(locale?: string) {
        const baseUrl = this.apiUrl();
        const route = `${baseUrl}/manage/content/self/metadata/commerce/shared-candidates`;
        try {
            const load = (url: string) => fetch(url, {
                signal: AbortSignal.timeout(5000), redirect: "error", cache: "no-store",
                headers: { Authorization: `Bearer ${this.serviceSdk().getServiceToken()}` },
            });
            let response = await load(locale ? route + "?" + new URLSearchParams({ locale }) : route);
            if (locale && response.status === 400) response = await load(route);
            const { data } = await response.json();
            if (!response.ok || !Array.isArray(data)) throw new Error("Invalid candidate response");
            return data.filter(group => group.scope === "shared");
        } catch {
            throw new ServiceUnavailableException("Shared metadata candidates unavailable");
        }
    }

    private apiUrl() {
        return (this.config.get<string>("MOSAIC_API_URL") || "http://localhost:8084/api").replace(/\/$/, "");
    }

    private serviceSdk() {
        return this.sdk ??= new MosaicServerSdk({
            baseUrl: this.apiUrl(), serviceKey: "order-service",
            serviceIdentitySecret: this.config.get<string>("SERVICE_IDENTITY_SECRET"),
            serviceTokenSecret: this.config.get<string>("SERVICE_TOKEN_SECRET"),
        });
    }

    async assertPaddlePrimaryShop(app: CommerceAppRecord, orderNo: string) {
        const { publicOrigin, shopPath, shopScope } = app;
        if (!await this.authorization("internal-commerce-primary-shop", { publicOrigin, shopPath, shopScope, orderNo })) {
            throw new ConflictException("Paddle requires an approved primary shop");
        }
    }

    async authorizeCheckout(app: CommerceAppRecord, session: CommerceCheckout, connectionId?: string) {
        const { appKey, applicationKey, realmKey, publicOrigin, shopScope, shopPath, checkoutPath, checkoutReturnPath } = app;
        const { site, kind } = session.source;
        const data = await this.checkAuthorization("internal-commerce-checkout-authorization", {
            appKey, applicationKey, realmKey, publicOrigin, shopScope, shopPath, checkoutPath, checkoutReturnPath, site,
            checkoutReturnBinding: app.checkoutReturnBinding ?? undefined,
            sessionId: session.sessionId, orderNo: session.orderNo ?? undefined, connectionId,
            sourceOperation: kind === "product" ? "checkouts" : "pay",
            requireHostedPage: true,
        });
        if (!data.authorized || (site && (!Array.isArray(data.resourceKeys) || !data.resourceKeys.length ||
            (connectionId && !data.resourceKeys.includes(connectionId))))) throw new ForbiddenException("Checkout authorization changed");
        if (data.returnUrl) {
            const target = new URL(data.returnUrl);
            if (target.origin !== (site?.origin ?? publicOrigin) || target.username || target.password)
                throw new ForbiddenException("Checkout return origin changed");
        }
        return data;
    }

    async authorizeV2Checkout(
        app: CommerceAppRecord,
        options: {
            site?: { origin: string; prefix: string; clientId: string; version?: number } | null;
            sessionId?: string;
            orderNo?: string;
            connectionId?: string;
            sourceOperation: CheckoutSourceOperation;
            checkoutKind?: CheckoutKind;
            requireHostedPage: boolean;
        },
    ): Promise<CheckoutAuthorization> {
        const { appKey, applicationKey, realmKey, publicOrigin, shopScope, shopPath, checkoutPath, checkoutReturnPath } = app;
        const data = await this.checkAuthorization("internal-commerce-checkout-authorization", {
            appKey, applicationKey, realmKey, publicOrigin, shopScope, shopPath, checkoutPath, checkoutReturnPath,
            site: options.site ?? undefined,
            checkoutReturnBinding: app.checkoutReturnBinding ?? undefined,
            sessionId: options.sessionId,
            orderNo: options.orderNo,
            connectionId: options.connectionId,
            sourceOperation: options.sourceOperation,
            checkoutKind: options.checkoutKind,
            requireHostedPage: options.requireHostedPage,
        });
        if (!data.authorized || (options.site && (!Array.isArray(data.resourceKeys) || !data.resourceKeys.length ||
            (options.connectionId && !data.resourceKeys.includes(options.connectionId))))) {
            throw new ForbiddenException("Checkout authorization changed");
        }
        if (data.returnUrl) {
            const target = new URL(data.returnUrl);
            if (target.origin !== (options.site?.origin ?? publicOrigin) || target.username || target.password) {
                throw new ForbiddenException("Checkout return origin changed");
            }
        }
        return data;
    }

    private async authorization(endpoint: string, body: object) {
        return (await this.checkAuthorization(endpoint, body)).authorized;
    }

    private async checkAuthorization(endpoint: string, body: object): Promise<CheckoutAuthorization> {
        try {
            const response = await fetch(`${this.apiUrl()}/auth/${endpoint}`, {
                method: "POST", redirect: "error", signal: AbortSignal.timeout(5_000),
                headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.serviceSdk().getServiceToken()}` },
                body: JSON.stringify(body),
            });
            const result = await response.json();
            if (!response.ok || typeof result.data?.authorized !== "boolean") throw new Error("Invalid authorization response");
            return result.data;
        } catch {
            throw new ServiceUnavailableException("Commerce authorization unavailable");
        }
    }

    async requireDeliveryService(appKey: string, serviceKey: string, manager?: EntityManager): Promise<void> {
        const app = manager ? await manager.findOne(CommerceAppRecord, { appKey }) : await this.application(appKey);
        if (!app?.serviceKeys.includes(serviceKey)) {
            throw new ForbiddenException("Application access denied");
        }
    }
}
