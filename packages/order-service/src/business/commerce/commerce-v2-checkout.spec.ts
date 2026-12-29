import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ValidationPipe } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { createConnection, type Connection } from "typeorm";
import { isRestrictedCheckout, type PaymentProvider, type PaymentRequest } from "@mosaic-base/commerce-contract";
import type { SiteRequestContext } from "@mosaic-base/server-sdk";
import { commerceMigrations } from "../../database.config";
import { GatewayExceptionFilter } from "../../shared/filters/gateway-exception.filter";
import { DatabaseOrderEventSink } from "../order/services/database-order-event.sink";
import { OrderEventService } from "../order/services/order-event.service";
import { PaymentProviderRegistry } from "../order/services/payment-provider-registry.service";
import { CommerceAccess, type CommerceRequest } from "./commerce.access";
import { CommerceCatalogService } from "./commerce-catalog.service";
import { CommerceChannelsService } from "./commerce-channels.service";
import { CommerceCheckoutService } from "./commerce-checkout.service";
import { orderRequestDigest } from "./commerce-checkout-claim";
import { CommerceDatabase } from "./commerce.database";
import {
    CommerceAppRecord,
    CommerceCheckout,
    CommerceEvent,
    CommerceOrder,
    CommercePayment,
    CommerceProviderConnection,
    CommerceQuote,
    commerceEntities,
} from "./commerce.entity";
import { CommerceFulfillmentService } from "./commerce-fulfillment.service";
import { CommerceOrderService } from "./commerce-order.service";
import { CommercePaymentService } from "./commerce-payment.service";
import { CommerceV2CheckoutController } from "./commerce-v2-checkout.controller";
import { CommerceV2CheckoutService } from "./commerce-v2-checkout.service";
import { isAllowedCommerceV2PublicRoute } from "./commerce-v2-routes";
import { CommerceMockProvider } from "./mock-payment.provider";
import { PaddlePaymentProvider } from "./paddle-payment.provider";

