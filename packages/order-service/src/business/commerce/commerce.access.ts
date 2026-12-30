import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { MosaicServerSdk } from "@mosaic-base/server-sdk";
import type { EntityManager } from "typeorm";
import type { SiteRequestContext } from "@mosaic-base/server-sdk";
import type { Buyer, CheckoutKind, CheckoutOperation } from "@mosaic-base/commerce-contract";
import { randomUUID } from "node:crypto";
import { CommerceDatabase, isUniqueViolation } from "./commerce.database";
import { CommerceAppAudit, CommerceAppRecord, CommerceCheckout } from "./commerce.entity";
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
    user?: { id?: string | number; perms?: string[] };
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
        await this.db.transaction(async manager => {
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
        const { authorized, checkoutReturnBinding } = await this.checkAuthorization("internal-commerce-app-binding", { ...configuration, appKey });
        if (!authorized || (configuration.checkoutReturnPath && !/^[a-f0-9]{64}$/.test(checkoutReturnBinding ?? ""))) {
            throw new BadRequestException("App, Realm, shop route, or service binding is not approved");
        }
        const saved = { ...configuration, appKey, revision: expectedRevision + 1 };
        const record = { ...saved, checkoutReturnBinding: checkoutReturnBinding ?? null };
        try {
            return await this.db!.transaction(async manager => {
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
