import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { MosaicServerSdk } from "@mosaic-base/server-sdk";
import type { EntityManager } from "typeorm";
import type { Buyer } from "@mosaic-base/commerce-contract";
import { randomUUID } from "node:crypto";
import { CommerceDatabase, isUniqueViolation } from "./commerce.database";
import { CommerceAppAudit, CommerceAppRecord } from "./commerce.entity";
import type { SaveCommerceAppDto } from "./commerce.dto";
import type { Request } from "express";

export interface CommerceApplication {
    appKey: string;
    realmKey: string;
    publicOrigin: string;
    adminIds: string[];
    serviceKeys: string[];
}

export interface CommerceRequest extends Request {
    user?: { id?: string | number; perms?: string[] };
    clientUser?: Buyer;
    serviceIdentity?: { key: string; grants?: string[] };
}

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
                    ...(fallbackShop === app.appKey && { shopScope: "shop", shopPath: "/shop" }),
                });
            }
        });
    }

    async application(appKey: string): Promise<CommerceAppRecord> {
        const app = await this.db?.read(manager => manager.findOne(CommerceAppRecord, { appKey }));
        if (!app) throw new NotFoundException("Application not enabled for Commerce");
        return app;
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
        if (req.method !== "GET" && req.get("origin") !== app.publicOrigin) {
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

    configurations() {
        return this.db!.read(manager => manager.find(CommerceAppRecord, { order: { appKey: "ASC" } }));
    }

    async saveConfiguration(appKey: string, input: SaveCommerceAppDto, actor: string) {
        const { expectedRevision, ...configuration } = input;
        if (!/^[a-z][a-z0-9-]{0,49}$/.test(appKey) || !configuration.locales.includes(configuration.defaultLocale)) {
            throw new BadRequestException("Invalid Commerce App settings");
        }
        const current = await this.db!.read(manager => manager.findOne(CommerceAppRecord, { appKey }));
        if ((current?.revision ?? 0) !== expectedRevision) throw new ConflictException("Commerce App changed");
        const retainsUnrestrictedCurrencies = current?.currencies.length === 0 && input.currencies.length === 0 &&
            current.defaultCurrency === input.defaultCurrency;
        if (!retainsUnrestrictedCurrencies && !input.currencies.includes(input.defaultCurrency)) {
            throw new BadRequestException("Invalid Commerce App currencies");
        }
        if (current && (current.realmKey !== input.realmKey || (current.applicationKey && current.applicationKey !== input.applicationKey))) {
            throw new ConflictException("App identity binding is fixed");
        }
        if (!await this.authorization("internal-commerce-app-binding", configuration)) {
            throw new BadRequestException("App, Realm, shop route, or service binding is not approved");
        }
        const saved = { ...configuration, appKey, revision: expectedRevision + 1 };
        try {
            return await this.db!.transaction(async manager => {
                if (current) {
                    const applied = await manager.update(CommerceAppRecord, { appKey, revision: expectedRevision }, saved);
                    if (!applied.affected) throw new ConflictException("Commerce App changed");
                } else await manager.insert(CommerceAppRecord, saved);
                await manager.insert(CommerceAppAudit, { id: randomUUID(), appKey, actor,
                    createdAt: new Date().toISOString(), configuration: saved });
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

    private async authorization(endpoint: string, body: object) {
        try {
            const response = await fetch(`${this.apiUrl()}/auth/${endpoint}`, {
                method: "POST", redirect: "error", signal: AbortSignal.timeout(5_000),
                headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.serviceSdk().getServiceToken()}` },
                body: JSON.stringify(body),
            });
            const result = await response.json();
            if (!response.ok || typeof result.data?.authorized !== "boolean") throw new Error("Invalid authorization response");
            return result.data.authorized;
        } catch {
            throw new ServiceUnavailableException("Commerce draft authorization unavailable");
        }
    }

    async requireDeliveryService(appKey: string, serviceKey: string, manager?: EntityManager): Promise<void> {
        const app = manager ? await manager.findOne(CommerceAppRecord, { appKey }) : await this.application(appKey);
        if (!app?.serviceKeys.includes(serviceKey)) {
            throw new ForbiddenException("Application access denied");
        }
    }
}
