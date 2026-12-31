import { commerceReservationKey } from "@mosaic-base/common/dist/utils/commerce-reservation";
import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { Connection, createConnection } from "typeorm";
import { deriveServiceSecret, verifyGatewayContext } from "@mosaic-base/server-sdk";
import { AuthApplicationEntity } from "../../client-auth/entities/auth-application.entity";
import { AuthConnectionEntity } from "../../client-auth/entities/auth-connection.entity";
import { AuthRealmEntity } from "../../client-auth/entities/auth-realm.entity";
import { AuthRealmConnectionEntity } from "../../client-auth/entities/auth-realm-connection.entity";
import { AuthIdentityDomainEntity } from "../../client-auth/entities/auth-identity-domain.entity";
import { AuthExternalIdentityEntity } from "../../client-auth/entities/auth-external-identity.entity";
import { AuthProviderIntegrationEntity } from "../../client-auth/onboarding/auth-provider-integration.entity";
import { ClientUserEntity } from "../../../business/client-user/entities/client-user.entity";
import { GatewayService } from "../../gateway/gateway.service";
import { PortalDomainRequest, PortalDomainRevision } from "../../service-ops/portal-domain.entity";
import { PortalDomainService } from "../../service-ops/portal-domain.service";
import { siteApi } from "../../service-ops/portal-site-identity";
import { ServiceRegistryEntity } from "../../service-ops/service-registry.entity";
import { ServiceRegistryService } from "../../service-ops/service-registry.service";
import { SiteLoginService } from "../../site-login/site-login.service";
import { AuthIntrospectController } from "../auth-introspect.controller";