describe("Unified Checkout v2 API, execution selection, and legacy switch", () => {
    const appKey = "demo";
    const primaryOrigin = "https://cms.example.com";
    const mappedOrigin = "https://partner.example.com";
    const buyer = { realmKey: "default-client", userId: "buyer-v2" };

    let dir: string;
    let connection: Connection;
    let db: CommerceDatabase;
    let access: CommerceAccess;
    let catalog: CommerceCatalogService;
    let channels: CommerceChannelsService;
    let orders: CommerceOrderService;
    let payments: CommercePaymentService;
    let legacyCheckout: CommerceCheckoutService;
    let v2: CommerceV2CheckoutService;
    let mock: CommerceMockProvider;
    let paddle: PaddlePaymentProvider;
    let redirectProvider: PaymentProvider;
    let authSpy: jest.SpyInstance;
    let legacyAuthSpy: jest.SpyInstance;
    let catalogListSpy: jest.Mock;
    let previewSpy: jest.Mock;

    async function setup(envOverrides: Record<string, string> = {}) {
        dir = mkdtempSync(join(tmpdir(), "commerce-v2-"));
        connection = await createConnection({
            name: "v2-" + randomUUID(),
            type: "better-sqlite3",
            database: join(dir, "commerce.sqlite"),
            entities: commerceEntities,
            migrations: commerceMigrations,
            migrationsRun: true,
            synchronize: false,
        });
        db = new CommerceDatabase(connection);
        const events = new OrderEventService(new DatabaseOrderEventSink(connection.getRepository(CommerceEvent)));
        const fulfillment = new CommerceFulfillmentService(db, events);
        const secret = "pdl_ntfset_01k1e8w9df9pz73s399svdkxtg";
        const paddleCfg = JSON.stringify([{
            appKey,
            connectionId: "paddle:demo",
            mode: "sandbox",
            sellerId: "slr_01k1e8w9df9pz73s399svdkxtg",
            apiKeyEnv: "COMMERCE_PADDLE_SANDBOX_API_KEY",
            webhookSecretEnv: "COMMERCE_PADDLE_SANDBOX_WEBHOOK_SECRET",
            clientToken: "test_1234567890abcdef",
        }]);
        mock = new CommerceMockProvider(new ConfigService({
            NODE_ENV: "test",
            COMMERCE_MOCK_ENABLED: "true",
            COMMERCE_MOCK_FIXTURE_DIR: join(dir, "supplier"),
            ...envOverrides,
        }));
        paddle = new PaddlePaymentProvider(new ConfigService({
            COMMERCE_PADDLE_CONNECTIONS: paddleCfg,
            COMMERCE_PADDLE_SANDBOX_API_KEY: "pdl_sdbx_apikey_test",
            COMMERCE_PADDLE_SANDBOX_WEBHOOK_SECRET: secret,
        }));
        catalogListSpy = jest.fn().mockResolvedValue({
            externalProductId: "pro_1", name: "Paddle Pro", status: "active",
        });
        previewSpy = jest.fn().mockResolvedValue({ amountMinor: 700, subtotalMinor: 700, taxMinor: 0, currency: "USD" });
        jest.spyOn(paddle, "inspectConnection").mockResolvedValue({ accountId: "slr_01k1e8w9df9pz73s399svdkxtg" });
        jest.spyOn(paddle, "validateSales").mockResolvedValue();
        jest.spyOn(paddle.catalog, "listProducts").mockResolvedValue({ items: [], nextCursor: null });
        jest.spyOn(paddle.catalog, "getProduct").mockImplementation(catalogListSpy);
        jest.spyOn(paddle.catalog, "getPrice").mockResolvedValue({
            externalProductId: "pro_1", externalPriceId: "pri_1", name: "Once", status: "active",
            amountMinor: 700, currency: "USD", purchaseType: "one_time", billingInterval: null, hasTrial: false, taxInclusive: true,
        });
        jest.spyOn(paddle, "previewPrice").mockImplementation(previewSpy);
        jest.spyOn(paddle, "quote").mockResolvedValue({ amountMinor: 700, subtotalMinor: 700, taxMinor: 0, currency: "USD" });

        redirectProvider = {
            getProviderCode: () => "redirectpay",
            mode: "sandbox",
            modes: ["sandbox"],
            priceSources: ["mosaic"],
            isAvailable: () => true,
            pay: jest.fn(async (request: PaymentRequest) => ({
                ...request,
                status: "pending" as const,
                externalRef: "red_" + request.paymentId,
                checkout: {
                    type: "redirect" as const,
                    url: "https://cashier.vendor.test/pay/" + request.paymentId,
                    origin: "https://cashier.vendor.test",
                    paymentId: request.paymentId,
                    expiresAt: request.quote!.expiresAt,
                },
            })),
            query: jest.fn(async (request: PaymentRequest) => ({
                ...request,
                status: "pending" as const,
                externalRef: request.externalRef ?? "red_" + request.paymentId,
                checkout: {
                    type: "redirect" as const,
                    url: "https://cashier.vendor.test/pay/" + request.paymentId,
                    origin: "https://cashier.vendor.test",
                    paymentId: request.paymentId,
                    expiresAt: request.quote!.expiresAt,
                },
            })),
        };

        const registry = new PaymentProviderRegistry([mock, paddle, redirectProvider]);
        registry.onModuleInit();
        channels = new CommerceChannelsService(db, registry);
        access = new CommerceAccess(new ConfigService(), db);
        jest.spyOn(access, "requireDeliveryService").mockResolvedValue();
        jest.spyOn(access, "draftAuthorized").mockResolvedValue(true);
        authSpy = jest.spyOn(access, "authorizeV2Checkout").mockImplementation(async (_app, opts) => ({
            authorized: true,
            ...(opts.site ? {
                resourceKeys: ["mock:demo", "paddle:demo"],
                delegatedOperations: ["quote", "confirm", "pay", "retry", "refresh", "complete", "cancel"],
                delegatedConnections: ["mock:demo", "paddle:demo"],
            } : {}),
            ...(opts.orderNo ? { returnUrl: (opts.site?.origin ?? primaryOrigin) + "/orders/" + opts.orderNo } : {}),
        }));
        legacyAuthSpy = jest.spyOn(access, "authorizeCheckout").mockResolvedValue({ authorized: true });
        catalog = new CommerceCatalogService(db, access, channels);
        orders = new CommerceOrderService(db, events, access);
        payments = new CommercePaymentService(db, registry, events, orders, fulfillment, channels);
        legacyCheckout = new CommerceCheckoutService(db, access, catalog, channels, orders, payments);
        v2 = new CommerceV2CheckoutService(db, access, channels, orders, payments, registry);
    }

    afterEach(async () => {
        if (connection?.isConnected) await connection.close();
        if (dir) rmSync(dir, { recursive: true, force: true });
    });

    function mkReq(options: { method?: string; site?: SiteRequestContext; user?: typeof buyer | null; origin?: string } = {}) {
        const method = options.method ?? "POST";
        const site = options.site;
        const origin = options.origin ?? site?.origin ?? primaryOrigin;
        return {
            method,
            clientUser: options.user === null ? undefined : (options.user ?? buyer),
            siteContext: site,
            get: (key: string) => {
                const lower = key.toLowerCase();
                if (lower === "origin") return origin;
                if (lower === "x-mosaic-portal-origin") return site?.origin;
                return undefined;
            },
        } as CommerceRequest;
    }

    async function seedApp(overrides: Partial<CommerceAppRecord> = {}) {
        await db.transaction(manager => manager.insert(CommerceAppRecord, {
            appKey,
            realmKey: buyer.realmKey,
            applicationKey: "client-app",
            publicOrigin: primaryOrigin,
            shopScope: null,
            shopPath: null,
            checkoutPath: null,
            checkoutReturnPath: null,
            adminIds: [],
            serviceKeys: ["business"],
            locales: ["en"],
            defaultLocale: "en",
            currencies: ["USD"],
            defaultCurrency: "USD",
            salesEnabled: true,
            revision: 1,
            legacyOneTimeEnabled: true,
            ...overrides,
        }));
    }

    it("3.1 enforces exact publicApi v2 route whitelist, HTTP auth, three start kinds, revision conflicts, and lost confirm replay", async () => {
        const id = randomUUID();
        expect(isAllowedCommerceV2PublicRoute("POST", `/public/v2/apps/demo/checkouts`)).toBe(true);
        expect(isAllowedCommerceV2PublicRoute("GET", `/public/v2/apps/demo/checkouts/${id}`)).toBe(true);
        for (const action of ["quote", "confirm", "handoff", "pay", "refresh", "complete", "cancel"]) {
            expect(isAllowedCommerceV2PublicRoute("POST", `/public/v2/apps/demo/checkouts/${id}/${action}`)).toBe(true);
            expect(isAllowedCommerceV2PublicRoute("GET", `/public/v2/apps/demo/checkouts/${id}/${action}`)).toBe(false);
        }
        expect(isAllowedCommerceV2PublicRoute("GET", `/public/v2/apps/demo/checkouts`)).toBe(false);
        expect(isAllowedCommerceV2PublicRoute("DELETE", `/public/v2/apps/demo/checkouts/${id}`)).toBe(false);
        expect(isAllowedCommerceV2PublicRoute("POST", `/public/v2/apps/demo/orders`)).toBe(false);
        expect(isAllowedCommerceV2PublicRoute("GET", `/public/v2/apps/demo/checkouts/not-a-uuid`)).toBe(false);

        await setup({ COMMERCE_MOCK_CHECKOUT: "manual" });
        await seedApp();
        await channels.createConnection(appKey, {
            connectionId: "mock:demo", providerCode: "mock", mode: "mock", accountLabel: "Mock", salesEnabled: true,
        });
        await catalog.create(appKey, { productCode: "pass", name: "Pass" });
        const binding = await channels.saveBinding(appKey, "pass", {
            connectionId: "mock:demo", enabled: true, source: "mosaic", amountMinor: 500, currency: "USD",
        }, "admin");
        await catalog.update(appKey, "pass", { status: "active" });

        // Spin up real HTTP Nest application with whitelist & GatewayExceptionFilter.
        let currentPlane = "publicApi";
        let currentUser: typeof buyer | undefined = buyer;
        const moduleRef = await Test.createTestingModule({
            controllers: [CommerceV2CheckoutController],
            providers: [{ provide: CommerceV2CheckoutService, useValue: v2 }],
        }).compile();
        const httpApp = moduleRef.createNestApplication<NestExpressApplication>();
        httpApp.use((req: any, res: any, next: any) => {
            if (currentPlane !== "publicApi" || !isAllowedCommerceV2PublicRoute(req.method, req.path)) {
                return res.status(404).json({ code: 404, msg: "Not found" });
            }
            req.clientUser = currentUser;
            next();
        });
        httpApp.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
        httpApp.useGlobalFilters(new GatewayExceptionFilter());
        await httpApp.init();
        await httpApp.listen(0, "127.0.0.1");
        const baseUrl = await httpApp.getUrl();
        const call = (method: string, path: string, body?: object) => new Promise<{ status: number; body: any }>((resolve, reject) => {
            const payload = body ? JSON.stringify(body) : undefined;
            const req = httpRequest(baseUrl + path, {
                method,
                headers: {
                    Origin: primaryOrigin,
                    ...(payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {}),
                },
            }, res => {
                const chunks: Buffer[] = [];
                res.on("data", chunk => chunks.push(chunk));
                res.on("end", () => {
                    try { resolve({ status: res.statusCode ?? 0, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) }); }
                    catch (err) { reject(err); }
                });
            });
            req.on("error", reject);
            if (payload) req.write(payload);
            req.end();
        });

        try {
            // Wrong plane -> 404
            currentPlane = "internal";
            expect((await call("POST", `/public/v2/apps/${appKey}/checkouts`, { kind: "product", productCode: "pass", requestId: "r1" })).status).toBe(404);
            currentPlane = "publicApi";

            // Unauthenticated -> 401
            currentUser = undefined;
            expect((await call("POST", `/public/v2/apps/${appKey}/checkouts`, { kind: "product", productCode: "pass", requestId: "r1" })).status).toBe(401);
            currentUser = buyer;

            // 1) Product start + quote + stale revision conflict + confirm + lost confirm replay after expiry
            const created = await call("POST", `/public/v2/apps/${appKey}/checkouts`, {
                kind: "product", productCode: "pass", requestId: "http-prod-1",
            });
            expect(created.status).toBe(200);
            const checkoutId = created.body.data.checkoutId;
            expect(created.body.data.phase).toBe("selecting");
            expect(created.body.data.action).toBeUndefined();

            const q1 = await call("POST", `/public/v2/apps/${appKey}/checkouts/${checkoutId}/quote`, {
                expectedRevision: 1, bindingId: binding.bindingId,
            });
            expect(q1.status).toBe(200);
            expect(q1.body.data.revision).toBe(2);
            expect(q1.body.data.phase).toBe("quoted");

            // Late/stale selection with old expectedRevision -> 409 revision_conflict
            const stale = await call("POST", `/public/v2/apps/${appKey}/checkouts/${checkoutId}/quote`, {
                expectedRevision: 1, bindingId: binding.bindingId,
            });
            expect(stale.status).toBe(409);
            expect(stale.body.data.reason).toBe("revision_conflict");

            const confirmed = await call("POST", `/public/v2/apps/${appKey}/checkouts/${checkoutId}/confirm`, {
                expectedRevision: 2, quoteId: q1.body.data.quote.quoteId,
            });
            expect(confirmed.status).toBe(200);
            expect(confirmed.body.data.phase).toBe("payable");
            const orderNo = confirmed.body.data.order.orderNo;

            // Simulate checkout expiring AFTER confirm response was lost: replaying same quoteId MUST return the original order!
            await db.transaction(manager => manager.update(CommerceCheckout, { sessionId: checkoutId }, { expiresAt: new Date(0).toISOString() }));
            const replayed = await call("POST", `/public/v2/apps/${appKey}/checkouts/${checkoutId}/confirm`, {
                expectedRevision: 2, quoteId: q1.body.data.quote.quoteId,
            });
            expect(replayed.status).toBe(200);
            expect(replayed.body.data.order.orderNo).toBe(orderNo);
            expect(await connection.manager.count(CommerceOrder)).toBe(1);

            // 2) Draft start
            const draft = await channels.prepareTransaction(appKey, buyer.realmKey, "business", true, {
                requestId: randomUUID(), userId: buyer.userId, productCode: "custom-svc", name: "Custom Service",
                connectionId: "mock:demo", pricing: { source: "mosaic", amountMinor: 1200, currency: "USD" },
            });
            const draftCheckout = await call("POST", `/public/v2/apps/${appKey}/checkouts`, { kind: "draft", quoteId: draft.quoteId });
            expect(draftCheckout.status).toBe(200);
            expect(draftCheckout.body.data.kind).toBe("draft");
            expect(draftCheckout.body.data.phase).toBe("quoted");
            expect(draftCheckout.body.data.quote.amountMinor).toBe(1200);

            // 3) Order start
            const orderCheckout = await call("POST", `/public/v2/apps/${appKey}/checkouts`, { kind: "order", orderNo });
            expect(orderCheckout.status).toBe(200);
            expect(orderCheckout.body.data.checkoutId).toBe(checkoutId);
            expect(orderCheckout.body.data.order.orderNo).toBe(orderNo);
        } finally {
            await httpApp.close();
        }
    });

    it("keeps a monthly first purchase in one checkout when the buyer resumes from the order", async () => {
        await setup({ COMMERCE_MOCK_CHECKOUT: "manual" });
        await seedApp();
        await channels.createConnection(appKey, {
            connectionId: "mock:demo", providerCode: "mock", mode: "mock", accountLabel: "Mock", salesEnabled: true,
        });
        await catalog.create(appKey, { productCode: "monthly", name: "Monthly access", purchaseType: "subscription" });
        const binding = await channels.saveBinding(appKey, "monthly", {
            connectionId: "mock:demo", enabled: true, source: "mosaic", amountMinor: 500, currency: "USD", billingInterval: "month",
        }, "admin");
        await catalog.update(appKey, "monthly", { status: "active" });
        const request = mkReq();
        const created = await v2.create(appKey, request, { kind: "product", productCode: "monthly", requestId: "monthly-first-checkout" });
        expect(isRestrictedCheckout(created)).toBe(false);
        const quoted = await v2.quote(appKey, created.checkoutId, request, { expectedRevision: created.revision, bindingId: binding.bindingId });
        expect(quoted.quote).toMatchObject({ billingInterval: "month", amountMinor: 500 });
        const confirmed = await v2.confirm(appKey, created.checkoutId, request, { expectedRevision: quoted.revision, quoteId: quoted.quote!.quoteId });
        const orderNo = confirmed.order!.orderNo;
        expect(await orders.get(appKey, orderNo, buyer)).toMatchObject({ kind: "subscription_initial", status: "pending" });
        expect(await v2.create(appKey, request, { kind: "order", orderNo })).toMatchObject({ checkoutId: created.checkoutId, order: { orderNo } });

        const legacyQuote = await channels.createQuote(appKey, "monthly", buyer, { bindingId: binding.bindingId });
        const legacyOrder = await orders.create(appKey, buyer, { quoteId: legacyQuote.quoteId, requestId: "monthly-direct-order" });
        const attached = await v2.create(appKey, request, { kind: "product", productCode: "monthly", requestId: "monthly-direct-order" });
        expect(attached).toMatchObject({ order: { orderNo: legacyOrder.orderNo } });
        expect(await connection.manager.count(CommerceOrder)).toBe(2);
    });

    it("3.2 supports handoff-only sites without GET read, cold-cache GET with zero supplier calls, and blocks revoked sites", async () => {
        await setup({ COMMERCE_MOCK_CHECKOUT: "manual" });
        await seedApp({ checkoutPath: "/checkout", checkoutReturnPath: "/billing/{orderNo}" });
        await channels.createConnection(appKey, {
            connectionId: "paddle:demo", providerCode: "paddle", mode: "sandbox",
            accountLabel: "Paddle", checkoutOrigin: primaryOrigin, salesEnabled: true,
        });
        await catalog.create(appKey, { productCode: "pro", name: "Pro" });
        const binding = await channels.saveBinding(appKey, "pro", {
            connectionId: "paddle:demo", enabled: true, source: "provider",
            externalProductId: "pro_1", externalPriceId: "pri_1",
        }, "admin");
        await catalog.update(appKey, "pro", { status: "active" });
        catalogListSpy.mockClear();
        previewSpy.mockClear();

        // Handoff-only site: ONLY POST checkouts + POST handoff (NO GET read!)
        const handoffSite: SiteRequestContext = {
            clientId: "handoff-client", origin: mappedOrigin, prefix: "/store",
            realmKey: buyer.realmKey, applicationKey: "client-app", appKey,
            resourceKeys: ["paddle:demo"], version: 1,
            allow: [
                "POST /v2/apps/:appKey/checkouts",
                "POST /v2/apps/:appKey/checkouts/:checkoutId/handoff",
            ],
            checkoutKinds: ["product"],
            checkoutDelegation: { operations: ["quote", "confirm", "pay", "refresh"], resourceKeys: ["paddle:demo"] },
        };
        authSpy.mockImplementation(async (_app, opts) => ({
            authorized: true,
            resourceKeys: ["paddle:demo"],
            delegatedOperations: ["quote", "confirm", "pay", "refresh"],
            delegatedConnections: ["paddle:demo"],
        }));

        // Rejects draft/order starts on product-only site.
        await expect(v2.create(appKey, mkReq({ site: handoffSite }), { kind: "order", orderNo: randomUUID() })).rejects.toThrow("start kind");

        // Create returns RestrictedCheckoutReceipt (no order, no name, no channels!).
        const receipt = await v2.create(appKey, mkReq({ site: handoffSite }), {
            kind: "product", productCode: "pro", requestId: "handoff-1",
        });
        expect(receipt).toMatchObject({ restricted: true, revision: 1, allowedOperations: ["handoff"] });
        expect("channels" in receipt).toBe(false);
        expect("order" in receipt).toBe(false);

        // Primary origin CANNOT read foreign checkout before handoff is persisted!
        await expect(v2.get(appKey, receipt.checkoutId, mkReq({ method: "GET" }))).rejects.toThrow("handed off");

        // Handoff issues short-lived primary link without orderNo or supplier data.
        const link = await v2.handoff(appKey, receipt.checkoutId, mkReq({ site: handoffSite }), { expectedRevision: 1 });
        expect(link).toMatchObject({
            type: "handoff",
            checkoutId: receipt.checkoutId,
            revision: 2,
            origin: primaryOrigin,
            url: `${primaryOrigin}/checkout/${receipt.checkoutId}`,
        });
        expect("transactionId" in link).toBe(false);

        // Lost handoff response recovery: replaying create returns revision 2, replaying handoff recovers same valid link!
        const replayedReceipt = await v2.create(appKey, mkReq({ site: handoffSite }), {
            kind: "product", productCode: "pro", requestId: "handoff-1",
        });
        expect(replayedReceipt.revision).toBe(2);
        const replayedLink = await v2.handoff(appKey, receipt.checkoutId, mkReq({ site: handoffSite }), { expectedRevision: 1 });
        expect(replayedLink.url).toBe(link.url);

        // Cold-cache GET on primary origin after handoff: ZERO supplier catalog or previewPrice calls!
        const hostSnap = await v2.get(appKey, receipt.checkoutId, mkReq({ method: "GET" }));
        expect(hostSnap.phase).toBe("selecting");
        expect(hostSnap.channels).toHaveLength(1);
        expect(hostSnap.channels![0].available).toBe(true);
        expect(catalogListSpy).not.toHaveBeenCalled();
        expect(previewSpy).not.toHaveBeenCalled();
        // Primary gets ONLY intersected delegated ops (complete/cancel were NOT delegated!).
        expect(hostSnap.allowedOperations).not.toContain("complete");
        expect(hostSnap.allowedOperations).not.toContain("cancel");

        // Revoke site authorization -> primary origin immediately blocked and leaks zero state.
        authSpy.mockRejectedValueOnce(new Error("Checkout authorization changed"));
        await expect(v2.get(appKey, receipt.checkoutId, mkReq({ method: "GET" }))).rejects.toThrow("authorization changed");
    });

    it("3.3 selects same-page first without official pages, avoids same-origin hosted loops, prevents domain switch, and submits once", async () => {
        await setup();
        await seedApp(); // NO Shop, NO Hosted Checkout!
        await channels.createConnection(appKey, {
            connectionId: "paddle:demo",
            providerCode: "paddle",
            mode: "sandbox",
            accountLabel: "Paddle Primary",
            executionOrigins: [{ origin: primaryOrigin, recoveryPath: "/orders/{orderNo}" }],
            salesEnabled: true,
        });
        await catalog.create(appKey, { productCode: "ebook", name: "Ebook" });
        const paddleBinding = await channels.saveBinding(appKey, "ebook", {
            connectionId: "paddle:demo", enabled: true, source: "provider",
            externalProductId: "pro_1", externalPriceId: "pri_1",
        }, "admin");
        await catalog.update(appKey, "ebook", { status: "active" });

        const refFor = (paymentId: string) => "txn_01v2" + paymentId.replace(/-/g, "").slice(0, 20);
        const submit = jest.fn(async () => ({
            appKey, orderNo: "", paymentId: "", buyer, providerCode: "paddle", mode: "sandbox" as const,
            productCode: "ebook", attempt: 1, amountMinor: 700, currency: "USD",
        }));
        const prepareSpy = jest.spyOn(paddle, "preparePayment").mockImplementation(async (req, url) => ({
            identity: { customerId: "ctm_1", addressId: "add_1" },
            submit: async () => {
                await submit();
                const externalRef = refFor(req.paymentId);
                return {
                    ...req, status: "pending", externalRef, checkoutReturnUrl: url,
                    evidence: { amountMinor: req.amountMinor, currency: req.currency, externalTransactionId: externalRef,
                        externalAttemptId: null, state: "pending", providerStatus: "billed", capturedAt: null },
                };
            },
        }));
        jest.spyOn(paddle, "query").mockImplementation(async req => {
            const externalRef = req.externalRef ?? refFor(req.paymentId);
            return {
                ...req, status: "pending", externalRef,
                evidence: { amountMinor: req.amountMinor, currency: req.currency, externalTransactionId: externalRef,
                    externalAttemptId: null, state: "pending", providerStatus: "billed", capturedAt: null },
            };
        });

        // 1) Page-less primary origin -> same_page Paddle checkout succeeds directly!
        const c1 = await v2.create(appKey, mkReq(), { kind: "product", productCode: "ebook", requestId: "same-page-1" });
        if (isRestrictedCheckout(c1)) throw new Error("expected full snapshot");
        expect(c1.channels![0]).toMatchObject({ available: true, executionModes: ["same_page"] });
        const q1 = await v2.quote(appKey, c1.checkoutId, mkReq(), { expectedRevision: 1, bindingId: paddleBinding.bindingId, demoBilling: true });
        const conf1 = await v2.confirm(appKey, c1.checkoutId, mkReq(), { expectedRevision: q1.revision, quoteId: q1.quote!.quoteId });
        const pay1 = await v2.pay(appKey, c1.checkoutId, mkReq(), { expectedRevision: conf1.revision, preference: "auto" });
        expect(pay1.action).toMatchObject({
            type: "paddle",
            checkoutId: c1.checkoutId,
            orderNo: conf1.order!.orderNo,
            paymentId: pay1.snapshot.order!.payment!.paymentId,
            origin: primaryOrigin,
            transactionId: refFor(pay1.snapshot.order!.payment!.paymentId),
            mode: "sandbox",
        });
        expect(prepareSpy).toHaveBeenCalledWith(expect.anything(), `${primaryOrigin}/orders/${conf1.order!.orderNo}`);
        expect(submit).toHaveBeenCalledTimes(1);

        // 2) No approved execution path on unapproved mapped site (and no hosted page) -> channel unavailable, pay never calls provider!
        const unapprovedSite: SiteRequestContext = {
            clientId: "unapproved", origin: mappedOrigin, prefix: "/shop",
            realmKey: buyer.realmKey, applicationKey: "client-app", appKey,
            resourceKeys: ["paddle:demo"], version: 1,
            allow: [
                "POST /v2/apps/:appKey/checkouts",
                "GET /v2/apps/:appKey/checkouts/:checkoutId",
                "POST /v2/apps/:appKey/checkouts/:checkoutId/quote",
                "POST /v2/apps/:appKey/checkouts/:checkoutId/confirm",
                "POST /v2/apps/:appKey/checkouts/:checkoutId/pay",
            ],
            checkoutKinds: ["product"],
        };
        const c2 = await v2.create(appKey, mkReq({ site: unapprovedSite }), { kind: "product", productCode: "ebook", requestId: "no-path-1" });
        if (isRestrictedCheckout(c2)) throw new Error("expected snapshot");
        expect(c2.channels![0]).toMatchObject({ available: false, unavailableReason: "origin_not_approved" });
        const q2 = await v2.quote(appKey, c2.checkoutId, mkReq({ site: unapprovedSite }), {
            expectedRevision: 1, bindingId: paddleBinding.bindingId, demoBilling: true,
        });
        await expect(v2.confirm(appKey, c2.checkoutId, mkReq({ site: unapprovedSite }), {
            expectedRevision: q2.revision, quoteId: q2.quote!.quoteId,
        })).rejects.toThrow("No approved payment execution path");
        expect(submit).toHaveBeenCalledTimes(1);

        // 3) Same-origin hosted preference: primary reserves hosted -> returns handoff -> primary executes hosted directly with ZERO redirect loop + single submit under concurrency!
        await db.transaction(manager => manager.update(CommerceAppRecord, { appKey }, { checkoutPath: "/checkout" }));
        const c3 = await v2.create(appKey, mkReq(), { kind: "product", productCode: "ebook", requestId: "same-origin-hosted" });
        if (isRestrictedCheckout(c3)) throw new Error("expected snapshot");
        const q3 = await v2.quote(appKey, c3.checkoutId, mkReq(), { expectedRevision: 1, bindingId: paddleBinding.bindingId, demoBilling: true });
        const conf3 = await v2.confirm(appKey, c3.checkoutId, mkReq(), { expectedRevision: q3.revision, quoteId: q3.quote!.quoteId });
        const hostedRes = await v2.pay(appKey, c3.checkoutId, mkReq(), { expectedRevision: conf3.revision, preference: "hosted" });
        expect(hostedRes.action).toMatchObject({ type: "handoff", url: `${primaryOrigin}/checkout/${c3.checkoutId}` });
        expect(submit).toHaveBeenCalledTimes(1); // Not submitted yet during handoff!

        // Concurrent pay on primary hosted page (even if preference="hosted" repeated) -> executes directly, no loop, only 1 submit!
        const [execA, execB] = await Promise.all([
            v2.pay(appKey, c3.checkoutId, mkReq(), { expectedRevision: hostedRes.snapshot.revision, preference: "hosted" }),
            v2.pay(appKey, c3.checkoutId, mkReq(), { expectedRevision: hostedRes.snapshot.revision, preference: "hosted" }),
        ]);
        expect(execA.action?.type).toBe("paddle");
        expect(execB.action?.type).toBe("paddle");
        expect(submit).toHaveBeenCalledTimes(2); // Exactly +1 submit for c3!

        // 4) Supplier redirect provider returns ProviderRedirectAction validated against checkoutOrigin.
        await channels.createConnection(appKey, {
            connectionId: "redirect:demo", providerCode: "redirectpay", mode: "sandbox",
            accountLabel: "Vendor Redirect", accountId: "redir-acct-1", checkoutOrigin: "https://cashier.vendor.test", salesEnabled: true,
        });
        const redBinding = await channels.saveBinding(appKey, "ebook", {
            connectionId: "redirect:demo", enabled: true, source: "mosaic", amountMinor: 600, currency: "USD",
        }, "admin");
        const c4 = await v2.create(appKey, mkReq(), { kind: "product", productCode: "ebook", requestId: "vendor-redir-1" });
        if (isRestrictedCheckout(c4)) throw new Error("expected snapshot");
        const q4 = await v2.quote(appKey, c4.checkoutId, mkReq(), { expectedRevision: 1, bindingId: redBinding.bindingId });
        const conf4 = await v2.confirm(appKey, c4.checkoutId, mkReq(), { expectedRevision: q4.revision, quoteId: q4.quote!.quoteId });
        const redPay = await v2.pay(appKey, c4.checkoutId, mkReq(), { expectedRevision: conf4.revision, preference: "auto" });
        expect(redPay.action).toMatchObject({
            type: "redirect",
            checkoutId: c4.checkoutId,
            orderNo: conf4.order!.orderNo,
            origin: "https://cashier.vendor.test",
        });
    });

    it("3.4 handles lost response refresh coalescing, manual mock complete/cancel, explicit retry, and single settlement", async () => {
        await setup({ COMMERCE_MOCK_CHECKOUT: "manual" });
        await seedApp();
        await channels.createConnection(appKey, {
            connectionId: "mock:demo", providerCode: "mock", mode: "mock", accountLabel: "Mock", salesEnabled: true,
        });
        await catalog.create(appKey, { productCode: "retry-item", name: "Retry Item" });
        const binding = await channels.saveBinding(appKey, "retry-item", {
            connectionId: "mock:demo", enabled: true, source: "mosaic", amountMinor: 800, currency: "USD",
        }, "admin");
        await catalog.update(appKey, "retry-item", { status: "active" });

        const c1 = await v2.create(appKey, mkReq(), { kind: "product", productCode: "retry-item", requestId: "retry-v2-1" });
        if (isRestrictedCheckout(c1)) throw new Error("expected snapshot");
        const q1 = await v2.quote(appKey, c1.checkoutId, mkReq(), { expectedRevision: 1, bindingId: binding.bindingId });
        const conf1 = await v2.confirm(appKey, c1.checkoutId, mkReq(), { expectedRevision: q1.revision, quoteId: q1.quote!.quoteId });

        // Simulate lost response on first provider submit -> phase becomes "verifying" and pay does NOT resubmit!
        const paySpy = jest.spyOn(mock, "pay").mockRejectedValueOnce(new Error("network drop"));
        await expect(v2.pay(appKey, c1.checkoutId, mkReq(), { expectedRevision: conf1.revision })).rejects.toThrow("network drop");
        const afterDrop = await v2.get(appKey, c1.checkoutId, mkReq({ method: "GET" }));
        expect(afterDrop.phase).toBe("verifying");
        expect(paySpy).toHaveBeenCalledTimes(1);
        // Calling pay again while verifying only queries, never resubmits!
        await v2.pay(appKey, c1.checkoutId, mkReq(), { expectedRevision: afterDrop.revision });
        expect(paySpy).toHaveBeenCalledTimes(1);
        // Simulate attempt 1 explicitly failing (e.g. provider timeout / cancel) and test retryOf rules.
        const attempt1Id = afterDrop.order!.payment!.paymentId;
        await db.transaction(manager => manager.update(CommercePayment, { paymentId: attempt1Id }, { status: "failed", slot: null }));
        const failedSnap = await v2.get(appKey, c1.checkoutId, mkReq({ method: "GET" }));
        expect(failedSnap.phase).toBe("failed");
        const failedPaymentId = attempt1Id;

        // Pay WITHOUT retryOf stays failed (does not silently retry).
        const noRetry = await v2.pay(appKey, c1.checkoutId, mkReq(), { expectedRevision: failedSnap.revision });
        expect(noRetry.snapshot.order!.payment!.paymentId).toBe(failedPaymentId);
        expect(await connection.manager.count(CommercePayment)).toBe(1);

        // Concurrent multi-window retries with explicit retryOf create ONLY ONE attempt 2!
        const [rA, rB] = await Promise.all([
            v2.pay(appKey, c1.checkoutId, mkReq(), { expectedRevision: failedSnap.revision, retryOf: failedPaymentId }),
            v2.pay(appKey, c1.checkoutId, mkReq(), { expectedRevision: failedSnap.revision, retryOf: failedPaymentId }),
        ]);
        expect(rA.action).toMatchObject({ type: "mock", execution: "manual", cancelable: true });
        expect(rA.snapshot.order!.payment!.paymentId).toBe(rB.snapshot.order!.payment!.paymentId);
        expect(await connection.manager.count(CommercePayment)).toBe(2);

        // Cancel attempt 2 explicitly -> fails attempt 2 cleanly!
        const canceled = await v2.finish(appKey, c1.checkoutId, mkReq(), {
            expectedRevision: rA.snapshot.revision, paymentId: rA.snapshot.order!.payment!.paymentId,
        }, true);
        expect(canceled.phase).toBe("failed");

        // Retry attempt 3, then simulate coalesced parallel refresh & complete!
        const p3 = await v2.pay(appKey, c1.checkoutId, mkReq(), {
            expectedRevision: canceled.revision, retryOf: canceled.order!.payment!.paymentId,
        });
        const reconcileSpy = jest.spyOn(payments, "reconcile");
        await Promise.all([
            v2.refresh(appKey, c1.checkoutId, mkReq()),
            v2.refresh(appKey, c1.checkoutId, mkReq()),
        ]);
        expect(reconcileSpy).toHaveBeenCalledTimes(1);

        const paid = await v2.finish(appKey, c1.checkoutId, mkReq(), {
            expectedRevision: p3.snapshot.revision, paymentId: p3.snapshot.order!.payment!.paymentId,
        }, false);
        expect(paid.phase).toBe("paid");
        expect(paid.order!.status).toBe("paid");
        // Only 1 succeeded payment in DB!
        const succeeded = await connection.manager.count(CommercePayment, { where: { orderNo: conf1.order!.orderNo, status: "succeeded" } });
        expect(succeeded).toBe(1);

        // Conflicting receipt amount enters review and stops new actions!
        const c2 = await v2.create(appKey, mkReq(), { kind: "product", productCode: "retry-item", requestId: "review-v2-1" });
        if (isRestrictedCheckout(c2)) throw new Error("expected snapshot");
        const q2 = await v2.quote(appKey, c2.checkoutId, mkReq(), { expectedRevision: 1, bindingId: binding.bindingId });
        const conf2 = await v2.confirm(appKey, c2.checkoutId, mkReq(), { expectedRevision: q2.revision, quoteId: q2.quote!.quoteId });
        const pReview = await v2.pay(appKey, c2.checkoutId, mkReq(), { expectedRevision: conf2.revision });
        const reviewPaymentId = pReview.snapshot.order!.payment!.paymentId;
        const storedReviewOrder = await orders.get(appKey, conf2.order!.orderNo);
        const storedRef = storedReviewOrder.payment!.externalRef!;
        await expect(payments.confirm(reviewPaymentId, {
            appKey, orderNo: conf2.order!.orderNo, paymentId: reviewPaymentId, buyer, providerCode: "mock", mode: "mock",
            productCode: "retry-item", attempt: 1, amountMinor: 800, currency: "USD", status: "succeeded",
            externalRef: storedRef, quote: storedReviewOrder.quote,
            evidence: { amountMinor: 999, currency: "USD", externalTransactionId: storedRef, externalAttemptId: "att-1",
                state: "captured", providerStatus: "completed", capturedAt: new Date().toISOString() },
        })).rejects.toThrow("conflicts");
        const reviewed = await v2.get(appKey, c2.checkoutId, mkReq({ method: "GET" }));
        expect(reviewed.phase).toBe("review");
        expect(reviewed.allowedOperations).toEqual(["refresh"]);
        expect((await v2.pay(appKey, c2.checkoutId, mkReq(), { expectedRevision: reviewed.revision })).action).toBeNull();
    });

    it("3.5 enforces per-app legacyOneTimeEnabled switch while keeping legacy recovery and subscriptions working", async () => {
        await setup({ COMMERCE_MOCK_CHECKOUT: "manual" });
        await seedApp({ checkoutPath: "/checkout", legacyOneTimeEnabled: true });
        await channels.createConnection(appKey, {
            connectionId: "mock:demo", providerCode: "mock", mode: "mock", accountLabel: "Mock", salesEnabled: true,
        });
        await catalog.create(appKey, { productCode: "once", name: "Once" });
        const onceBinding = await channels.saveBinding(appKey, "once", {
            connectionId: "mock:demo", enabled: true, source: "mosaic", amountMinor: 500, currency: "USD",
        }, "admin");
        await catalog.update(appKey, "once", { status: "active" });

        await catalog.create(appKey, { productCode: "sub-monthly", name: "Monthly", purchaseType: "subscription", billingInterval: "month" });
        const subBinding = await channels.saveBinding(appKey, "sub-monthly", {
            connectionId: "mock:demo", enabled: true, source: "mosaic", amountMinor: 1000, currency: "USD",
        }, "admin");
        await catalog.update(appKey, "sub-monthly", { status: "active" });

        // Create an in-flight legacy hosted link + a legacy direct order BEFORE disabling legacyOneTimeEnabled.
        const preLink = await legacyCheckout.product(appKey, mkReq(), { productCode: "once", requestId: "pre-switch-hosted" });
        const preQuote = await channels.createQuote(appKey, "once", buyer, { bindingId: onceBinding.bindingId }, undefined, undefined, true);
        const preOrder = await orders.create(appKey, buyer, { quoteId: preQuote.quoteId, requestId: "pre-switch-order" },
            undefined, undefined, { origin: primaryOrigin, legacyEndpoint: true });

        // Switch App to v2-only for new one-time purchases!
        await db.transaction(manager => manager.update(CommerceAppRecord, { appKey }, { legacyOneTimeEnabled: false }));

        // New legacy one-time quotes, orders, and product checkouts MUST be rejected!
        await expect(channels.createQuote(appKey, "once", buyer, { bindingId: onceBinding.bindingId }, undefined, undefined, true))
            .rejects.toThrow("Legacy one-time checkout is disabled");
        await expect(legacyCheckout.product(appKey, mkReq(), { productCode: "once", requestId: "new-legacy-blocked" }))
            .rejects.toThrow("Legacy one-time checkout is disabled");
        const freshQuote = await channels.createQuote(appKey, "once", buyer, { bindingId: onceBinding.bindingId });
        await expect(orders.create(appKey, buyer, { quoteId: freshQuote.quoteId, requestId: "new-legacy-order-blocked" },
            undefined, undefined, { origin: primaryOrigin, legacyEndpoint: true })).rejects.toThrow("Legacy one-time checkout is disabled");

        // Existing legacy hosted link, replay of existing legacy order, and in-flight payment recovery STILL WORK!
        expect(await legacyCheckout.product(appKey, mkReq(), { productCode: "once", requestId: "pre-switch-hosted" })).toEqual(preLink);
        expect((await orders.create(appKey, buyer, { quoteId: preQuote.quoteId, requestId: "pre-switch-order" },
            undefined, undefined, { origin: primaryOrigin, legacyEndpoint: true })).orderNo).toBe(preOrder.orderNo);
        expect((await legacyCheckout.pay(appKey, preOrder.orderNo, mkReq())).orderNo).toBe(preOrder.orderNo);

        // Subscriptions STILL WORK on legacy v1 routes!
        const subQuote = await channels.createQuote(appKey, "sub-monthly", buyer, { bindingId: subBinding.bindingId }, undefined, undefined, true);
        const subOrder = await orders.create(appKey, buyer, { quoteId: subQuote.quoteId, requestId: "sub-1" },
            undefined, undefined, { origin: primaryOrigin, legacyEndpoint: true });
        expect(subOrder.kind).toBe("subscription_initial");

        // v2 one-time checkout WORKS normally!
        const v2Start = await v2.create(appKey, mkReq(), { kind: "product", productCode: "once", requestId: "v2-after-switch" });
        if (isRestrictedCheckout(v2Start)) throw new Error("expected snapshot");
        expect(v2Start.phase).toBe("selecting");
    });

    it("5.2 prunes ephemeral data on expired unconfirmed checkouts while preserving dedupe keys and linked paid records", async () => {
        await setup({ COMMERCE_MOCK_CHECKOUT: "manual" });
        await seedApp({ checkoutPath: "/checkout", checkoutReturnPath: "/orders/{orderNo}" });
        await channels.createConnection(appKey, {
            connectionId: "mock:demo", providerCode: "mock", mode: "mock", accountLabel: "Mock", salesEnabled: true,
        });
        await catalog.create(appKey, { productCode: "pack", name: "Pack" });
        const binding = await channels.saveBinding(appKey, "pack", {
            connectionId: "mock:demo", enabled: true, source: "mosaic", amountMinor: 500, currency: "USD",
        }, "admin");
        await catalog.update(appKey, "pack", { status: "active" });

        const abandoned = await v2.create(appKey, mkReq(), { kind: "product", productCode: "pack", requestId: "expired-unconfirmed" });
        if (isRestrictedCheckout(abandoned)) throw new Error("expected snapshot");
        const qAbandoned = await v2.quote(appKey, abandoned.checkoutId, mkReq(), { expectedRevision: abandoned.revision, bindingId: binding.bindingId });
        await v2.handoff(appKey, abandoned.checkoutId, mkReq(), { expectedRevision: qAbandoned.revision });
        await db.transaction(manager => manager.update(CommerceCheckout, { sessionId: abandoned.checkoutId }, { expiresAt: new Date(0).toISOString() }));

        const paid = await v2.create(appKey, mkReq(), { kind: "product", productCode: "pack", requestId: "expired-but-paid" });
        if (isRestrictedCheckout(paid)) throw new Error("expected snapshot");
        const qPaid = await v2.quote(appKey, paid.checkoutId, mkReq(), { expectedRevision: paid.revision, bindingId: binding.bindingId });
        const cPaid = await v2.confirm(appKey, paid.checkoutId, mkReq(), { expectedRevision: qPaid.revision, quoteId: qPaid.quote!.quoteId });
        const pPaid = await v2.pay(appKey, paid.checkoutId, mkReq(), { expectedRevision: cPaid.revision, preference: "auto" });
        await v2.finish(appKey, paid.checkoutId, mkReq(), { expectedRevision: pPaid.snapshot.revision, paymentId: pPaid.snapshot.order!.payment!.paymentId }, false);
        await db.transaction(manager => manager.update(CommerceCheckout, { sessionId: paid.checkoutId }, { expiresAt: new Date(0).toISOString() }));

        const result = await v2.pruneExpiredUnconfirmedCheckouts(new Date().toISOString());
        expect(result.pruned).toBe(1);

        const prunedRow = await db.read(manager => manager.findOneOrFail(CommerceCheckout, { sessionId: abandoned.checkoutId }));
        expect(prunedRow.quoteId).toBeNull();
        expect(prunedRow.handoff).toBeNull();
        expect(prunedRow.requestKey).toBeTruthy();
        expect(prunedRow.fingerprint).toBeTruthy();

        const paidSnap = await v2.get(appKey, paid.checkoutId, mkReq());
        expect(paidSnap.phase).toBe("paid");
        expect(paidSnap.order?.status).toBe("paid");
        expect(paidSnap.order?.payment?.status).toBe("succeeded");
    });

    it("audit regression: enforces foreign POST re-auth, delegatedConnections, v1 mapped-site resume, atomic pay/handoff, non-mock cancel, and expired order quote projection", async () => {
        await setup({ COMMERCE_MOCK_CHECKOUT: "manual" });
        await seedApp({ checkoutPath: "/checkout", checkoutReturnPath: "/orders/{orderNo}" });
        await channels.createConnection(appKey, {
            connectionId: "mock:conn-a", providerCode: "mock", mode: "mock", accountLabel: "Conn A", salesEnabled: true,
            executionOrigins: [{ origin: primaryOrigin }],
        });
        await channels.createConnection(appKey, {
            connectionId: "mock:conn-b", providerCode: "mock", mode: "mock", accountLabel: "Conn B", salesEnabled: true,
            executionOrigins: [{ origin: primaryOrigin }],
        });
        await catalog.create(appKey, { productCode: "dual", name: "Dual Channel Product" });
        const bindA = await channels.saveBinding(appKey, "dual", {
            connectionId: "mock:conn-a", enabled: true, source: "mosaic", amountMinor: 500, currency: "USD",
        }, "admin");
        const bindB = await channels.saveBinding(appKey, "dual", {
            connectionId: "mock:conn-b", enabled: true, source: "mosaic", amountMinor: 600, currency: "USD",
        }, "admin");
        await catalog.update(appKey, "dual", { status: "active" });

        const siteOrigin = "https://partner.example.com";
        const partnerSite: SiteRequestContext = {
            origin: siteOrigin,
            prefix: "/buy",
            appKey,
            realmKey: buyer.realmKey,
            applicationKey: "client-app",
            clientId: "site-partner-1",
            version: 1,
            resourceKeys: ["mock:conn-a", "mock:conn-b"],
            checkoutKinds: ["product", "draft", "order"],
            checkoutDelegation: { operations: ["pay", "refresh", "complete"], resourceKeys: ["mock:conn-a"] },
            allow: [
                "POST /v2/apps/:appKey/checkouts",
                "GET /v2/apps/:appKey/checkouts/:checkoutId",
                "POST /v2/apps/:appKey/checkouts/:checkoutId/quote",
                "POST /v2/apps/:appKey/checkouts/:checkoutId/confirm",
                "POST /v2/apps/:appKey/checkouts/:checkoutId/handoff",
                "POST /v2/apps/:appKey/checkouts/:checkoutId/pay",
                "POST /v2/apps/:appKey/checkouts/:checkoutId/refresh",
            ],
        };

        let partnerRevoked = false;
        authSpy.mockImplementation(async (_app: any, opts: any) => {
            if (opts.site?.origin === siteOrigin) {
                if (partnerRevoked) throw new Error("Checkout authorization changed");
                if (opts.sourceOperation === "v2_handoff" && opts.connectionId && opts.connectionId !== "mock:conn-a") {
                    throw new Error("Checkout authorization changed");
                }
                return {
                    authorized: true,
                    resourceKeys: ["mock:conn-a", "mock:conn-b"],
                    delegatedOperations: ["pay", "refresh", "complete"],
                    delegatedConnections: ["mock:conn-a"],
                };
            }
            if (opts.site?.origin === "https://legacy-v1.example.com") {
                if (opts.sourceOperation === "v2_handoff") throw new Error("Checkout authorization changed");
                if (opts.sourceOperation === "checkouts" || opts.sourceOperation === "pay") {
                    return { authorized: true, resourceKeys: ["mock:conn-a"] };
                }
                throw new Error("Checkout authorization changed");
            }
            return { authorized: true };
        });
        legacyAuthSpy.mockResolvedValue({ authorized: true, resourceKeys: ["mock:conn-a"] });

        // 1) delegatedConnections enforcement: conn-b is NOT delegated so it must NOT get hosted mode or handoff!
        const startPartner = await v2.create(appKey, mkReq({ site: partnerSite }), {
            kind: "product", productCode: "dual", requestId: "partner-delegation-check",
        });
        if (isRestrictedCheckout(startPartner)) throw new Error("expected snapshot");
        const chA = startPartner.channels!.find(c => c.bindingId === bindA.bindingId)!;
        const chB = startPartner.channels!.find(c => c.bindingId === bindB.bindingId)!;
        expect(chA.available).toBe(true);
        expect(chA.executionModes).toEqual(["hosted"]);
        expect(chB.available).toBe(false);
        expect(chB.executionModes).toBeUndefined();

        // Even if conn-b is quoted directly, handoff must reject with 403 because conn-b is outside delegatedConnections.
        const qB = await v2.quote(appKey, startPartner.checkoutId, mkReq({ site: partnerSite }), {
            expectedRevision: startPartner.revision, bindingId: bindB.bindingId,
        });
        await expect(v2.handoff(appKey, startPartner.checkoutId, mkReq({ site: partnerSite }), {
            expectedRevision: qB.revision,
        })).rejects.toThrow("not delegated");

        // Switch to conn-a, confirm, and handoff to primary; then verify primary POST /checkouts (kind=order) respects delegation AND revocation!
        const qA = await v2.quote(appKey, startPartner.checkoutId, mkReq({ site: partnerSite }), {
            expectedRevision: qB.revision, bindingId: bindA.bindingId,
        });
        const cA = await v2.confirm(appKey, startPartner.checkoutId, mkReq({ site: partnerSite }), {
            expectedRevision: qA.revision, quoteId: qA.quote!.quoteId,
        });
        await v2.handoff(appKey, startPartner.checkoutId, mkReq({ site: partnerSite }), { expectedRevision: cA.revision });

        const primaryResumeViaPost = await v2.create(appKey, mkReq(), { kind: "order", orderNo: cA.order!.orderNo });
        if (isRestrictedCheckout(primaryResumeViaPost)) throw new Error("expected snapshot");
        expect(primaryResumeViaPost.allowedOperations).not.toContain("handoff");
        expect(primaryResumeViaPost.allowedOperations).toContain("pay");

        partnerRevoked = true;
        await expect(v2.create(appKey, mkReq(), { kind: "order", orderNo: cA.order!.orderNo })).rejects.toThrow("authorization");

        // 2) Legacy v1 mapped-site hosted checkout resumes and pays on v2 hosted page via v1 sourceOperation!
        const legacySite: SiteRequestContext = {
            origin: "https://legacy-v1.example.com",
            prefix: "/shop",
            appKey,
            realmKey: buyer.realmKey,
            applicationKey: "client-app",
            clientId: "site-legacy-v1",
            version: 1,
            resourceKeys: ["mock:conn-a"],
            allow: ["POST /v1/apps/:appKey/checkouts", "POST /v1/apps/:appKey/orders/:orderNo/pay"],
        };
        const v1Link = await legacyCheckout.product(appKey, mkReq({ site: legacySite }), {
            productCode: "dual", requestId: "legacy-v1-mapped-resume",
        });
        const v2ResumedV1 = await v2.get(appKey, v1Link.sessionId, mkReq({ method: "GET" }));
        expect(v2ResumedV1.allowedOperations).toContain("quote");
        const qV1 = await v2.quote(appKey, v1Link.sessionId, mkReq(), {
            expectedRevision: v2ResumedV1.revision, bindingId: bindA.bindingId,
        });
        const cV1 = await v2.confirm(appKey, v1Link.sessionId, mkReq(), {
            expectedRevision: qV1.revision, quoteId: qV1.quote!.quoteId,
        });
        const pV1 = await v2.pay(appKey, v1Link.sessionId, mkReq(), {
            expectedRevision: cV1.revision, preference: "auto",
        });
        expect(pV1.action?.type).toBe("mock");

        // 3) Atomic pay(hosted) failure leaves ZERO orphaned handoff, and concurrent pay(same_page) + handoff serialize on revision!
        const atomicStart = await v2.create(appKey, mkReq(), {
            kind: "product", productCode: "dual", requestId: "atomic-hosted-rollback",
        });
        if (isRestrictedCheckout(atomicStart)) throw new Error("expected snapshot");
        const qAtomic = await v2.quote(appKey, atomicStart.checkoutId, mkReq(), {
            expectedRevision: atomicStart.revision, bindingId: bindA.bindingId,
        });
        const cAtomic = await v2.confirm(appKey, atomicStart.checkoutId, mkReq(), {
            expectedRevision: qAtomic.revision, quoteId: qAtomic.quote!.quoteId,
        });
        // Expire the quote so reserve() fails inside transaction — must NOT leave an orphaned handoff or bump revision!
        const savedAtomicQuote = await db.read(manager => manager.findOneOrFail(CommerceQuote, { quoteId: qAtomic.quote!.quoteId }));
        await db.transaction(manager => manager.update(CommerceQuote, { quoteId: savedAtomicQuote.quoteId }, {
            snapshot: { ...savedAtomicQuote.snapshot, expiresAt: new Date(0).toISOString() },
        }));
        // 4) Expired order quote projects retryable=false & omits pay/retry!
        const expiredQuoteSnap = await v2.get(appKey, atomicStart.checkoutId, mkReq({ method: "GET" }));
        expect(expiredQuoteSnap.allowedOperations).not.toContain("pay");
        expect(expiredQuoteSnap.allowedOperations).not.toContain("retry");
        await expect(v2.pay(appKey, atomicStart.checkoutId, mkReq(), {
            expectedRevision: cAtomic.revision, preference: "hosted",
        })).rejects.toThrow();
        const afterFailedHosted = await db.read(manager => manager.findOneOrFail(CommerceCheckout, { sessionId: atomicStart.checkoutId }));
        expect(afterFailedHosted.handoff).toBeNull();
        expect(afterFailedHosted.revision).toBe(cAtomic.revision);

        // Concurrent pay(same_page) vs handoff on same revision: at most one succeeds!
        const raceStart = await v2.create(appKey, mkReq(), {
            kind: "product", productCode: "dual", requestId: "race-pay-vs-handoff",
        });
        if (isRestrictedCheckout(raceStart)) throw new Error("expected snapshot");
        const qRace = await v2.quote(appKey, raceStart.checkoutId, mkReq(), {
            expectedRevision: raceStart.revision, bindingId: bindA.bindingId,
        });
        const cRace = await v2.confirm(appKey, raceStart.checkoutId, mkReq(), {
            expectedRevision: qRace.revision, quoteId: qRace.quote!.quoteId,
        });
        const settledRace = await Promise.allSettled([
            v2.pay(appKey, raceStart.checkoutId, mkReq(), { expectedRevision: cRace.revision, preference: "auto" }),
            v2.handoff(appKey, raceStart.checkoutId, mkReq(), { expectedRevision: cRace.revision }),
        ]);
        expect(settledRace.filter(r => r.status === "fulfilled")).toHaveLength(1);
        expect(settledRace.filter(r => r.status === "rejected")).toHaveLength(1);

        // 5) Non-mock provider with closeCheckout succeeds on v2 cancel (not 404), and review blocks finish!
        let redirectClosed = false;
        redirectProvider.closeCheckout = jest.fn(async (req: PaymentRequest) => {
            redirectClosed = true;
            return { ...req, status: "failed" as const, externalRef: req.externalRef ?? "red_" + req.paymentId };
        });
        (redirectProvider.query as jest.Mock).mockImplementation(async (req: PaymentRequest) => ({
            ...req,
            status: redirectClosed ? "failed" as const : "pending" as const,
            externalRef: req.externalRef ?? "red_" + req.paymentId,
            ...(redirectClosed ? {
                evidence: {
                    externalTransactionId: req.externalRef ?? "red_" + req.paymentId,
                    amountMinor: req.amountMinor,
                    currency: req.currency,
                    state: "failed" as const,
                    providerStatus: "canceled",
                },
            } : {}),
        }));
        await channels.createConnection(appKey, {
            connectionId: "redirect:sandbox", providerCode: "redirectpay", mode: "sandbox", accountLabel: "Redirect Sandbox",
            accountId: "redir-acct-cancel", checkoutOrigin: "https://cashier.vendor.test", salesEnabled: true,
        });
        const customBind = await channels.saveBinding(appKey, "dual", {
            connectionId: "redirect:sandbox", enabled: true, source: "mosaic", amountMinor: 500, currency: "USD",
        }, "admin");
        const customStart = await v2.create(appKey, mkReq(), {
            kind: "product", productCode: "dual", requestId: "non-mock-cancel-check",
        });
        if (isRestrictedCheckout(customStart)) throw new Error("expected snapshot");
        const qCustom = await v2.quote(appKey, customStart.checkoutId, mkReq(), {
            expectedRevision: customStart.revision, bindingId: customBind.bindingId,
        });
        const cCustom = await v2.confirm(appKey, customStart.checkoutId, mkReq(), {
            expectedRevision: qCustom.revision, quoteId: qCustom.quote!.quoteId,
        });
        const pCustom = await v2.pay(appKey, customStart.checkoutId, mkReq(), {
            expectedRevision: cCustom.revision, preference: "auto",
        });
        expect(pCustom.snapshot.allowedOperations).toContain("cancel");
        expect(pCustom.snapshot.allowedOperations).not.toContain("complete");
        const canceledCustom = await v2.finish(appKey, customStart.checkoutId, mkReq(), {
            expectedRevision: pCustom.snapshot.revision, paymentId: pCustom.snapshot.order!.payment!.paymentId,
        }, true);
        expect(canceledCustom.phase).toBe("failed");
        expect(redirectClosed).toBe(true);
    });

    it("final audit regression: covers C1 mapped v1 hosted resume, H1 first-pay replay, H2 redirect pending bind, H3 expired handoff/foreign pay, H4 runtime pruner, M1-M3, and L1", async () => {
        await setup({ COMMERCE_MOCK_CHECKOUT: "manual" });
        await seedApp({ checkoutPath: "/checkout", checkoutReturnPath: "/orders/{orderNo}" });
        await channels.createConnection(appKey, {
            connectionId: "mock:conn-a", providerCode: "mock", mode: "mock", accountLabel: "Conn A", salesEnabled: true,
            executionOrigins: [{ origin: primaryOrigin }],
        });
        await channels.createConnection(appKey, {
            connectionId: "mock:conn-b", providerCode: "mock", mode: "mock", accountLabel: "Conn B", salesEnabled: true,
            executionOrigins: [{ origin: primaryOrigin }],
        });
        await channels.createConnection(appKey, {
            connectionId: "redirect:scoped", providerCode: "redirectpay", mode: "sandbox", accountLabel: "Redirect Scoped",
            accountId: "redir-acct-scoped", checkoutOrigin: "https://cashier.vendor.test",
            executionOrigins: [{ origin: primaryOrigin }], salesEnabled: true,
        });
        await catalog.create(appKey, { productCode: "pack", name: "Starter Pack" });
        const bindA = await channels.saveBinding(appKey, "pack", {
            connectionId: "mock:conn-a", enabled: true, source: "mosaic", amountMinor: 500, currency: "USD",
        }, "admin");
        const bindB = await channels.saveBinding(appKey, "pack", {
            connectionId: "mock:conn-b", enabled: true, source: "mosaic", amountMinor: 600, currency: "USD",
        }, "admin");
        const bindRedirect = await channels.saveBinding(appKey, "pack", {
            connectionId: "redirect:scoped", enabled: true, source: "mosaic", amountMinor: 700, currency: "USD",
        }, "admin");
        await catalog.update(appKey, "pack", { status: "active" });

        const foreignOrigin = "https://shop-sub.example.com";
        const foreignSite: SiteRequestContext = {
            origin: foreignOrigin,
            prefix: "/shop",
            appKey,
            realmKey: buyer.realmKey,
            applicationKey: "client-app",
            clientId: "site-sub-1",
            version: 1,
            resourceKeys: ["mock:conn-a", "mock:conn-b"],
            checkoutKinds: ["product", "draft", "order"],
            checkoutDelegation: { operations: ["quote", "confirm", "pay", "retry", "refresh", "complete", "cancel"], resourceKeys: ["mock:conn-a"] },
            allow: [
                "POST /v2/apps/:appKey/checkouts",
                "GET /v2/apps/:appKey/checkouts/:checkoutId",
                "POST /v2/apps/:appKey/checkouts/:checkoutId/quote",
                "POST /v2/apps/:appKey/checkouts/:checkoutId/confirm",
                "POST /v2/apps/:appKey/checkouts/:checkoutId/handoff",
                "POST /v2/apps/:appKey/checkouts/:checkoutId/pay",
                "POST /v2/apps/:appKey/checkouts/:checkoutId/refresh",
            ],
        };
        let foreignDelegated = ["mock:conn-a"];
        let foreignRevoked = false;
        authSpy.mockImplementation(async (_app: any, opts: any) => {
            if (opts.site?.origin === foreignOrigin) {
                if (foreignRevoked) throw new Error("Checkout authorization changed");
                if (opts.sourceOperation === "v2_handoff" && opts.connectionId && !foreignDelegated.includes(opts.connectionId)) {
                    throw new Error("Checkout authorization changed");
                }
                return {
                    authorized: true,
                    resourceKeys: ["mock:conn-a", "mock:conn-b"],
                    delegatedOperations: ["quote", "confirm", "pay", "retry", "refresh", "complete", "cancel"],
                    delegatedConnections: [...foreignDelegated],
                };
            }
            return { authorized: true };
        });
        legacyAuthSpy.mockResolvedValue({ authorized: true, resourceKeys: ["mock:conn-a"] });

        // C1: Mapped-site legacy v1 hosted pending payment (including pre-fix row lacking mode & executionOrigin) recovers on v2 primary hosted page.
        const legacyMapped = await legacyCheckout.product(appKey, mkReq({ site: foreignSite }), {
            productCode: "pack", requestId: "c1-legacy-mapped-hosted",
        });
        const legacyQuoted = await legacyCheckout.quote(legacyMapped.sessionId, mkReq(), { bindingId: bindA.bindingId });
        await legacyCheckout.confirm(legacyMapped.sessionId, mkReq(), legacyQuoted.quote!.quoteId);
        const legacyOpened = await legacyCheckout.open(legacyMapped.sessionId, mkReq());
        const legacyPaymentId = legacyOpened.order!.payment!.paymentId;
        // Verify new v1 execution() writes mode + executionOrigin, then strip them to simulate a pre-fix historical row.
        const storedBeforeStrip = await db.read(m => m.findOneOrFail(CommercePayment, { paymentId: legacyPaymentId }));
        expect(storedBeforeStrip.checkoutEntry?.mode).toBe("hosted");
        expect(storedBeforeStrip.checkoutEntry?.executionOrigin).toBe(primaryOrigin);
        await db.transaction(m => m.update(CommercePayment, { paymentId: legacyPaymentId }, {
            checkoutEntry: {
                origin: foreignOrigin,
                prefix: "/shop",
                clientId: "site-sub-1",
                checkoutUrl: `${primaryOrigin}/checkout/${legacyMapped.sessionId}`,
                recoveryUrl: `${primaryOrigin}/checkout/${legacyMapped.sessionId}`,
                connectionId: "mock:conn-a",
            },
        }));
        const resumedSnap = await v2.get(appKey, legacyMapped.sessionId, mkReq());
        expect(resumedSnap.allowedOperations).toContain("pay");
        expect(resumedSnap.allowedOperations).toContain("complete");
        const resumedPay = await v2.pay(appKey, legacyMapped.sessionId, mkReq(), {
            expectedRevision: resumedSnap.revision, preference: "auto",
        });
        expect(resumedPay.snapshot.order?.payment?.paymentId).toBe(legacyPaymentId);
        const resumedDone = await v2.finish(appKey, legacyMapped.sessionId, mkReq(), {
            expectedRevision: resumedPay.snapshot.revision, paymentId: legacyPaymentId,
        }, false);
        expect(resumedDone.phase).toBe("paid");
        // L1: Canceling a succeeded payment must throw ConflictException.
        await expect(v2.finish(appKey, legacyMapped.sessionId, mkReq(), {
            expectedRevision: resumedDone.revision, paymentId: legacyPaymentId,
        }, true)).rejects.toThrow("already succeeded");

        // H1: First POST /pay (no retryOf) concurrent / lost-response replay with original expectedRevision succeeds with same paymentId.
        const h1Start = await v2.create(appKey, mkReq(), { kind: "product", productCode: "pack", requestId: "h1-first-pay-replay" });
        if (isRestrictedCheckout(h1Start)) throw new Error("expected snapshot");
        const h1Quote = await v2.quote(appKey, h1Start.checkoutId, mkReq(), { expectedRevision: h1Start.revision, bindingId: bindA.bindingId });
        const h1Confirm = await v2.confirm(appKey, h1Start.checkoutId, mkReq(), { expectedRevision: h1Quote.revision, quoteId: h1Quote.quote!.quoteId });
        const h1Pay1 = await v2.pay(appKey, h1Start.checkoutId, mkReq(), { expectedRevision: h1Confirm.revision, preference: "auto" });
        const h1Pay2 = await v2.pay(appKey, h1Start.checkoutId, mkReq(), { expectedRevision: h1Confirm.revision, preference: "auto" });
        expect(h1Pay2.snapshot.order?.payment?.paymentId).toBe(h1Pay1.snapshot.order?.payment?.paymentId);
        // L1: Cancel then attempt complete on failed payment must throw ConflictException.
        const h1Canceled = await v2.finish(appKey, h1Start.checkoutId, mkReq(), {
            expectedRevision: h1Pay1.snapshot.revision, paymentId: h1Pay1.snapshot.order!.payment!.paymentId,
        }, true);
        expect(h1Canceled.phase).toBe("failed");
        await expect(v2.finish(appKey, h1Start.checkoutId, mkReq(), {
            expectedRevision: h1Canceled.revision, paymentId: h1Pay1.snapshot.order!.payment!.paymentId,
        }, false)).rejects.toThrow("already failed");

        // H2 & M2: External redirect pending attempt stays bound to redirect on repeat pay even with preference:"hosted", and respects executionOrigins.
        const h2Start = await v2.create(appKey, mkReq(), { kind: "product", productCode: "pack", requestId: "h2-redirect-bind" });
        if (isRestrictedCheckout(h2Start)) throw new Error("expected snapshot");
        const h2Quote = await v2.quote(appKey, h2Start.checkoutId, mkReq(), { expectedRevision: h2Start.revision, bindingId: bindRedirect.bindingId });
        const h2Confirm = await v2.confirm(appKey, h2Start.checkoutId, mkReq(), { expectedRevision: h2Quote.revision, quoteId: h2Quote.quote!.quoteId });
        const h2Pay1 = await v2.pay(appKey, h2Start.checkoutId, mkReq(), { expectedRevision: h2Confirm.revision, preference: "auto" });
        expect(h2Pay1.action?.type).toBe("redirect");
        const h2Pay2 = await v2.pay(appKey, h2Start.checkoutId, mkReq(), { expectedRevision: h2Pay1.snapshot.revision, preference: "hosted" });
        expect(h2Pay2.action?.type).toBe("redirect");
        expect(h2Pay2.snapshot.order?.payment?.paymentId).toBe(h2Pay1.snapshot.order?.payment?.paymentId);

        // H3 & M1: Foreign pendingHosted pay re-checks delegation & expired order quote, and handoff rejects expired order quote.
        const h3Start = await v2.create(appKey, mkReq({ site: foreignSite }), { kind: "product", productCode: "pack", requestId: "h3-foreign-hosted" });
        if (isRestrictedCheckout(h3Start)) throw new Error("expected snapshot");
        // M1: Quoting non-delegated conn-b on foreign site hides handoff in allowedOperations.
        const h3QuoteB = await v2.quote(appKey, h3Start.checkoutId, mkReq({ site: foreignSite }), {
            expectedRevision: h3Start.revision, bindingId: bindB.bindingId,
        });
        expect(h3QuoteB.allowedOperations).not.toContain("handoff");
        // Re-quote delegated conn-a, confirm, and pay (degrades to hosted handoff since foreignOrigin not in executionOrigins).
        const h3QuoteA = await v2.quote(appKey, h3Start.checkoutId, mkReq({ site: foreignSite }), {
            expectedRevision: h3QuoteB.revision, bindingId: bindA.bindingId,
        });
        expect(h3QuoteA.allowedOperations).toContain("handoff");
        const h3Confirm = await v2.confirm(appKey, h3Start.checkoutId, mkReq({ site: foreignSite }), {
            expectedRevision: h3QuoteA.revision, quoteId: h3QuoteA.quote!.quoteId,
        });
        const h3PayHosted = await v2.pay(appKey, h3Start.checkoutId, mkReq({ site: foreignSite }), {
            expectedRevision: h3Confirm.revision, preference: "auto",
        });
        expect(h3PayHosted.action?.type).toBe("handoff");
        // Revoke delegated connection -> foreign pendingHosted pay must be rejected with 403!
        foreignDelegated = [];
        await expect(v2.pay(appKey, h3Start.checkoutId, mkReq({ site: foreignSite }), {
            expectedRevision: h3PayHosted.snapshot.revision, preference: "auto",
        })).rejects.toThrow("not delegated");
        foreignDelegated = ["mock:conn-a"];
        // Expire the order's 5-minute quote while session.expiresAt is still valid -> both handoff() and foreign pendingHosted pay() must reject!
        const h3QuoteRow = await db.read(m => m.findOneOrFail(CommerceQuote, { quoteId: h3QuoteA.quote!.quoteId }));
        await db.transaction(m => m.update(CommerceQuote, { quoteId: h3QuoteRow.quoteId }, {
            snapshot: { ...h3QuoteRow.snapshot, expiresAt: new Date(Date.now() - 5_000).toISOString() },
        }));
        await expect(v2.handoff(appKey, h3Start.checkoutId, mkReq({ site: foreignSite }), {
            expectedRevision: h3PayHosted.snapshot.revision,
        })).rejects.toThrow("Quote expired");
        await expect(v2.pay(appKey, h3Start.checkoutId, mkReq({ site: foreignSite }), {
            expectedRevision: h3PayHosted.snapshot.revision, preference: "auto",
        })).rejects.toThrow("Quote expired");

        // M1: Payable order with paused connection projects unavailableReason and omits pay/handoff.
        const m1Start = await v2.create(appKey, mkReq(), { kind: "product", productCode: "pack", requestId: "m1-payable-unavailable" });
        if (isRestrictedCheckout(m1Start)) throw new Error("expected snapshot");
        const m1Quote = await v2.quote(appKey, m1Start.checkoutId, mkReq(), { expectedRevision: m1Start.revision, bindingId: bindB.bindingId });
        const m1Confirm = await v2.confirm(appKey, m1Start.checkoutId, mkReq(), { expectedRevision: m1Quote.revision, quoteId: m1Quote.quote!.quoteId });
        expect(m1Confirm.allowedOperations).toContain("pay");
        await channels.setSalesEnabled(appKey, "mock:conn-b", false);
        const m1Paused = await v2.get(appKey, m1Start.checkoutId, mkReq());
        expect(m1Paused.unavailableReason).toBe("environment_disabled");
        expect(m1Paused.allowedOperations).not.toContain("pay");
        expect(m1Paused.allowedOperations).not.toContain("handoff");
        await channels.setSalesEnabled(appKey, "mock:conn-b", true);

        // M3: Draft re-checks draftAuthorized on resolve() and createOrRecoverDraft() before order creation.
        let draftAllowed = true;
        const draftAuthSpy = jest.spyOn(access, "draftAuthorized").mockImplementation(async () => draftAllowed);
        const draftPrepared = await channels.prepareTransaction(appKey, buyer.realmKey, "svc-partner", true, {
            requestId: randomUUID(),
            userId: buyer.userId,
            productCode: "svc-item",
            name: "Svc Item",
            connectionId: "mock:conn-a",
            pricing: { source: "mosaic", amountMinor: 400, currency: "USD" },
        });
        expect(draftAuthSpy).toBeDefined();
        const draftStart = await v2.create(appKey, mkReq(), { kind: "draft", quoteId: draftPrepared.quoteId });
        if (isRestrictedCheckout(draftStart)) throw new Error("expected snapshot");
        draftAllowed = false;
        await expect(v2.get(appKey, draftStart.checkoutId, mkReq())).rejects.toThrow("authorization changed");
        await expect(v2.create(appKey, mkReq(), { kind: "draft", quoteId: draftPrepared.quoteId })).rejects.toThrow("authorization changed");
        draftAllowed = true;

        // H4: Runtime periodic pruner clears expired unconfirmed quoteId/handoff/checkoutPath automatically.
        const h4Start = await v2.create(appKey, mkReq(), { kind: "product", productCode: "pack", requestId: "h4-runtime-pruner" });
        if (isRestrictedCheckout(h4Start)) throw new Error("expected snapshot");
        const h4Quote = await v2.quote(appKey, h4Start.checkoutId, mkReq(), { expectedRevision: h4Start.revision, bindingId: bindA.bindingId });
        await v2.handoff(appKey, h4Start.checkoutId, mkReq(), { expectedRevision: h4Quote.revision });
        await db.transaction(m => m.update(CommerceCheckout, { sessionId: h4Start.checkoutId }, {
            expiresAt: new Date(Date.now() - 60_000).toISOString(),
        }));
        const prevInterval = process.env.COMMERCE_CHECKOUT_PRUNE_INTERVAL_MS;
        process.env.COMMERCE_CHECKOUT_PRUNE_INTERVAL_MS = "100";
        v2.onModuleInit();
        try {
            let prunedRow: CommerceCheckout | null = null;
            for (let i = 0; i < 30; i++) {
                await new Promise(resolve => setTimeout(resolve, 60));
                prunedRow = await db.read(m => m.findOne(CommerceCheckout, { sessionId: h4Start.checkoutId }));
                if (prunedRow && prunedRow.quoteId === null && prunedRow.handoff === null && prunedRow.source.checkoutPath === null) {
                    break;
                }
            }
            expect(prunedRow?.quoteId).toBeNull();
            expect(prunedRow?.handoff).toBeNull();
            expect(prunedRow?.source.checkoutPath).toBeNull();
            expect(prunedRow?.requestKey).toBeTruthy();
        } finally {
            v2.onModuleDestroy();
            if (prevInterval === undefined) delete process.env.COMMERCE_CHECKOUT_PRUNE_INTERVAL_MS;
            else process.env.COMMERCE_CHECKOUT_PRUNE_INTERVAL_MS = prevInterval;
        }

        // v3 High #1: Mapped-site v1 pay() must NOT downgrade an un-handed-off v2 checkout into originProtocol:"v1".
        const v3DowngradeStart = await v2.create(appKey, mkReq({ site: foreignSite }), {
            kind: "product", productCode: "pack", requestId: "v3-no-v1-downgrade",
        });
        if (isRestrictedCheckout(v3DowngradeStart)) throw new Error("expected snapshot");
        const v3DowngradeQuote = await v2.quote(appKey, v3DowngradeStart.checkoutId, mkReq({ site: foreignSite }), {
            expectedRevision: v3DowngradeStart.revision, bindingId: bindA.bindingId,
        });
        const v3DowngradeConfirm = await v2.confirm(appKey, v3DowngradeStart.checkoutId, mkReq({ site: foreignSite }), {
            expectedRevision: v3DowngradeQuote.revision, quoteId: v3DowngradeQuote.quote!.quoteId,
        });
        await expect(legacyCheckout.pay(appKey, v3DowngradeConfirm.order!.orderNo, mkReq({ site: foreignSite })))
            .rejects.toThrow("unified checkout handoff");

        // v3 High #2: createOrRecoverProduct() must verify grant.resourceKeys before attaching a pre-migration legacy order!
        const preMigReqId = "v3-premig-ungranted-order";
        const preMigQuote = await channels.createQuote(appKey, "pack", buyer, { bindingId: bindB.bindingId });
        const preMigOrder = await orders.create(appKey, buyer, { quoteId: preMigQuote.quoteId, requestId: preMigReqId });
        await db.transaction(m => m.delete(CommerceCheckout, { appKey, orderNo: preMigOrder.orderNo }));
        const limitedForeignSite: SiteRequestContext = {
            ...foreignSite,
            origin: "https://limited.example.com",
            clientId: "site-limited-1",
            resourceKeys: ["mock:conn-a"],
        };
        authSpy.mockImplementation(async (_app: any, opts: any) => {
            if (opts.site?.origin === limitedForeignSite.origin) {
                return {
                    authorized: true,
                    resourceKeys: ["mock:conn-a"],
                    delegatedOperations: ["pay", "refresh"],
                    delegatedConnections: ["mock:conn-a"],
                };
            }
            return { authorized: true };
        });
        await expect(v2.create(appKey, mkReq({ site: limitedForeignSite }), {
            kind: "product", productCode: "pack", requestId: preMigReqId,
        })).rejects.toThrow("outside site grant");
        // Verify the order was NOT attached to the unauthorized site!
        expect(await db.read(m => m.findOne(CommerceCheckout, { appKey, orderRequestHash: orderRequestDigest(preMigReqId) }))).toBeUndefined();

        // v3 Medium #3: handoff() must reject when app.salesEnabled is false.
        await db.transaction(m => m.update(CommerceAppRecord, { appKey }, { salesEnabled: false }));
        const pausedCheckout = await v2.get(appKey, m1Start.checkoutId, mkReq());
        expect(pausedCheckout.allowedOperations).not.toContain("handoff");
        await expect(v2.handoff(appKey, m1Start.checkoutId, mkReq(), {
            expectedRevision: pausedCheckout.revision,
        })).rejects.toThrow("unavailable");
        await db.transaction(m => m.update(CommerceAppRecord, { appKey }, { salesEnabled: true }));
    });
});