describe("Commerce checkout authorization", () => {
    const portal = "https://main.example.test";
    const origin = "https://store.example.test";
    const orderNo = randomUUID();
    const caller = { service: { key: "order-service" } } as any;
    const identity = { applicationKey: "client-app", realmKey: "buyers" };
    const checkout = { ...identity, appKey: "demo", checkoutPath: "/pay", publicOrigin: portal, sessionId: randomUUID() };
    const shop = { shopPath: "/shop", shopScope: "shop" };
    const grant = { zoneKey: "shop-zone", appKey: "demo", scope: "commerce", prefix: "/store",
        allow: ["POST /v1/apps/:appKey/checkouts", "POST /v1/apps/:appKey/orders/:id/pay"] };
    const products = "/api/commerce/v1/apps/demo/products";
    const env = { ...process.env };
    let db: Connection, controller: AuthIntrospectController, domains: PortalDomainService, registry: ServiceRegistryService;

    beforeAll(async () => {
        process.env.MOSAIC_PORTAL_PUBLIC_URL = portal;
        process.env.GATEWAY_CONTEXT_SECRET = "fixture-checkout";
        db = await createConnection({
            name: randomUUID(), type: "better-sqlite3", database: ":memory:", synchronize: true,
            entities: [AuthApplicationEntity, AuthConnectionEntity, AuthRealmEntity, AuthRealmConnectionEntity,
                AuthIdentityDomainEntity, AuthExternalIdentityEntity, AuthProviderIntegrationEntity, ClientUserEntity,
                PortalDomainRequest, PortalDomainRevision, ServiceRegistryEntity],
        });
        await db.getRepository(AuthApplicationEntity).insert({ applicationKey: identity.applicationKey, name: "Buyer",
            sessionIssuerRef: "client-session", completionPolicyRef: "client-jit" });
        await db.getRepository(AuthIdentityDomainEntity).insert({ domainKey: "users", name: "Users" });
        await db.getRepository(AuthRealmEntity).insert({ ...identity, identityDomainId: "1", name: "Buyer" });
        const records = db.getRepository(ServiceRegistryEntity);
        const order = { key: "order-service", name: "Commerce", baseUrl: "http://order.test", enabled: true };
        await records.insert({ ...order, scope: "commerce", grants: ["auth:introspect"],
            gatewayTargets: { publicApi: { serviceKey: order.key, basePath: "/public" } } });
        for (const [key, pathPattern, basePath] of [["shop-zone", "/shop/*", "/storefront"], ["pay-zone", "/pay/*", "/checkout"]]) {
            await records.insert({ ...order, key, pathPattern, entryType: "zone",
                gatewayTargets: { page: { serviceKey: order.key, basePath } } });
        }
        registry = new ServiceRegistryService(records, {} as never);
        domains = new PortalDomainService(db.getRepository(PortalDomainRevision), registry);
        controller = new AuthIntrospectController(null!, null!, null!, null!, registry, db, domains);
        await domains.publish({ expectedVersion: 0, configuration: { origin, defaultApp: null, publicReads: [products],
            mounts: [{ kind: "page", zoneKey: grant.zoneKey, path: grant.prefix }] } }, "admin");
    });

    afterAll(async () => {
        for (const key of ["MOSAIC_PORTAL_PUBLIC_URL", "GATEWAY_CONTEXT_SECRET"]) {
            if (env[key] === undefined) delete process.env[key];
            else process.env[key] = env[key];
        }
        if (db?.isConnected) await db.close();
    });

    it("keeps the legacy canonical shape and rejects ambiguous resource lists", () => {
        const prior = { zoneKey: grant.zoneKey, appKey: grant.appKey, scope: grant.scope, prefix: grant.prefix,
            resourceKey: "one", allow: grant.allow };
        expect(JSON.stringify(siteApi(prior))).toEqual(JSON.stringify(prior));
        expect(siteApi({ ...prior, resourceKeys: ["two"] })).toBeUndefined();
        for (const resourceKeys of [["*"], [], ["one", "one"], ["one", 1]]) {
            expect(siteApi({ ...grant, resourceKeys })).toBeUndefined();
        }
    });

    it("approves a standalone checkout and validates the exact main-domain return template", async () => {
        const binding = { ...checkout, checkoutReturnPath: "/billing/orders/{orderNo}", serviceKeys: [] };
        const approval = (await controller.commerceAppBinding(binding, caller)).data;
        expect(approval.authorized).toBe(true);
        expect(approval.checkoutReturnBinding).toMatch(/^[a-f0-9]{64}$/);
        const approved = { ...binding, orderNo, checkoutReturnBinding: approval.checkoutReturnBinding };
        expect((await controller.commerceCheckoutAuthorization(approved, caller)).data)
            .toEqual({ authorized: true, returnUrl: portal + "/billing/orders/" + orderNo });
        expect((await controller.commerceCheckoutAuthorization({ ...binding, orderNo }, caller)).data)
            .toEqual({ authorized: true });
        const records = db.getRepository(ServiceRegistryEntity);
        await records.insert({ key: "billing", name: "Billing", baseUrl: "http://billing.test",
            entryType: "zone", pathPattern: "/billing/*" });
        try {
            expect((await controller.commerceCheckoutAuthorization(approved, caller)).data)
                .toEqual({ authorized: true });
            const reissued = (await controller.commerceAppBinding(binding, caller)).data;
            expect(reissued.checkoutReturnBinding).not.toEqual(approved.checkoutReturnBinding);
            const zoned = { ...approved, checkoutReturnBinding: reissued.checkoutReturnBinding };
            expect((await controller.commerceCheckoutAuthorization(zoned, caller)).data.returnUrl)
                .toBe(portal + "/billing/orders/" + orderNo);
            await records.update({ key: "billing" }, { baseUrl: "http://replacement.test" });
            expect((await controller.commerceCheckoutAuthorization(zoned, caller)).data)
                .toEqual({ authorized: true });
        } finally {
            await records.delete({ key: "billing" });
        }
        expect((await controller.commerceCheckoutAuthorization({ ...checkout, ...shop, orderNo }, caller)).data)
            .toEqual({ authorized: true, shopMounted: true, returnUrl: portal + "/shop/orders/" + orderNo + "?app=demo" });
        for (const invalid of [{ checkoutPath: "/shop" }, { publicOrigin: origin }, { checkoutReturnPath: "//outside/{orderNo}" },
            { checkoutReturnPath: "/pay/{orderNo}" }, { checkoutReturnPath: "/auth/{orderNo}" }, { realmKey: "other" }]) {
            expect((await controller.commerceCheckoutAuthorization({ ...binding, ...invalid }, caller)).data.authorized).toBe(false);
        }
        await expect(controller.commerceCheckoutAuthorization(checkout, { service: { key: "other" } } as any))
            .rejects.toThrow("Commerce service required");
    });

    it("keeps a standalone checkout on its approved return URL when its signing scope differs from its path", async () => {
        const rows = db.getRepository(ServiceRegistryEntity);
        const key = "checkout-stable-scope";
        await rows.update({ key: "pay-zone" }, { scope: key });
        try {
            const gateway = new GatewayService(registry);
            const route = await gateway.resolve("/pay/" + checkout.sessionId);
            expect(route).toMatchObject({ scope: key, localPath: "/checkout/" + checkout.sessionId });
            expect((await controller.commerceAppBinding({ ...checkout, serviceKeys: [] }, caller)).data.authorized).toBe(true);
            expect((await controller.commerceCheckoutAuthorization(checkout, caller)).data.authorized).toBe(true);
        } finally {
            await rows.update({ key: "pay-zone" }, { scope: null });
        }
    });

    it("binds a mapped-only store by signing scope and keeps a second primary shop independent", async () => {
        const rows = db.getRepository(ServiceRegistryEntity);
        const key = "enterprise-shop";
        await rows.insert({
            key, name: "Enterprise", baseUrl: "http://order.test", entryType: "zone", enabled: true,
            scope: "enterprise-store", portalVisibility: "mapped-only", pathPattern: "/_apps/order-service/enterprise/*",
            gatewayTargets: { page: { serviceKey: "order-service", basePath: "/storefront" } },
        });
        try {
            const enterprise = { ...identity, appKey: "enterprise", shopPath: "/enterprise", shopScope: "enterprise-store", publicOrigin: portal };
            expect((await controller.commerceAppBinding({ ...enterprise, serviceKeys: [] }, caller)).data.authorized).toBe(true);
            expect((await controller.commerceAppBinding({ ...enterprise, shopScope: "wrong-store", serviceKeys: [] }, caller)).data.authorized).toBe(false);
            expect((await controller.commerceCheckoutAuthorization({ ...enterprise, requireHostedPage: false, orderNo }, caller)).data)
                .toEqual({ authorized: true });
            await rows.insert({ key: "replacement-enterprise", name: "Replacement", baseUrl: "http://replacement.test",
                entryType: "zone", enabled: true, trustLevel: "first-party", pathPattern: "/enterprise/*" });
            const stale = { ...checkout, ...enterprise, checkoutReturnPath: "/enterprise/orders/{orderNo}", serviceKeys: [] };
            expect((await controller.commerceAppBinding(stale, caller)).data).toEqual({ authorized: false });
            expect((await controller.commerceAppBinding({ ...stale, checkoutReturnPath: "/receipts/{orderNo}" }, caller)).data.authorized)
                .toBe(true);
            await rows.update({ key: "replacement-enterprise" }, {
                pathPattern: "/enterprise-store/*", baseUrl: "http://order.test",
                gatewayTargets: { page: { serviceKey: "order-service", basePath: "/storefront" } },
            });
            expect((await controller.commerceCheckoutAuthorization({
                ...checkout, ...enterprise, shopPath: "/enterprise-store", orderNo,
            }, caller)).data).toEqual({ authorized: true });
            expect((await controller.commerceCheckoutAuthorization({ ...checkout, ...shop, orderNo }, caller)).data)
                .toEqual({ authorized: true, shopMounted: true, returnUrl: portal + "/shop/orders/" + orderNo + "?app=demo" });
            expect((await controller.commercePrimaryShop({ ...shop, publicOrigin: portal, orderNo }, caller)).data)
                .toEqual({ authorized: true });
            expect((await controller.commercePrimaryShop({
                publicOrigin: portal, shopPath: "/enterprise-store", shopScope: "enterprise-store", orderNo,
            }, caller)).data).toEqual({ authorized: false });
        } finally {
            await rows.delete({ key: "replacement-enterprise" });
            await rows.delete({ key });
        }
    });

    it("rejects a checkout session URL shadowed by a more specific page", async () => {
        const records = db.getRepository(ServiceRegistryEntity);
        const sessionId = "a0000000-0000-4000-a000-000000000000";
        await records.insert({ key: "shadow", name: "Shadow", baseUrl: "http://other.test",
            entryType: "zone", pathPattern: "/pay/" + sessionId });
        try {
            expect((await controller.commerceCheckoutAuthorization({ ...checkout, sessionId }, caller)).data.authorized).toBe(false);
            expect((await controller.commerceCheckoutAuthorization(checkout, caller)).data.authorized).toBe(true);
        } finally {
            await records.delete({ key: "shadow" });
        }
    });

    it("uses the approved custom subsite without a Shop and drops the return URL if an alias takes over", async () => {
        const origin = "https://consumer.example.test";
        const prefix = "/client";
        const zoneKey = "client-app-zone";
        const mount = { kind: "page", zoneKey, path: prefix, targetPrefix: "/consumer/v1" };
        const configuration = { origin, defaultApp: null, mounts: [mount] };
        await db.getRepository(ServiceRegistryEntity).insert({ key: zoneKey, name: "Client", baseUrl: "http://consumer.test",
            entryType: "zone", pathPattern: "/consumer/*" });
        await domains.publish({ expectedVersion: 0, configuration }, "admin");
        const api = { ...grant, zoneKey, prefix, resourceKeys: ["one"], allow: ["POST /v1/apps/:appKey/checkouts"] };
        await domains.setIdentity({ origin, expectedVersion: 1, identity: { ...identity, api } }, "admin");
        const site = { origin, prefix, clientId: (await domains.siteIdentity(origin))!.clientId };
        const source = { ...checkout, orderNo, site, sourceOperation: "checkouts" as const };
        const approved = { authorized: true, resourceKeys: ["one"] };
        expect((await controller.commerceCheckoutAuthorization(source, caller)).data).toEqual(approved);
        expect((await controller.commerceCheckoutAuthorization({ ...source, sourceOperation: "pay" }, caller)).data)
            .toEqual({ authorized: false });
        const withReturn = { ...source, checkoutReturnPath: "/billing/orders/{orderNo}" };
        expect((await controller.commerceCheckoutAuthorization(withReturn, caller)).data)
            .toEqual({ ...approved, returnUrl: origin + prefix + "/billing/orders/" + orderNo });
        await domains.publish({ expectedVersion: 2, configuration: { ...configuration, aliases: [
            { path: prefix + "/billing", origin, destination: prefix + "/other" },
        ] } }, "admin");
        expect((await controller.commerceCheckoutAuthorization(withReturn, caller)).data).toEqual(approved);
        await db.getRepository(ServiceRegistryEntity).update({ key: zoneKey }, { baseUrl: "http://new-consumer.test" });
        expect((await controller.commerceCheckoutAuthorization(withReturn, caller)).data).toEqual({ authorized: false });
    });

    it("signs public reads without a buyer receipt and rechecks the mapped site before each launch", async () => {
        await domains.setIdentity({ origin, expectedVersion: 1, identity: { ...identity,
            api: { ...grant, resourceKeys: ["two", "one"] } } }, "admin");
        const site = { origin, prefix: grant.prefix, clientId: (await domains.siteIdentity(origin))!.clientId };
        const source = { ...checkout, ...shop, site, connectionId: "two", orderNo };
        const allowed = (await controller.commerceCheckoutAuthorization(source, caller)).data;
        expect(allowed).toEqual({ authorized: true, resourceKeys: ["one", "two"],
            shopMounted: true, returnUrl: origin + "/store/orders/" + orderNo + "?app=demo" });
        expect((await controller.commerceCheckoutAuthorization({ ...source, sourceOperation: "checkouts" }, caller)).data.authorized).toBe(true);
        for (const invalid of [{ connectionId: "three" }, { appKey: "other" }, { site: { ...site, prefix: "/" } }]) {
            expect((await controller.commerceCheckoutAuthorization({ ...source, ...invalid }, caller)).data.authorized).toBe(false);
        }
        const gateway = new GatewayService(registry, undefined, domains);
        const sites = new SiteLoginService(domains, null!, { siteLoginEnabled: () => true } as any);
        const req = { originalUrl: products + "?locale=en", path: products, method: "GET" } as any;
        const route = await sites.authorizeApi(req, null!, origin, gateway);
        if (!route || route === true) throw new Error("Expected public catalog route");
        const signed = verifyGatewayContext(route, deriveServiceSecret("fixture-checkout", "order-service"), { plane: "publicApi", audience: "order-service" });
        expect(signed?.site).toMatchObject({ ...site, resourceKeys: ["one", "two"] });
        expect(signed?.site?.ref).toBeUndefined();
        await domains.setIdentity({ origin, expectedVersion: 2, identity: { ...identity, api: { ...grant, resourceKey: "two" } } }, "admin");
        expect((await controller.commerceCheckoutAuthorization(source, caller)).data.authorized).toBe(false);
        const reissued = { ...source, site: { ...site, clientId: (await domains.siteIdentity(origin))!.clientId } };
        expect((await controller.commerceCheckoutAuthorization(reissued, caller)).data.resourceKeys).toEqual(["two"]);
        await domains.setIdentity({ origin, expectedVersion: 3, identity: null }, "admin");
        expect((await controller.commerceCheckoutAuthorization(reissued, caller)).data.authorized).toBe(false);
        expect(await sites.authorizeApi(req, null!, origin, gateway)).toBeUndefined();
        expect((await gateway.resolvePortal(origin, products, "GET")).kind).toBe("proxy");
    });

    it("approves page-less primary-origin apps and enforces v2 kinds, versions, delegation, and revoke/reregister boundaries", async () => {
        // 2.1: Page-less primary-origin trading app (no shopPath, no checkoutPath)
        const pageless = { ...identity, publicOrigin: portal, serviceKeys: [] };
        expect((await controller.commerceAppBinding(pageless, caller)).data).toEqual({ authorized: true });
        expect((await controller.commerceAppBinding({ ...pageless, realmKey: "missing-realm" }, caller)).data).toEqual({ authorized: false });
        await expect(controller.commerceAppBinding({ ...pageless, checkoutReturnPath: "/billing/{orderNo}" }, caller))
            .rejects.toThrow("Invalid Commerce binding");
        expect((await controller.commerceCheckoutAuthorization({
            ...identity, appKey: "demo", publicOrigin: portal, requireHostedPage: false, sourceOperation: "v2_create",
        }, caller)).data).toEqual({ authorized: true });
        // Requiring hosted page without checkoutPath must still fail.
        expect((await controller.commerceCheckoutAuthorization({
            ...identity, appKey: "demo", publicOrigin: portal, requireHostedPage: true, sourceOperation: "v2_handoff",
        }, caller)).data).toEqual({ authorized: false });

        // 2.2: Mapped site with v2 handoff-only permission + explicit product kind + explicit delegation (no GET read, no orders read)
        const v2Origin = "https://handoff-only.example.test";
        const v2Zone = "handoff-app-zone";
        const v2Prefix = "/app";
        await db.getRepository(ServiceRegistryEntity).insert({
            key: v2Zone, name: "Handoff App", baseUrl: "http://handoff.test", entryType: "zone", pathPattern: "/handoff/*",
        });
        await domains.publish({
            expectedVersion: 0,
            configuration: { origin: v2Origin, defaultApp: null, mounts: [{ kind: "page", zoneKey: v2Zone, path: v2Prefix }] },
        }, "admin");
        const v2Api = {
            zoneKey: v2Zone,
            appKey: "demo",
            scope: "commerce",
            prefix: v2Prefix,
            resourceKeys: ["conn-a", "conn-b"],
            allow: [
                "POST /v2/apps/:appKey/checkouts",
                "POST /v2/apps/:appKey/checkouts/:checkoutId/handoff",
            ],
            checkoutKinds: ["product" as const],
            checkoutDelegation: { operations: ["quote" as const, "confirm" as const, "pay" as const, "refresh" as const], resourceKeys: ["conn-a"] },
        };
        // Delegating a resource outside the site grant must be rejected by siteApi validation.
        expect(siteApi({ ...v2Api, checkoutDelegation: { operations: ["pay"], resourceKeys: ["outside"] } })).toBeUndefined();
        await domains.setIdentity({ origin: v2Origin, expectedVersion: 1, identity: { ...identity, api: v2Api } }, "admin");
        const regV1 = (await domains.siteIdentity(v2Origin))!;
        const siteV1 = { origin: v2Origin, prefix: v2Prefix, clientId: regV1.clientId, version: regV1.version };
        const v2Base = { ...checkout, site: siteV1, requireHostedPage: false };

        // Product create allowed; draft & order starts rejected; GET read & pay rejected.
        expect((await controller.commerceCheckoutAuthorization({ ...v2Base, sourceOperation: "v2_create", checkoutKind: "product" }, caller)).data)
            .toEqual({ authorized: true, resourceKeys: ["conn-a", "conn-b"], delegatedOperations: ["confirm", "pay", "quote", "refresh"], delegatedConnections: ["conn-a"] });
        expect((await controller.commerceCheckoutAuthorization({ ...v2Base, sourceOperation: "v2_create", checkoutKind: "draft" }, caller)).data.authorized).toBe(false);
        expect((await controller.commerceCheckoutAuthorization({ ...v2Base, sourceOperation: "v2_create", checkoutKind: "order" }, caller)).data.authorized).toBe(false);
        expect((await controller.commerceCheckoutAuthorization({ ...v2Base, sourceOperation: "v2_read" }, caller)).data.authorized).toBe(false);
        expect((await controller.commerceCheckoutAuthorization({ ...v2Base, sourceOperation: "v2_pay" }, caller)).data.authorized).toBe(false);
        // Handoff allowed for delegated conn-a, rejected for non-delegated conn-b.
        expect((await controller.commerceCheckoutAuthorization({ ...v2Base, requireHostedPage: true, sourceOperation: "v2_handoff", checkoutKind: "product", connectionId: "conn-a" }, caller)).data.authorized).toBe(true);
        expect((await controller.commerceCheckoutAuthorization({ ...v2Base, requireHostedPage: true, sourceOperation: "v2_handoff", checkoutKind: "product", connectionId: "conn-b" }, caller)).data.authorized).toBe(false);
        // Cross-app & wrong version rejected.
        expect((await controller.commerceCheckoutAuthorization({ ...v2Base, appKey: "other", sourceOperation: "v2_create", checkoutKind: "product" }, caller)).data.authorized).toBe(false);
        expect((await controller.commerceCheckoutAuthorization({ ...v2Base, site: { ...siteV1, version: regV1.version + 1 }, sourceOperation: "v2_create", checkoutKind: "product" }, caller)).data.authorized).toBe(false);

        // Real Gateway + SiteLoginService check: exact method/path enforced; GET checkout and GET orders denied; POST checkouts signed with checkoutKinds & delegation.
        const gateway = new GatewayService(registry, undefined, domains);
        const state = new Map<string, unknown>();
        const sessions = {
            siteLoginEnabled: () => true,
            centerSession: async () => ({ realm: identity.realmKey, user: { userId: "buyer-1" } }),
        } as any;
        const store = {
            getTransaction: async (key: string) => state.get(key) ?? null,
            putTransaction: async (key: string, value: unknown) => { state.set(key, value); return true; },
        } as any;
        const sites = new SiteLoginService(domains, store, sessions);
        const handle = "a".repeat(43);
        state.set("site:session:" + handle, { clientId: regV1.clientId, center: "c1", userId: "buyer-1", expires: Date.now() + 60_000 });
        const mkReq = (method: string, path: string) => ({
            method, path, originalUrl: path,
            headers: { cookie: `__Host-mosaic-site=${handle}` },
            get: (header: string) => header.toLowerCase() === "origin" ? v2Origin : header.toLowerCase() === "sec-fetch-site" ? "same-origin" : undefined,
        } as any);
        const mkRes = () => ({ status: jest.fn().mockReturnThis(), type: jest.fn().mockReturnThis(), send: jest.fn(), json: jest.fn(), cookie: jest.fn() } as any);
        const createRoute = await sites.authorizeApi(mkReq("POST", "/api/commerce/v2/apps/demo/checkouts"), mkRes(), v2Origin, gateway);
        if (!createRoute || createRoute === true) throw new Error("Expected signed v2 create route");
        const signed = verifyGatewayContext(createRoute, deriveServiceSecret("fixture-checkout", "order-service"), { plane: "publicApi", audience: "order-service" });
        expect(signed?.site?.checkoutKinds).toEqual(["product"]);
        expect(signed?.site?.checkoutDelegation).toEqual({ operations: ["confirm", "pay", "quote", "refresh"], resourceKeys: ["conn-a"] });
        // Unauthorized paths (GET single checkout, GET orders history, wrong app) return undefined from authorizeApi.
        expect(await sites.authorizeApi(mkReq("GET", "/api/commerce/v2/apps/demo/checkouts/" + randomUUID()), mkRes(), v2Origin, gateway)).toBeUndefined();
        expect(await sites.authorizeApi(mkReq("GET", "/api/commerce/v1/apps/demo/orders"), mkRes(), v2Origin, gateway)).toBeUndefined();
        expect(await sites.authorizeApi(mkReq("POST", "/api/commerce/v2/apps/other/checkouts"), mkRes(), v2Origin, gateway)).toBeUndefined();

        // Revoke and re-register site: old clientId/version stays permanently invalid!
        await domains.setIdentity({ origin: v2Origin, expectedVersion: 2, identity: null }, "admin");
        await domains.setIdentity({ origin: v2Origin, expectedVersion: 3, identity: { ...identity, api: v2Api } }, "admin");
        expect((await controller.commerceCheckoutAuthorization({ ...v2Base, sourceOperation: "v2_create", checkoutKind: "product" }, caller)).data.authorized).toBe(false);
        const regV2 = (await domains.siteIdentity(v2Origin))!;
        expect(regV2.clientId).not.toBe(regV1.clientId);
        expect((await controller.commerceCheckoutAuthorization({
            ...v2Base, site: { origin: v2Origin, prefix: v2Prefix, clientId: regV2.clientId, version: regV2.version },
            sourceOperation: "v2_create", checkoutKind: "product",
        }, caller)).data.authorized).toBe(true);
    });

    it("allows commerceAppBinding on unshadowed disabled reservations while keeping live checkout blocked", async () => {
        const records = db.getRepository(ServiceRegistryEntity);
        const reservedKey = commerceReservationKey("demo", false);
        const payKey = commerceReservationKey("demo", true);
        await records.insert([
            {
                key: reservedKey, name: "Reserved Shop", baseUrl: "http://order.test", enabled: false,
                entryType: "zone", pathPattern: "/reserve-shop/*", trustLevel: "first-party",
                gatewayTargets: { page: { serviceKey: "order-service", basePath: "/storefront" } },
            },
            {
                key: payKey, name: "Reserved Pay", baseUrl: "http://order.test", enabled: false,
                entryType: "zone", pathPattern: "/reserve-pay/*", trustLevel: "first-party",
                gatewayTargets: { page: { serviceKey: "order-service", basePath: "/checkout" } },
            },
        ]);
        try {
            const binding = {
                ...identity, appKey: "demo", publicOrigin: portal, serviceKeys: [],
                shopPath: "/reserve-shop", shopScope: "reserve-shop", checkoutPath: "/reserve-pay",
            };
            expect((await controller.commerceAppBinding({ ...binding, appKey: "other" }, caller)).data)
                .toEqual({ authorized: false });
            expect((await controller.commerceAppBinding(binding, caller)).data).toEqual({ authorized: true });
            const reservation = (await records.findOne({ key: reservedKey }))!;
            expect(reservation.commerceBindingStarted).toBe(true);
            await expect(registry.remove(reservedKey, "admin", {
                expectedRevision: reservation.configurationRevision, expectedServiceId: reservation.id,
            })).rejects.toThrow("COMMERCE_BINDING_STARTED");
            expect((await controller.commerceCheckoutAuthorization({
                ...binding, appKey: "demo", sessionId: randomUUID(), requireHostedPage: true,
            }, caller)).data.authorized).toBe(false);

            // Manually disabled non-reservation zone must still be rejected.
            await records.update({ key: "shop-zone" }, { enabled: false });
            expect((await controller.commerceAppBinding({
                ...identity, publicOrigin: portal, serviceKeys: [], shopPath: "/shop", shopScope: "shop",
            }, caller)).data.authorized).toBe(false);
            await records.update({ key: "shop-zone" }, { enabled: true });

            // Shadowed reserved zone must be rejected.
            await records.insert({
                key: "reserve-shadow", name: "Shadow", baseUrl: "http://other.test", enabled: true,
                entryType: "zone", pathPattern: "/reserve-pay/" + "00000000-0000-4000-8000-000000000000",
            });
            try {
                expect((await controller.commerceAppBinding(binding, caller)).data.authorized).toBe(false);
                await records.update({ key: "reserve-shadow" }, { pathPattern: "/reserve-shop/orders/00000000-0000-4000-8000-000000000000" });
                expect((await controller.commerceAppBinding(binding, caller)).data.authorized).toBe(false);
            } finally {
                await records.delete({ key: "reserve-shadow" });
            }
        } finally {
            await records.delete({ key: reservedKey });
            await records.delete({ key: payKey });
        }
    });
});
