import { commerceMigrations } from "../../database.config";
import { CommerceAdminWorkspace1797382800004 } from "../../migrations/1797382800004-CommerceAdminWorkspace";
import { CommerceProductTypes1797382800014 } from "../../migrations/1797382800014-CommerceProductTypes";
import { PERM_CODE_KEY } from "../../shared/decorators/auth.decorators";
import { CommerceAdminController } from "./commerce.controller";
import { CommerceBuyerSdk } from "@mosaic-base/commerce-web-sdk";
import "reflect-metadata";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Connection, createConnection } from "typeorm";
import { ConfigService } from "@nestjs/config";
import type { OrderVerification, PaymentProvider, PaymentRequest, ProviderPrice, ProviderSubscriptionTransaction } from "@mosaic-base/commerce-contract";
import { OrderEventService } from "../order/services/order-event.service";
import { DatabaseOrderEventSink } from "../order/services/database-order-event.sink";
import { PaymentProviderRegistry } from "../order/services/payment-provider-registry.service";
import { CommerceDatabase } from "./commerce.database";
import { CommerceAccess, CommerceRequest } from "./commerce.access";
import { CommerceCheckoutService } from "./commerce-checkout.service";
import { CommerceCatalogService } from "./commerce-catalog.service";
import { CommerceChannelsService } from "./commerce-channels.service";
import { CommerceDeliveryService } from "./commerce-delivery.service";
import type { CreateProductDto } from "./commerce.dto";
import { CommerceAppRecord, CommerceBillingPeriod, CommerceEvent, CommerceCheckout, CommerceOrder, CommercePayment, CommerceProviderConnection, CommerceProviderNotification, CommerceRefund, CommerceSubscription,
    commerceEntities } from "./commerce.entity";
import { CommerceFulfillmentService } from "./commerce-fulfillment.service";
import { CommerceOrderService } from "./commerce-order.service";
import { CommercePaymentService } from "./commerce-payment.service";
import { CommerceRefundsService } from "./commerce-refunds.service";
import { CommerceRecoveryService } from "./commerce-recovery.service";
import { CommerceNotifications } from "./commerce-notifications";
import { CommerceMockProvider, MockProviderFixture } from "./mock-payment.provider";
import { CommerceSubscriptionService } from "./commerce-subscription.service";
import { PaddlePaymentProvider } from "./paddle-payment.provider";

const buyer = { realmKey: "default-client", userId: "buyer-1" };
const product = { productCode: "test-pack", name: "Sample pack", fulfillmentKey: "sample-receipt" };
const monthly = { ...product, productCode: "monthly", purchaseType: "subscription", billingInterval: "month" } as const;
const externalProduct = { externalProductId: "pro_test", name: "External pack", status: "active" as const };
const externalPrice: ProviderPrice = { externalPriceId: "pri_test", externalProductId: externalProduct.externalProductId,
    name: "EU price", status: "active", amountMinor: 800, currency: "EUR", purchaseType: "one_time",
    billingInterval: null, hasTrial: false };
const supplier: PaymentProvider = {
    mode: "sandbox",
    priceSources: ["provider"],
    getProviderCode: () => "paddle-fixture",
    isAvailable: () => true,
    catalog: {
        listProducts: async () => ({ items: [externalProduct], nextCursor: null }),
        getProduct: async () => externalProduct,
        listPrices: async () => ({ items: [externalPrice], nextCursor: null }),
        getPrice: async () => externalPrice,
    },
    quote: async () => ({ amountMinor: 816, subtotalMinor: 800, taxMinor: 16, currency: "EUR" }),
    pay: async request => ({ ...request, status: "pending" }),
    query: async request => ({ ...request, status: "pending" }),
};

describe("Commerce with a brand-new SQLite database", () => {
    let dir: string;
    let connection: Connection;
    let orders: CommerceOrderService;
    let catalog: CommerceCatalogService;
    let channels: CommerceChannelsService;
    let payments: CommercePaymentService;
    let fulfillment: CommerceFulfillmentService;
    let events: OrderEventService;
    let provider: CommerceMockProvider;
    let paddle: PaddlePaymentProvider;
    let subscriptions: CommerceSubscriptionService;
    let delivery: CommerceDeliveryService;
    let refunds: CommerceRefundsService;
    let notifications: CommerceNotifications;
    let settings: Record<string, string>;
    let database: CommerceDatabase;
    let draftAuthorized: jest.SpyInstance;
    const app = "demo";

    async function connect() {
        connection = await createConnection({ type: "better-sqlite3", database: join(dir, "commerce.sqlite"),
            entities: commerceEntities, migrations: commerceMigrations,
            migrationsRun: true, synchronize: false });
        const db = database = new CommerceDatabase(connection);
        delivery = new CommerceDeliveryService(db, new ConfigService({ NODE_ENV: "test", GATEWAY_CONTEXT_SECRET: "test-cursor-key" }));
        events = new OrderEventService(new DatabaseOrderEventSink(connection.getRepository(CommerceEvent)));
        fulfillment = new CommerceFulfillmentService(db, events);
        provider = new CommerceMockProvider(new ConfigService({ NODE_ENV: "test", COMMERCE_MOCK_ENABLED: "true",
            COMMERCE_MOCK_FIXTURE_DIR: join(dir, "supplier"),
            COMMERCE_MOCK_FAIL_FIRST: "demo/retry-pack", ...settings }));
        paddle = new PaddlePaymentProvider(new ConfigService(settings));
        const registry = new PaymentProviderRegistry([provider, supplier, paddle]);
        registry.onModuleInit();
        refunds = new CommerceRefundsService(db, registry, events);
        channels = new CommerceChannelsService(db, registry);
        const access = new CommerceAccess(new ConfigService());
        jest.spyOn(access, "requireDeliveryService").mockResolvedValue();
        catalog = new CommerceCatalogService(db, access, channels);
        draftAuthorized = jest.spyOn(access, "draftAuthorized").mockResolvedValue(true);
        orders = new CommerceOrderService(db, events, access);
        payments = new CommercePaymentService(db, registry, events, orders, fulfillment, channels);
        notifications = new CommerceNotifications(db, registry, payments, refunds);
        subscriptions = new CommerceSubscriptionService(db, registry, events, fulfillment);
    }

    async function makeMonthly() {
        await createProduct(app, monthly);
        return makeOrder(app, monthly.productCode, "monthly-initial");
    }

    async function setMockPrice(appKey: string, productCode: string, amountMinor: number) {
        return channels.saveBinding(appKey, productCode, { connectionId: `mock:${appKey}`, enabled: true, source: "mosaic",
            amountMinor, currency: "USD" }, "test-admin");
    }

    async function createProduct(appKey: string, input: CreateProductDto, amountMinor = 700) {
        if (input.subscriptionGroup) await catalog.saveGroup(appKey, input.subscriptionGroup, input.subscriptionGroup);
        await catalog.create(appKey, input);
        await setMockPrice(appKey, input.productCode, amountMinor);
        await catalog.update(appKey, input.productCode, { status: "active" });
    }

    async function quote(appKey: string, productCode: string) {
        const [binding] = await channels.bindings(appKey, productCode);
        return channels.createQuote(appKey, productCode, buyer, { bindingId: binding.bindingId });
    }

    async function makeOrder(appKey: string, productCode: string, requestId: string) {
        const offer = await quote(appKey, productCode);
        return orders.create(appKey, buyer, { quoteId: offer.quoteId, requestId });
    }

    function supplierFixture(order: OrderVerification) {
        const hash = createHash("sha256").update(order.payment!.paymentId).digest("hex");
        const path = join(dir, "supplier", hash + ".json");
        return {
            read: (): MockProviderFixture => JSON.parse(readFileSync(path, "utf8")),
            write: (fixture: MockProviderFixture) => writeFileSync(path, JSON.stringify(fixture)),
        };
    }

    function renewalFor(fixture: MockProviderFixture, id: string, startsAt: string, endsAt: string): ProviderSubscriptionTransaction {
        return { ...fixture.initial!, kind: "renewal", externalTransactionId: id, startsAt, endsAt, attempts: [] };
    }

    beforeEach(async () => {
        dir = mkdtempSync(join(tmpdir(), "mosaic-commerce-test-"));
        settings = {};
        await connect();
        for (const appKey of ["demo", "other"]) {
            await channels.createConnection(appKey, { connectionId: `mock:${appKey}`, providerCode: "mock", mode: "mock",
                accountLabel: "Mock account", salesEnabled: true });
        }
    });

    async function configureMock(next: Record<string, string>) {
        settings = next;
        await connection.close();
        await connect();
    }

    const primaryOrigin = "https://shop.example.com";
    function checkoutRequest(site?: CommerceRequest["siteContext"], user = buyer) {
        return { clientUser: user, siteContext: site, method: "POST",
            get: (key: string) => key === "origin" ? (site?.origin ?? primaryOrigin) :
                key === "x-mosaic-portal-origin" ? site?.origin : undefined } as CommerceRequest;
    }

    async function checkoutFixture(withShop = false) {
        await database.transaction(manager => manager.insert(CommerceAppRecord, {
            appKey: app, realmKey: buyer.realmKey, applicationKey: "client-app", publicOrigin: primaryOrigin,
            checkoutPath: "/checkout", ...(withShop ? { shopScope: "shop", shopPath: "/shop" } :
                { checkoutReturnPath: "/billing/{orderNo}" }), adminIds: [], serviceKeys: ["business"],
            locales: ["en"], defaultLocale: "en", currencies: ["USD"], defaultCurrency: "USD", salesEnabled: true, revision: 1,
        }));
        return checkoutService();
    }

    function checkoutService() {
        const access = new CommerceAccess(new ConfigService(), database);
        const authorization = jest.spyOn(access, "authorizeCheckout").mockImplementation(async (_app, session) => ({
            authorized: true, resourceKeys: session.source.site ? ["mock:demo", "second"] : undefined,
            returnUrl: session.orderNo ? (session.source.site?.origin ?? primaryOrigin) + "/billing/" + session.orderNo : undefined,
        }));
        const draft = jest.spyOn(access, "draftAuthorized").mockResolvedValue(true);
        return { checkout: new CommerceCheckoutService(database, access, catalog, channels, orders, payments), authorization, draft };
    }

    it("unified checkout confines selection to the grant and atomically claims one order and one payment", async () => {
        await configureMock({ COMMERCE_MOCK_CHECKOUT: "manual" });
        const { checkout, authorization } = await checkoutFixture(true);
        await createProduct(app, product);
        const [first] = await channels.bindings(app, product.productCode);
        const bind = async (connectionId: string) => {
            await channels.createConnection(app, { connectionId, providerCode: "mock", mode: "mock",
                accountLabel: connectionId, salesEnabled: true });
            return channels.saveBinding(app, product.productCode, { connectionId, enabled: true, source: "mosaic",
                amountMinor: 900, currency: "USD" }, "admin");
        };
        const second = await bind("second"), hidden = await bind("hidden");
        const source = checkoutRequest({ appKey: app, applicationKey: "client-app", realmKey: buyer.realmKey, version: 1,
            origin: "https://books.example", prefix: "/store", clientId: "shop-client", resourceKeys: ["mock:demo", "second"] });
        const input = { productCode: product.productCode, requestId: "books" };
        const link = await checkout.product(app, source, input);
        expect(await checkout.product(app, source, input)).toEqual(link);
        const { sessionId: id } = link;
        const host = checkoutRequest();
        await expect(checkout.view(id, source)).rejects.toThrow("registered host");
        for (const other of [{ ...buyer, userId: "different" }, { ...buyer, realmKey: "different" }]) {
            await expect(checkout.view(id, checkoutRequest(undefined, other))).rejects.toThrow("not found");
        }
        const view = await checkout.view(id, host);
        expect("channels" in view && view.channels.map(channel => channel.bindingId).sort())
            .toEqual([first.bindingId, second.bindingId].sort());
        await expect(checkout.quote(id, host, { bindingId: hidden.bindingId })).rejects.toThrow("outside site grant");
        const previous = (await checkout.quote(id, host, { bindingId: first.bindingId })).quote!;
        const current = (await checkout.quote(id, host, { bindingId: second.bindingId })).quote!;
        expect(current.amountMinor).toBe(900);
        await expect(checkout.confirm(id, host, previous.quoteId)).rejects.toThrow("current checkout quote");
        for (const { quoteId } of [previous, current])
            await expect(orders.create(app, buyer, { quoteId, requestId: randomUUID() })).rejects.toThrow("original checkout");
        expect(await connection.manager.count(CommerceOrder)).toBe(0);
        const [one, two] = await Promise.all([checkout.confirm(id, host, current.quoteId), checkout.confirm(id, host, current.quoteId)]);
        expect(one).toEqual(two);
        expect(await connection.manager.count(CommerceOrder)).toBe(1);
        await expect(checkout.quote(id, host, { bindingId: first.bindingId })).rejects.toThrow("already fixed");
        const pay = jest.spyOn(provider, "pay");
        authorization.mockRejectedValueOnce(new Error("site revoked"));
        await expect(checkout.open(id, host)).rejects.toThrow("site revoked");
        expect(pay).not.toHaveBeenCalled();
        await Promise.all([checkout.open(id, host), checkout.open(id, host)]);
        const { order, action } = await checkout.open(id, host);
        expect(pay).toHaveBeenCalledTimes(1);
        expect(action).toMatchObject({ type: "mock", execution: "manual" });
        expect(await connection.manager.count(CommercePayment)).toBe(1);
        const paymentId = order.payment!.paymentId;
        await expect(payments.checkout(app, order.orderNo, paymentId, buyer)).rejects.toThrow("not found");
        expect(await checkout.finish(id, host, paymentId, false)).toMatchObject({
            order: { status: "paid" }, returnUrl: "https://books.example/billing/" + order.orderNo });
        expect(await checkout.open(id, host)).not.toHaveProperty("action");
        await database.transaction(manager => manager.update(CommerceCheckout, { sessionId: id }, { expiresAt: new Date(0).toISOString() }));
        await expect(checkout.view(id, host)).resolves.toMatchObject({ order: { status: "paid" } });
        await expect(checkout.pay(app, order.orderNo, source)).resolves.toMatchObject({ status: "paid" });
    });

    it("unified checkout provides scoped login hints without exposing the buyer or the order", async () => {
        const { checkout } = await checkoutFixture(true);
        const access = new CommerceAccess(new ConfigService(), database);
        const user = { userId: "client-user", realmKey: "business-realm" };
        await database.transaction(manager => manager.update(CommerceAppRecord, { appKey: app }, {
            realmKey: user.realmKey, applicationKey: "business-app",
        }));
        await createProduct(app, product);
        const host = checkoutRequest(undefined, user);
        const { sessionId } = await checkout.product(app, host, { productCode: product.productCode, requestId: "scoped" });
        expect(await access.checkoutLogin("/checkout", sessionId)).toEqual({ realmKey: user.realmKey, applicationKey: "business-app", appKey: app });
        expect(await access.checkoutLogin("/other", sessionId)).toBeNull();
        await expect(checkout.view(sessionId, checkoutRequest())).rejects.toThrow("not found");
        const [first] = await channels.bindings(app, product.productCode);
        const selected = await checkout.quote(sessionId, host, { bindingId: first.bindingId });
        const expiresAt = new Date(Date.now() + 30_000).toISOString();
        await database.transaction(manager => manager.update(CommerceCheckout, { sessionId }, { expiresAt }));
        const order = await checkout.confirm(sessionId, host, selected.quote!.quoteId);
        expect(order.expiresAt).toBe(selected.quote!.expiresAt);
        await expect(checkout.open(sessionId, host)).resolves.toMatchObject({ order: { status: "paid" } });
    });

    it("unified checkout reserves drafts only for the original service without a Shop", async () => {
        const { checkout, draft } = await checkoutFixture();
        const host = checkoutRequest();
        const prepare = () => channels.prepareTransaction(app, buyer.realmKey, "business", true, {
            requestId: randomUUID(), userId: buyer.userId, productCode: "subscription-credit", name: "Credit",
            connectionId: "mock:demo", pricing: { source: "mosaic", amountMinor: 700, currency: "USD" },
        });
        const { quoteId } = await prepare();
        await expect(checkout.draft(app, quoteId, "other")).rejects.toThrow("not found");
        const link = await checkout.draft(app, quoteId, "business");
        expect(await checkout.draft(app, quoteId, "business")).toEqual(link);
        expect(await checkout.view(link.sessionId, host)).toMatchObject({ quote: { quoteId, amountMinor: 700 } });
        await expect(orders.create(app, buyer, { quoteId, requestId: "transaction:" + quoteId })).rejects.toThrow("original checkout");
        draft.mockResolvedValueOnce(false);
        await expect(checkout.confirm(link.sessionId, host, quoteId)).rejects.toThrow("authorization changed");
        await checkout.confirm(link.sessionId, host, quoteId);
        expect(await checkout.open(link.sessionId, host)).toMatchObject({ order: { status: "paid" } });
        const used = await prepare();
        await orders.create(app, buyer, { quoteId: used.quoteId, requestId: "already-consumed" });
        await expect(checkout.draft(app, used.quoteId, "business")).rejects.toThrow("already used");
    });

    it("unified checkout binds redirect actions to the approved origin and returns to this checkout", async () => {
        const { checkout } = await checkoutFixture(true);
        const host = checkoutRequest();
        const origin = "https://cashier.example";
        await database.transaction(manager => manager.update(CommerceProviderConnection, { appKey: app, connectionId: "mock:demo" },
            { checkoutOrigin: origin }));
        await createProduct(app, product);
        let dest = "https://outside.example";
        const respond = async (request: PaymentRequest) => ({
            ...request, status: "pending" as const, externalRef: "remote:" + request.paymentId,
            checkout: { type: "redirect" as const, url: dest + "/start", origin: dest, paymentId: request.paymentId,
                expiresAt: request.quote!.expiresAt },
        });
        const pay = jest.spyOn(provider, "pay").mockImplementation(respond);
        jest.spyOn(provider, "query").mockImplementation(respond);
        const order = await makeOrder(app, product.productCode, "redirect");
        await checkout.pay(app, order.orderNo, host);
        const { sessionId } = await connection.manager.findOneOrFail(CommerceCheckout, { orderNo: order.orderNo });
        await expect(checkout.open(sessionId, host)).rejects.toThrow("Untrusted provider redirect");
        expect(pay).toHaveBeenCalledWith(expect.objectContaining({ checkoutReturnUrl: primaryOrigin + "/checkout/" + sessionId }));
        dest = origin;
        expect(await checkout.open(sessionId, host)).toMatchObject({
            checkoutPath: "/checkout", action: { type: "redirect", url: origin + "/start" } });
        expect(pay).toHaveBeenCalledTimes(1);
        await database.transaction(manager => manager.update(CommerceAppRecord, { appKey: app }, { checkoutPath: null }));
        await expect(checkout.pay(app, order.orderNo, host)).rejects.toThrow("disabled");
        await expect(checkout.open(sessionId, host)).rejects.toThrow("registration changed");
        expect(pay).toHaveBeenCalledTimes(1);
    });

    it("unified checkout never resubmits an unknown payment and refuses expired links", async () => {
        const { checkout } = await checkoutFixture(true);
        await createProduct(app, product);
        const order = await makeOrder(app, product.productCode, "existing");
        const host = checkoutRequest();
        const pay = jest.spyOn(provider, "pay").mockRejectedValueOnce(new Error("lost submission"));
        const handoff = await checkout.pay(app, order.orderNo, host);
        const id = (await connection.manager.findOneOrFail(CommerceCheckout, { orderNo: order.orderNo })).sessionId;
        expect(handoff).toMatchObject({ checkout: { type: "redirect", url: primaryOrigin + "/checkout/" + id } });
        expect(pay).not.toHaveBeenCalled();
        await expect(checkout.open(id, host)).rejects.toThrow("lost submission");
        expect((await checkout.open(id, host)).order.payment?.paymentId).toEqual(handoff.payment?.paymentId);
        expect(pay).toHaveBeenCalledTimes(1);
        await database.transaction(manager => manager.update(CommerceCheckout, { sessionId: id }, { expiresAt: new Date(0).toISOString() }));
        await expect(checkout.pay(app, order.orderNo, host)).rejects.toThrow("expired");
        await expect(checkout.open(id, host)).rejects.toThrow("expired");
        await expect(checkout.refresh(id, host)).resolves.toMatchObject({ order: { status: "pending" } });
        expect(await connection.manager.count(CommercePayment)).toBe(1);
    });

    it("selects the category default and keeps a product type when moving categories", async () => {
        const field = { key: "legacy_key_" + "x".repeat(49), label: "Details", type: "text" as const,
            localized: false, required: false, public: true };
        expect(Reflect.getMetadata(PERM_CODE_KEY, CommerceAdminController.prototype.saveProductType)).toBe("order-service:application:write");
        expect(Reflect.getMetadata(PERM_CODE_KEY, CommerceAdminController.prototype.createProduct)).toBe("order-service:product:write");
        const base = { expectedRevision: 0, name: "Voucher", fields: [field], subscriptions: false, defaultDeliveryService: "delivery" };
        const voucher = await catalog.saveType(app, "voucher", base);
        const copy = await catalog.saveType(app, "voucher-copy", { ...base, fields: voucher.fields });
        await expect(catalog.saveCategory("other", "vouchers", {
            expectedRevision: 0, name: "Vouchers", fields: [], sortOrder: 0, defaultTypeKey: "voucher",
        })).rejects.toThrow("Product type not found");
        await catalog.saveCategory(app, "vouchers", {
            expectedRevision: 0, name: "Vouchers", fields: [], sortOrder: 0, defaultTypeKey: "voucher",
        });
        await expect(catalog.create(app, { ...product, categoryKey: "vouchers", purchaseType: "subscription" }))
            .rejects.toThrow("does not allow subscriptions");
        const presentation = { shared: { [field.key]: "Booking" }, localized: {} };
        const first = await catalog.create(app, { ...product, categoryKey: "vouchers", presentation });
        expect(first).toMatchObject({ typeKey: "voucher", fulfillmentServiceKey: "delivery" });
        expect((await catalog.create(app, { ...product, productCode: "alternate", typeKey: copy.typeKey,
            categoryKey: "vouchers" })).typeKey).toBe("voucher-copy");
        expect(await catalog.update(app, first.productCode, { categoryKey: null }))
            .toMatchObject({ typeKey: "voucher", presentation });
        await expect(catalog.update(app, first.productCode, { typeKey: "general" }))
            .rejects.toThrow("incompatible");
        await expect(catalog.update(app, first.productCode, { typeKey: "voucher", typeRevision: 2 }))
            .rejects.toThrow("Product type changed");
        await expect(catalog.saveType(app, "voucher", { ...base, expectedRevision: 1, fields: [] }))
            .rejects.toThrow("has references");
        expect(await catalog.update(app, first.productCode, { typeKey: "voucher-copy", typeRevision: 1 }))
            .toMatchObject({ typeKey: "voucher-copy", presentation });
    });

    it("rejects a competing category move based on the same product version", async () => {
        const category = { expectedRevision: 0, sortOrder: 0, fields: [] };
        await catalog.saveCategory(app, "original", { ...category, name: "Original" });
        await catalog.saveCategory(app, "first", { ...category, name: "First" });
        await catalog.saveCategory(app, "second", { ...category, name: "Second" });
        const item = await catalog.create(app, { ...product, categoryKey: "original" });

        const first = catalog.update(app, item.productCode, { categoryKey: "first", expectedVersion: item.version });
        const second = catalog.update(app, item.productCode, { categoryKey: "second", expectedVersion: item.version });
        await Promise.all([
            expect(first).resolves.toMatchObject({ categoryKey: "first", version: item.version + 1 }),
            expect(second).rejects.toThrow("Product changed"),
        ]);
        expect(await catalog.list(app, false, undefined, undefined, undefined, "first"))
            .toMatchObject([{ productCode: item.productCode, version: item.version + 1 }]);
        expect(await catalog.list(app, false, undefined, undefined, undefined, "second")).toEqual([]);
    });

    it("replays and rolls back the legacy category migration while preserving product values", async () => {
        const field = { key: "legacy_key_" + "x".repeat(49), label: "Details", type: "text" as const,
            localized: false, required: false, public: true };
        const category = await catalog.saveCategory(app, "legacy", {
            expectedRevision: 0, sortOrder: 0, name: "Legacy", fields: [field],
        });
        const presentation = { shared: { [field.key]: "Booking" }, localized: {} };
        await createProduct(app, { ...product, categoryKey: category.categoryKey, presentation });
        const before = (await catalog.list(app, true))[0].presentation;
        const runner = connection.createQueryRunner();
        const migration = new CommerceProductTypes1797382800014();
        try {
            await migration.down(runner);
            await migration.up(runner);
            await migration.up(runner);
            expect((await catalog.listTypes(app)).filter(type => type.typeKey === "legacy-legacy")).toHaveLength(1);
            expect((await catalog.list(app, true))[0].presentation).toEqual(before);
            await migration.down(runner);
            const rows = await runner.query("SELECT presentation FROM op_biz_product WHERE category_key = 'legacy'");
            expect(JSON.parse(rows[0].presentation)).toEqual(presentation);
            await migration.up(runner);
            expect((await catalog.list(app, true))[0].presentation).toEqual(before);
        } finally {
            await runner.release();
        }
    });

    it("accepts a published dental voucher from catalog through fulfillment, revision and original-order refund", async () => {
        const service = "dental-delivery";
        const originalFetch = globalThis.fetch;
        let mediaReads = 0;
        let mediaPublished = true;
        let metadataStalled = false;
        let metadataTimeout: string | undefined;
        const queryLog = jest.spyOn(connection.logger, "logQuery");
        globalThis.fetch = (async (_url, options) => {
            mediaReads++;
            if (metadataStalled) {
                const signal = options?.signal;
                if (!signal) throw new Error("Shared metadata fetch needs a timeout");
                return new Promise<Response>((_resolve, reject) => {
                    signal.addEventListener("abort", () => {
                        metadataTimeout = signal.reason.name;
                        reject(signal.reason);
                    }, { once: true });
                });
            }
            return { ok: true, json: async () => ({ data: mediaPublished ? {
                status: "ready", data: { photo: { url: "/api/proxy/file/dental.png", mimeType: "image/png", name: "Dental" } },
            } : { status: "missing" } }) };
        }) as typeof fetch;
        try {
            await database.transaction(manager => manager.insert(CommerceAppRecord, {
                appKey: app, realmKey: buyer.realmKey, publicOrigin: "https://shop.example.com", adminIds: [],
                serviceKeys: [service], locales: ["en", "zh-CN"], defaultLocale: "en", currencies: ["USD"],
                defaultCurrency: "USD", salesEnabled: true, revision: 1,
            }));
            await catalog.saveType(app, "dental", { expectedRevision: 0, name: "Dental", subscriptions: false,
                defaultDeliveryService: service, fields: [
                    { key: "details", type: "richText", label: "Details", public: true, localized: true, required: true },
                    { key: "gallery", type: "gallery", label: "Gallery", public: true, localized: false, required: false },
                ] });
            await catalog.saveCategory(app, "health", { expectedRevision: 0, name: "Health", sortOrder: 0, fields: [], defaultTypeKey: "dental" });
            const code = "dental-voucher";
            const presentation = { shared: { gallery: [{ scope: "shared", group: "dental.assets", field: "photo" }] },
                localized: { en: { details: "<p>One visit</p>" }, "zh-CN": { details: "<p>洁牙一次</p>" } } };
            await catalog.create(app, { productCode: code, name: "Dental voucher", categoryKey: "health", presentation,
                translations: { en: { name: "Dental voucher" }, "zh-CN": { name: "洁牙卡" } } });
            await catalog.replaceExtensions(app, code, { dental: { version: 1, data: { visits: 1 }, buyerFields: ["visits"] } });
            await setMockPrice(app, code, 700);
            const first = await catalog.preview(app, code, "zh-CN");
            const publish = (preview: typeof first) => catalog.update(app, code, { status: "active", expectedVersion: preview.version,
                expectedSalesPlanRevision: preview.salesPlanRevision, categoryRevision: preview.categoryRevision, typeRevision: preview.typeRevision });
            await publish(first);
            const sdk = new CommerceBuyerSdk({
                async get<T>(path: string) {
                    const query = new URL(path, "https://shop.example.com").searchParams;
                    const items = await catalog.list(app, true, undefined, query.get("locale") ?? undefined, undefined, undefined,
                        query.get("view") === "summary", query.get("productCode") ?? undefined);
                    return { code: 200, data: { items } } as T;
                },
                async post() { throw new Error("Unexpected buyer write"); },
            }, app);
            mediaReads = 0;
            queryLog.mockClear();
            const summary = await sdk.listProducts(undefined, "zh-CN", undefined, { summary: true });
            const summaryQueries = queryLog.mock.calls.length;
            queryLog.mockClear();
            await catalog.listPublicCategories(app);
            const categoryQueries = queryLog.mock.calls.length;
            expect(mediaReads).toBe(0);
            expect(summary[0]).toMatchObject({ name: "洁牙卡" });
            queryLog.mockClear();
            const detail = await sdk.getProduct(code, "zh-CN");
            expect(summaryQueries).toBeGreaterThan(0);
            expect(summaryQueries).toBeLessThan(queryLog.mock.calls.length);
            expect(categoryQueries).toBeLessThan(queryLog.mock.calls.length);
            expect(mediaReads).toBe(1);
            expect(detail?.presentation?.rich?.details).toMatchObject({ html: "<p>洁牙一次</p>" });
            expect(JSON.stringify(summary).length).toBeLessThan(JSON.stringify([detail]).length);
            metadataStalled = true;
            const offlineDetail = await sdk.getProduct(code, "zh-CN");
            expect(metadataTimeout).toBe("TimeoutError");
            expect(offlineDetail?.presentation?.rich?.details).toMatchObject({ html: "<p>洁牙一次</p>" });
            expect(offlineDetail?.presentation?.rich).not.toHaveProperty("gallery");
            metadataStalled = false;
            const [binding] = await channels.bindings(app, code);
            const offer = await channels.createQuote(app, code, buyer, { bindingId: binding.bindingId, locale: "zh-CN" });
            const unaccepted = await channels.createQuote(app, code, buyer, { bindingId: binding.bindingId, locale: "zh-CN" });
            const order = await orders.create(app, buyer, { quoteId: offer.quoteId, requestId: "dental-first" });
            expect((await payments.pay(app, order.orderNo, buyer)).status).toBe("paid");
            expect((await delivery.fulfillmentPage(app, service)).items).toContainEqual({ orderNo: order.orderNo, periodId: null, mode: "mock" });
            await fulfillment.report(app, order.orderNo, service, "dental-visit-completed");

            await catalog.update(app, code, { translations: { "zh-CN": { name: "洁牙卡新版" } },
                presentation: { ...presentation, localized: { ...presentation.localized, "zh-CN": { details: "<p>新版介绍</p>" } } } });
            expect((await sdk.getProduct(code, "zh-CN"))?.name).toBe("洁牙卡");
            await expect(publish(first)).rejects.toThrow("Product changed");
            const revised = await catalog.preview(app, code, "zh-CN");
            expect(revised.name).toBe("洁牙卡新版");
            await publish(revised);
            expect((await sdk.getProduct(code, "zh-CN"))?.name).toBe("洁牙卡新版");
            const fromOldQuote = await orders.create(app, buyer, { quoteId: unaccepted.quoteId, requestId: "dental-old-quote" });
            expect(fromOldQuote).toMatchObject({
                amountMinor: 700, currency: "USD",
                quote: { quoteId: unaccepted.quoteId, bindingId: binding.bindingId, bindingVersion: binding.version,
                    connection: { connectionId: `mock:${app}` } },
                product: {
                    name: "洁牙卡", contentRevision: unaccepted.display!.contentRevision,
                    fulfillmentServiceKey: service, purchaseType: "one_time",
                    extensions: { dental: { version: 1, data: { visits: 1 } } },
                },
            });
            expect(await payments.pay(app, fromOldQuote.orderNo, buyer)).toMatchObject({
                status: "paid", payment: { amountMinor: 700, currency: "USD", providerCode: "mock" },
            });
            const handoff = { orderNo: fromOldQuote.orderNo, periodId: null, mode: "mock" };
            expect((await delivery.fulfillmentPage(app, service)).items).toContainEqual(handoff);
            expect((await delivery.fulfillmentPage(app, "other-delivery")).items).not.toContainEqual(handoff);
            const old = await orders.create(app, buyer, { quoteId: offer.quoteId, requestId: "dental-first" });
            expect(old.orderNo).toBe(order.orderNo);
            expect(old.product).toMatchObject({ name: "洁牙卡", locale: "zh-CN", contentRevision: offer.display!.contentRevision,
                extensions: { dental: { data: { visits: 1 } } } });
            mediaPublished = false;
            expect((await sdk.getProduct(code, "zh-CN"))?.presentation?.rich).not.toHaveProperty("gallery");
            const stopQuote = await channels.createQuote(app, code, buyer, { bindingId: binding.bindingId });
            const stale = await catalog.preview(app, code);
            await catalog.update(app, code, { status: "inactive" });
            await expect(publish(stale)).rejects.toThrow("Product changed");
            await expect(orders.create(app, buyer, { quoteId: stopQuote.quoteId, requestId: "after-stop" })).rejects.toThrow("Quote changed");
            await expect(channels.createQuote(app, code, buyer, { bindingId: binding.bindingId })).rejects.toThrow("Channel is not available");
            await catalog.update(app, code, { status: "archived" });
            await expect(catalog.update(app, code, { categoryKey: null })).resolves.toMatchObject({ categoryKey: null });
            const refund = await refunds.request(app, order.orderNo, "operator", {
                requestId: randomUUID(), amountMinor: 200, reason: "Dental voucher partial refund",
            });
            expect(refund).toMatchObject({ amountMinor: 200, currency: "USD", status: "approved" });
            expect((await delivery.refundPage(app, service)).items).toContainEqual(expect.objectContaining({
                orderNo: order.orderNo, refundId: refund.refundId, amountMinor: 200,
            }));
            console.info("Dental P4 acceptance", { orderNo: order.orderNo, refundId: refund.refundId, fulfillment: "dental-visit-completed" });
        } finally {
            queryLog.mockRestore();
            globalThis.fetch = originalFetch;
        }
    });

    it("includes uncategorized products in the buyer catalog and omits them from category results", async () => {
        await catalog.saveCategory(app, "passes", { expectedRevision: 0, sortOrder: 0, name: "Passes", fields: [] });
        await createProduct(app, { ...product, productCode: "categorized", categoryKey: "passes" });
        await createProduct(app, { ...product, productCode: "uncategorized" });

        expect((await catalog.list(app, true)).map(item => item.productCode)).toEqual(["categorized", "uncategorized"]);
        expect((await catalog.list(app, true, undefined, undefined, undefined, "passes")).map(item => item.productCode)).toEqual(["categorized"]);
        expect(await catalog.list(app, true, undefined, undefined, undefined, undefined, false, "uncategorized"))
            .toMatchObject([{ productCode: "uncategorized", categoryKey: null }]);
    });

    it("rejects an outstanding quote when the competing stop sale commits first", async () => {
        await createProduct(app, product);
        const offer = await quote(app, product.productCode);
        const stopSale = catalog.update(app, product.productCode, { status: "inactive" });
        const createOrder = orders.create(app, buyer, { quoteId: offer.quoteId, requestId: "stop-sale-first" });

        await Promise.all([
            expect(stopSale).resolves.toMatchObject({ status: "inactive" }),
            expect(createOrder).rejects.toMatchObject({ reason: "quote_changed" }),
        ]);
        expect(await connection.getRepository(CommerceOrder).count({ appKey: app })).toBe(0);
    });

    it("preserves one idempotent order when creation commits before the competing stop sale", async () => {
        await createProduct(app, product);
        const offer = await quote(app, product.productCode);
        const unusedOffer = await quote(app, product.productCode);
        const input = { quoteId: offer.quoteId, requestId: "create-order-first" };
        const [created, stopped] = await Promise.all([
            orders.create(app, buyer, input),
            catalog.update(app, product.productCode, { status: "inactive" }),
        ]);

        expect(stopped.status).toBe("inactive");
        await expect(orders.create(app, buyer, input)).resolves.toMatchObject({ orderNo: created.orderNo });
        await expect(orders.create(app, buyer, { quoteId: unusedOffer.quoteId, requestId: "new-purchase-after-stop" }))
            .rejects.toMatchObject({ reason: "quote_changed" });
        await expect(payments.pay(app, created.orderNo, buyer)).rejects.toThrow("Accepted quote is no longer available");
        expect((await orders.get(app, created.orderNo, buyer)).payments).toEqual([]);
        expect(await connection.getRepository(CommerceOrder).count({ appKey: app })).toBe(1);
    });

    it("purchases and refunds a categorized product after archiving and removing its category", async () => {
        const category = await catalog.saveCategory(app, "passes", {
            expectedRevision: 0, sortOrder: 0, name: "Passes",
            fields: [{ key: "instructions", type: "text", label: "Instructions", localized: false, required: true, public: true }],
        });
        const input = { ...product, categoryKey: "passes", categoryRevision: category.revision,
            presentation: { shared: { instructions: "Book ahead" }, localized: {} } };
        await expect(catalog.create("other", input)).rejects.toThrow("Product category not found");
        await createProduct(app, input);
        expect(await catalog.list(app, true, undefined, undefined, undefined, "passes")).toMatchObject([
            { presentation: { data: { instructions: "Book ahead" }, fieldLocales: {} } },
        ]);
        const order = await makeOrder(app, product.productCode, "categorized-purchase");
        expect((await payments.pay(app, order.orderNo, buyer)).status).toBe("paid");
        const old = await quote(app, product.productCode);
        await catalog.update(app, product.productCode, { status: "archived" });
        await expect(orders.create(app, buyer, { quoteId: old.quoteId, requestId: "after-archive" })).rejects.toThrow("Quote changed");
        await expect(catalog.deleteCategory(app, "passes", category.revision)).rejects.toThrow("still has references");
        await catalog.update(app, product.productCode, { categoryKey: null });
        await catalog.deleteCategory(app, "passes", category.revision);
        await expect(refunds.request(app, order.orderNo, "operator", {
            requestId: randomUUID(), amountMinor: 200, reason: "Partial refund after archival",
        })).resolves.toMatchObject({ status: "approved", currency: "USD", amountMinor: 200 });
    });

    it("protects existing private values when a live category changes visibility", async () => {
        await database.transaction(manager => manager.insert(CommerceAppRecord, {
            appKey: app, realmKey: buyer.realmKey, publicOrigin: "https://shop.example.com",
            adminIds: [], serviceKeys: [], locales: ["en", "zh-CN"], defaultLocale: "en", currencies: ["USD"],
            defaultCurrency: "USD", salesEnabled: true, revision: 1,
        }));
        const fields = ["internal_cost", "translation"].map(key => ({
            key, label: key, type: "text" as const, localized: key === "translation", required: false, public: false,
        }));
        const input = { name: "Privacy", sortOrder: 0, fields, expectedRevision: 0 };
        const category = await catalog.saveCategory(app, "privacy", input);
        const presentation = { shared: { internal_cost: "private" }, localized: { "zh-CN": { translation: "内部" } } };
        await createProduct(app, { ...product, categoryKey: "privacy", categoryRevision: category.revision, presentation });
        for (const field of fields) {
            const changed = fields.map(item => ({ ...item, public: item.key === field.key }));
            await expect(catalog.saveCategory(app, "privacy", { ...input, fields: changed, expectedRevision: 1 }))
                .rejects.toThrow("still has references");
        }
        await expect(catalog.saveCategory(app, "privacy", { ...input, fields: [], expectedRevision: 1 }))
            .rejects.toThrow("still has references");
        const sdk = new CommerceBuyerSdk({
            async get<T>() {
                return { code: 200, data: { items: await catalog.list(app, true, undefined, "zh-CN") } } as T;
            },
            async post() { throw new Error("Unexpected buyer write"); },
        }, app);
        expect((await sdk.listProducts(undefined, "zh-CN"))[0].presentation)
            .toEqual({ data: {}, labels: {}, fieldLocales: {} });
        expect(await catalog.listCategories(app)).toEqual([category]);
        expect((await catalog.list(app, false))[0].presentation).toEqual(presentation);
        expect((await catalog.list(app, true, undefined, "zh-CN"))[0].presentation)
            .toEqual({ data: {}, labels: {}, fieldLocales: {} });
    });

    it("previews a saved draft with buyer-visible fields and rejects an outdated product edit", async () => {
        const category = await catalog.saveCategory(app, "preview", {
            expectedRevision: 0, sortOrder: 0, name: "Preview",
            fields: [
                { key: "usage", type: "text", label: "Usage", localized: false, required: false, public: true },
                { key: "note", type: "text", label: "Note", localized: false, required: false, public: false },
            ],
        });
        const item = await catalog.create(app, { ...product, categoryKey: category.categoryKey, categoryRevision: category.revision,
            translations: { "zh-CN": { name: "测试商品" } },
            presentation: { shared: { usage: "Public label", note: "Private text" }, localized: {} },
        });
        await setMockPrice(app, item.productCode, 700);
        expect(await catalog.list(app, true)).toHaveLength(0);
        await expect(catalog.preview(app, item.productCode, "zh-CN")).resolves.toMatchObject({
            status: "draft", name: "测试商品", presentation: { data: { usage: "Public label" }, labels: { usage: "Usage" } },
            channels: [{ price: { currency: "USD", amountMinor: 700 } }],
        });
        const preview = await catalog.preview(app, item.productCode);
        expect(preview.presentation?.data).not.toHaveProperty("note");
        expect(preview).not.toHaveProperty("fulfillmentServiceKey");
        await expect(catalog.preview("other", item.productCode)).rejects.toThrow("Product not found");
        await setMockPrice(app, item.productCode, 800);
        await expect(catalog.update(app, item.productCode, { status: "active",
            expectedSalesPlanRevision: preview.salesPlanRevision })).rejects.toThrow("Sales plans changed");
        await catalog.update(app, item.productCode, { expectedVersion: preview.version, name: "Concurrent edit" });
        await expect(catalog.update(app, item.productCode, { expectedVersion: preview.version, categoryKey: null }))
            .rejects.toThrow("Product changed");
        await expect(catalog.update(app, item.productCode, { expectedVersion: preview.version, status: "active" }))
            .rejects.toThrow("Product changed");
        expect((await catalog.list(app, false, undefined, undefined, "draft"))[0])
            .toMatchObject({ name: "Concurrent edit", categoryKey: "preview" });
    });

    it("sanitizes translated product details and projects ordered, currently public gallery images", async () => {
        const photo = (key: string) => ({ url: "/api/proxy/file/" + key + ".png", mimeType: "image/png", name: key });
        const ref = (field: string) => ({ scope: "shared", group: "store.images", field });
        const hidden = new Set(["private"]);
        const originalFetch = globalThis.fetch;
        globalThis.fetch = (async (url: unknown) => {
            const request = new URL(String(url));
            expect(request.pathname).toContain("/public/content/metadata/groups/store.images");
            const key = request.searchParams.get("field")!;
            return { ok: true, json: async () => ({ data: hidden.has(key)
                ? { status: "missing" } : { status: "ready", data: { [key]: photo(key) } } }) };
        }) as typeof globalThis.fetch;
        try {
            await database.transaction(manager => manager.insert(CommerceAppRecord, {
                appKey: app, realmKey: buyer.realmKey, publicOrigin: "https://shop.example.com",
                adminIds: [], serviceKeys: [], locales: ["en", "zh-CN"], defaultLocale: "en", currencies: ["USD"],
                defaultCurrency: "USD", salesEnabled: true, revision: 1,
            }));
            const category = await catalog.saveCategory(app, "illustrated", {
                name: "Illustrated", expectedRevision: 0, sortOrder: 0, fields: [
                    { key: "details", type: "richText", label: "Details", localized: true, required: true, public: true },
                    { key: "gallery", type: "gallery", label: "Gallery", localized: false, required: true, public: true },
                ],
            });
            const base = { ...product, categoryKey: category.categoryKey, categoryRevision: category.revision };
            const html = '<p><strong>Booking</strong> <a href="ftp://example.com/guide">Guide</a></p><img src="/unverified.png" />';
            const presentation = { shared: { gallery: [ref("second"), ref("first")] }, localized: { en: { details: html } } };
            for (const invalid of [[ref("private")], [{ ...ref("first"), scope: "app:other" }], [ref("first"), ref("first")]]) {
                await expect(catalog.create(app, { ...base, presentation: { ...presentation, shared: { gallery: invalid } } }))
                    .rejects.toThrow("Invalid or unavailable category field gallery");
            }
            await createProduct(app, { ...base, presentation });
            const expectedHtml = '<p><strong>Booking</strong> <a rel="noopener noreferrer">Guide</a></p>';
            expect((await catalog.preview(app, product.productCode, "zh-CN")).presentation).toMatchObject({
                rich: { details: { kind: "richText", html: expectedHtml }, gallery: { kind: "gallery", images: [photo("second"), photo("first")] } },
                fieldLocales: { details: "en" },
            });
            expect((await catalog.list(app, false))[0].presentation).toMatchObject({ localized: { en: { details: expectedHtml } } });
            const sdk = new CommerceBuyerSdk({
                async get<T>() {
                    return { code: 200, data: { items: await catalog.list(app, true, undefined, "zh-CN") } } as T;
                },
                async post() { throw new Error("Unexpected buyer write"); },
            }, app);
            hidden.add("second");
            expect((await sdk.listProducts(undefined, "zh-CN"))[0].presentation).toMatchObject({
                rich: { details: { kind: "richText", html: expectedHtml }, gallery: { kind: "gallery", images: [photo("first")] } },
            });
            hidden.add("first");
            expect((await sdk.listProducts(undefined, "zh-CN"))[0].presentation?.rich).not.toHaveProperty("gallery");
        } finally {
            globalThis.fetch = originalFetch;
        }
    });

    it("resolves current public metadata for categorized products and omits withdrawn values", async () => {
        let published = true;
        const originalFetch = globalThis.fetch;
        globalThis.fetch = (async (url: unknown) => {
            expect(String(url)).toContain("/public/content/metadata/groups/brand.copy?field=intro");
            const locale = new URL(String(url)).searchParams.get("locale");
            if (locale === "en") return { ok: false, status: 400 };
            const translated = locale === "zh-CN";
            return { ok: true, json: async () => ({ data: published
                ? { status: "ready", data: { intro: translated ? "品牌介绍" : "Brand introduction" },
                    fieldLocales: { intro: translated ? "zh-CN" : "en-US" } }
                : { status: "missing" },
            }) };
        }) as typeof globalThis.fetch;
        try {
            const category = await catalog.saveCategory(app, "brand", {
                expectedRevision: 0, sortOrder: 0, name: "Brand",
                fields: [{ key: "intro", type: "text", label: "Introduction", localized: false, required: false, public: true }],
            });
            await createProduct(app, { ...product, categoryKey: category.categoryKey, categoryRevision: category.revision,
                presentation: { shared: { intro: { scope: "shared", group: "brand.copy", field: "intro" } }, localized: {} } });
            expect((await catalog.list(app, true))[0].presentation).toEqual({
                data: { intro: "Brand introduction" }, fieldLocales: { intro: "en-US" }, labels: { intro: "Introduction" },
            });
            expect((await catalog.list(app, true, undefined, "zh-CN"))[0].presentation).toMatchObject({
                data: { intro: "品牌介绍" }, fieldLocales: { intro: "zh-CN" },
            });
            published = false;
            expect((await catalog.list(app, true))[0].presentation).toEqual({ data: {}, fieldLocales: {}, labels: {} });
            await expect(catalog.update(app, product.productCode, { presentation: {
                shared: { intro: { scope: "app:other", group: "brand", field: "intro" } }, localized: {},
            } })).rejects.toThrow("Invalid or unavailable category field");
            published = true;
            const hidden = await catalog.saveCategory(app, "brand", {
                ...category, expectedRevision: category.revision,
                fields: category.fields.map(field => ({ ...field, public: false })),
            });
            await expect(catalog.saveCategory(app, "brand", {
                ...category, expectedRevision: hidden.revision,
            })).rejects.toThrow("still has references");
            expect((await catalog.list(app, true))[0].presentation).toEqual({ data: {}, fieldLocales: {}, labels: {} });
        } finally {
            globalThis.fetch = originalFetch;
        }
    });

    it("snapshots product extensions and only projects explicitly public fields to the buyer", async () => {
        await createProduct(app, product);
        const extensions = { dental: { version: 1, data: { visits: 1, privateReference: "business-record" },
            buyerFields: ["visits"] } };
        await catalog.replaceExtensions(app, product.productCode, extensions);
        expect(await catalog.getExtensions(app, product.productCode)).toEqual(extensions);
        await expect(catalog.getExtensions("other", product.productCode)).rejects.toThrow("Product not found");
        expect((await catalog.list(app, true))[0].extensions).toEqual({ dental: { version: 1, data: { visits: 1 } } });
        const order = await makeOrder(app, product.productCode, "extension-snapshot");
        expect(order.product.extensions).toEqual({ dental: { version: 1, data: { visits: 1 } } });

        await catalog.replaceExtensions(app, product.productCode, { dental: { version: 2, data: { visits: 2 } } });
        expect((await orders.get(app, order.orderNo)).product.extensions).toEqual(extensions);
        await expect(catalog.replaceExtensions(app, product.productCode, {
            dental: { version: 2, data: { description: "a".repeat(17_000) } },
        })).rejects.toThrow("Invalid extension payload");
    });

    it("accepts idempotent fulfillment and refund requests only from the assigned business service", async () => {
        const service = "demo-consumer";
        await createProduct(app, { ...product, fulfillmentServiceKey: service });
        const order = await makeOrder(app, product.productCode, "business-fulfillment-receipt");
        await payments.pay(app, order.orderNo, buyer);
        await expect(fulfillment.report(app, order.orderNo, "wrong-service", "voucher-1")).rejects.toThrow("not found");
        const [first, second] = await Promise.all([
            fulfillment.report(app, order.orderNo, service, "voucher-1"),
            fulfillment.report(app, order.orderNo, service, "voucher-1"),
        ]);
        expect(first).toMatchObject({ status: "succeeded", attempts: 1, receipt: "voucher-1" });
        expect(second).toEqual(first);
        await expect(fulfillment.report(app, order.orderNo, service, "voucher-2")).rejects.toThrow("already been recorded");
        const input = { requestId: randomUUID(), amountMinor: 100, reason: "Partial credit" };
        await expect(refunds.request(app, order.orderNo, "wrong-service", input, "wrong-service")).rejects.toThrow("not found");
        const refund = await refunds.request(app, order.orderNo, service, input, service);
        expect(refund).toMatchObject({ status: "approved", amountMinor: 100 });
        expect(await refunds.request(app, order.orderNo, service, input, service)).toEqual(refund);
    });

    it("isolates catalog extension writes by service namespace", async () => {
        await createProduct(app, product);
        const dental = { dental: { version: 1, data: { visits: 1 } } };
        const campaign = { campaign: { version: 1, data: { active: true } } };
        await catalog.replaceExtensions(app, product.productCode, dental, "dental");
        await catalog.replaceExtensions(app, product.productCode, campaign, "campaign");
        await expect(catalog.replaceExtensions(app, product.productCode, dental, "campaign")).rejects.toThrow("own extension namespace");
        expect(await catalog.getExtensions(app, product.productCode)).toEqual({ ...dental, ...campaign });
    });

    it("blocks revoked external drafts at confirmation and payment while retaining paid-order refunds", async () => {
        const service = "demo-consumer";
        const input = {
            requestId: "authorized-draft", userId: buyer.userId, productCode: "external-item", name: "External item",
            connectionId: "mock:demo", pricing: { source: "mosaic" as const, amountMinor: 700, currency: "USD" },
        };
        const prepare = (requestId: string) => channels.prepareTransaction(app, buyer.realmKey, service, true, { ...input, requestId });
        const paidDraft = await prepare("paid-draft");
        const paid = await orders.create(app, buyer, { quoteId: paidDraft.quoteId, requestId: "paid" });
        await payments.pay(app, paid.orderNo, buyer);
        const pendingDraft = await prepare("pending-draft");
        const pending = await orders.create(app, buyer, { quoteId: pendingDraft.quoteId, requestId: "pending" });
        const revoked = await prepare("revoked-draft");

        draftAuthorized.mockResolvedValue(false);
        await expect(orders.create(app, buyer, { quoteId: revoked.quoteId, requestId: "revoked" })).rejects.toThrow("Quote changed");
        await expect(payments.pay(app, pending.orderNo, buyer)).rejects.toThrow("Accepted quote is no longer available");
        expect((await orders.get(app, pending.orderNo)).payments).toEqual([]);
        expect((await orders.get(app, paid.orderNo)).status).toBe("paid");
        await expect(refunds.request(app, paid.orderNo, service, {
            requestId: randomUUID(), amountMinor: 100, reason: "Refund after revocation",
        }, service)).resolves.toMatchObject({ status: "approved" });
    });

    it("confirms an external draft only for its buyer, then reuses payment and refund settlement", async () => {
        const service = "demo-consumer";
        const input = {
            requestId: "dental-order", handoff: true, userId: buyer.userId, productCode: "external-dental", name: "Dental voucher",
            connectionId: "mock:demo", pricing: { source: "mosaic" as const, amountMinor: 700, currency: "USD" },
            orderExtensions: { dental: { version: 1, data: { visits: 1, privateReference: "patient-record" }, buyerFields: ["visits"] } },
        };
        const prepare = (value = input) => channels.prepareTransaction(app, buyer.realmKey, service, true, value);
        await expect(channels.prepareTransaction(app, buyer.realmKey, service, false, input)).rejects.toThrow("pricing grant");
        const draft = await prepare();
        expect(await prepare()).toEqual(draft);
        await expect(prepare({ ...input, name: "different item" })).rejects.toThrow("already used");
        expect((await orders.list(app, {})).items).toHaveLength(0);
        await expect(orders.transactionDraft(app, draft.quoteId, { ...buyer, userId: "different" })).rejects.toThrow("not found");
        const confirm = { quoteId: draft.quoteId, requestId: `transaction:${draft.quoteId}` };
        await expect(orders.create(app, { ...buyer, userId: "different" }, confirm)).rejects.toThrow("not found");
        await expect(orders.create("other", buyer, confirm)).rejects.toThrow("not found");
        expect((await orders.transactionDraft(app, draft.quoteId, buyer)).orderExtensions)
            .toEqual({ dental: { version: 1, data: { visits: 1 } } });
        const order = await orders.create(app, buyer, confirm);
        expect((await orders.create(app, buyer, confirm)).orderNo).toEqual(order.orderNo);
        expect((await orders.get(app, order.orderNo)).extensions).toEqual(input.orderExtensions);
        expect(order.extensions).toEqual({ dental: { version: 1, data: { visits: 1 } } });
        expect((await payments.pay(app, order.orderNo, buyer)).status).toEqual("paid");
        expect((await delivery.fulfillmentPage(app, service)).items).toEqual([
            { orderNo: order.orderNo, periodId: null, mode: "mock" },
        ]);
        await fulfillment.report(app, order.orderNo, service, "dental-voucher-1");
        const refund = await refunds.request(app, order.orderNo, service, {
            requestId: randomUUID(), amountMinor: 200, reason: "Partial refund",
        }, service);
        expect(refund.status).toEqual("approved");
        expect((await delivery.refundPage(app, service)).items[0]).toMatchObject({
            orderNo: order.orderNo, refundId: refund.refundId, amountMinor: 200,
        });
    });

    it("quotes the supplier's price for external purchases and rejects mismatched price terms", async () => {
        const input = {
            requestId: "supplier-priced", userId: buyer.userId, productCode: "provider-item", name: "Provider item",
            connectionId: "mock:demo", billing: { email: "buyer@example.com", countryCode: "US" },
            pricing: { source: "provider" as const, externalProductId: "mock-pack", externalPriceId: "mock-pack-usd" },
        };
        const prepare = (value = input) => channels.prepareTransaction(app, buyer.realmKey, "demo-consumer", false, value);
        await expect(prepare({ ...input, pricing: { ...input.pricing, externalPriceId: "mock-monthly-usd" } }))
            .rejects.toThrow("does not match");
        const draft = await prepare();
        expect((await orders.transactionDraft(app, draft.quoteId, buyer))).toMatchObject({ amountMinor: 700, currency: "USD" });
        await expect(orders.create(app, buyer, { quoteId: draft.quoteId, requestId: "supplier-confirm" }))
            .resolves.toMatchObject({ amountMinor: 700, status: "pending" });
    });

    it("shares one shop scope while keeping the configured default application", async () => {
        const settings = {
            realmKey: buyer.realmKey, publicOrigin: "https://shop.example.com", shopScope: "shop", shopPath: "/shop",
            adminIds: [], serviceKeys: [], locales: ["en"], defaultLocale: "en",
            currencies: ["USD"], defaultCurrency: "USD", salesEnabled: true, revision: 1,
        };
        await database.transaction(async manager => {
            await manager.insert(CommerceAppRecord, { ...settings, appKey: "aaa-market" });
            await manager.insert(CommerceAppRecord, { ...settings, appKey: app });
            await manager.insert(CommerceAppRecord, { ...settings, appKey: "separate", shopScope: "other", shopPath: "/other" });
        });
        const access = new CommerceAccess(new ConfigService({ COMMERCE_SHOP_APP_KEY: app }), database);
        const shop = await access.shopApplications("shop");
        expect(shop.primary?.appKey).toBe(app);
        expect(shop.apps.map(item => item.appKey)).toEqual(["aaa-market", app]);
    });

    it("settles the selected period and excludes parallel plans through the subscription group", async () => {
        await catalog.saveGroup(app, "membership", "Membership");
        await catalog.saveGroup(app, "another", "Another group");
        expect(await catalog.listGroups(app, false)).toEqual([
            { subscriptionGroup: "another", name: "Another group" }, { subscriptionGroup: "membership", name: "Membership" },
        ]);
        expect(await catalog.listGroups(app, true)).toEqual([]);
        await catalog.create(app, { productCode: "member", name: "Membership", purchaseType: "subscription", subscriptionGroup: "membership" });
        const connectionId = "mock:demo";
        await expect(channels.saveBinding(app, "member", { connectionId, enabled: true, source: "mosaic",
            currency: "USD", amountMinor: 700 }, "admin")).rejects.toThrow("billing interval");
        const binding = await channels.saveBinding(app, "member", { connectionId, enabled: true, priceOptions: [
            { priceOptionId: "month", source: "mosaic", currency: "USD", amountMinor: 700, billingInterval: "month" },
            { priceOptionId: "quarter", source: "mosaic", currency: "USD", amountMinor: 1800, billingInterval: "quarter" },
            { priceOptionId: "year", source: "mosaic", currency: "USD", amountMinor: 6000, billingInterval: "year" },
        ] }, "admin");
        await catalog.update(app, "member", { status: "active" });
        expect((await catalog.list(app, true))[0].channels.map(item => item.billingInterval)).toEqual(["month", "quarter", "year"]);
        const offer = (priceOptionId: string) => channels.createQuote(app, "member", buyer, { bindingId: binding.bindingId, priceOptionId });
        const [month, quarter, year] = await Promise.all([offer("month"), offer("quarter"), offer("year")]);
        expect([month.billingInterval, quarter.billingInterval, year.billingInterval]).toEqual(["month", "quarter", "year"]);
        const order = await orders.create(app, buyer, { quoteId: quarter.quoteId, requestId: "first-plan" });
        await expect(orders.create(app, buyer, { quoteId: year.quoteId, requestId: "other-plan" })).rejects.toThrow("this group already exists");
        await expect(catalog.update(app, "member", { subscriptionGroup: "another" })).rejects.toThrow("pending purchase");
        const paid = await payments.pay(app, order.orderNo, buyer);
        expect(paid).toMatchObject({ status: "paid", amountMinor: 1800, product: { billingInterval: "quarter" } });
        expect((await subscriptions.get(app, paid.subscriptionId!)).product.billingInterval).toBe("quarter");
    });

    it("uses the supplier period and requires renewed verification after a supplier changes it", async () => {
        const supplierSubscriptions = {
            connectionId: "paddle-fixture",
            getSubscription: jest.fn(), listRenewals: jest.fn(), cancelAtPeriodEnd: jest.fn(),
        };
        Object.assign(supplier, supplierSubscriptions);
        const lookup = jest.spyOn(supplier.catalog!, "getPrice");
        const vendorPlan: ProviderPrice = { ...externalPrice, purchaseType: "subscription", billingInterval: "quarter" };
        const annual: ProviderPrice = { ...vendorPlan, externalPriceId: "annual", billingInterval: "year" };
        lookup.mockImplementation(async (_connection, priceId) => priceId === annual.externalPriceId ? annual : vendorPlan);
        try {
            const connectionId = "paddle:plan";
            await channels.createConnection(app, { connectionId, providerCode: "paddle-fixture", mode: "sandbox",
                accountLabel: "Paddle fixture", checkoutOrigin: "https://checkout.example.com", salesEnabled: true });
            await catalog.create(app, { productCode: "supplier-plan", name: "Supplier plan", purchaseType: "subscription" });
            const binding = await channels.saveBinding(app, "supplier-plan", { connectionId, enabled: true, priceOptions: [
                { priceOptionId: "supplier-quarter", source: "provider", externalProductId: externalProduct.externalProductId,
                    externalPriceId: vendorPlan.externalPriceId },
                { priceOptionId: "supplier-year", source: "provider", externalProductId: externalProduct.externalProductId,
                    externalPriceId: annual.externalPriceId },
            ] }, "admin");
            expect(binding.priceOptions?.[0].billingInterval).toBe("quarter");
            await catalog.update(app, "supplier-plan", { status: "active" });
            const quote = () => channels.createQuote(app, "supplier-plan", buyer, {
                bindingId: binding.bindingId, priceOptionId: "supplier-quarter", billing: { email: "buyer@example.com", countryCode: "FR" },
            });
            expect(await quote()).toMatchObject({ billingInterval: "quarter", currency: "EUR", amountMinor: 816 });
            lookup.mockImplementation(async (_connection, priceId) =>
                priceId === annual.externalPriceId ? { ...annual, status: "archived" } : vendorPlan);
            expect(await channels.reviewBinding(app, "supplier-plan", connectionId)).toMatchObject({
                available: true,
                options: [
                    { priceOptionId: "supplier-quarter", status: "verified", remote: { price: { billingInterval: "quarter" } } },
                    { priceOptionId: "supplier-year", status: "mismatch", remote: { price: { status: "archived" } } },
                ],
            });
            const [publicProduct] = await catalog.list(app, true);
            expect(publicProduct.channels.map(option => option.priceOptionId)).toEqual(["supplier-quarter"]);
            lookup.mockResolvedValue({ ...vendorPlan, billingInterval: "year" });
            await expect(quote()).rejects.toThrow("does not match the product terms");
            await catalog.update(app, "supplier-plan", { status: "inactive" });
            await expect(catalog.update(app, "supplier-plan", { status: "active" }))
                .rejects.toThrow("at least one verified sales plan");
            lookup.mockImplementation(async (_connection, priceId) => priceId === annual.externalPriceId ? annual : vendorPlan);
            const release = jest.spyOn(channels, "assertSalesRelease").mockRejectedValueOnce(new Error("Stale release"))
                .mockRejectedValueOnce(new Error("Stale release"));
            try {
                await expect(catalog.update(app, "supplier-plan", { status: "active" }))
                    .rejects.toThrow("at least one verified sales plan");
            } finally {
                release.mockRestore();
            }
            await expect(catalog.update(app, "supplier-plan", { status: "active" })).resolves.toMatchObject({ status: "active" });
        } finally {
            lookup.mockRestore();
            for (const key of Object.keys(supplierSubscriptions)) Reflect.deleteProperty(supplier, key);
        }
    });

    it("allows a business to verify and refund its paid order without receiving a handoff", async () => {
        const service = "demo-consumer";
        const draft = await channels.prepareTransaction(app, buyer.realmKey, service, true, {
            requestId: "check-only", userId: buyer.userId, productCode: "external-dental", name: "Dental voucher",
            connectionId: "mock:demo", pricing: { source: "mosaic", amountMinor: 700, currency: "USD" },
        });
        const order = await orders.create(app, buyer, { quoteId: draft.quoteId, requestId: "check-only-order" });
        expect((await payments.pay(app, order.orderNo, buyer)).status).toBe("paid");
        await expect(orders.requireBusinessOrder(app, order.orderNo, service)).resolves.toBeUndefined();
        await expect(orders.requireBusinessOrder(app, order.orderNo, "other-service")).rejects.toThrow("Order not found");
        expect((await delivery.fulfillmentPage(app, service)).items).toEqual([]);
        await expect(fulfillment.report(app, order.orderNo, service, "receipt")).rejects.toThrow("not found");
        await expect(refunds.request(app, order.orderNo, service, { requestId: randomUUID(), amountMinor: 200, reason: "Partial refund" }, service))
            .resolves.toMatchObject({ amountMinor: 200, currency: "USD" });
        expect((await delivery.refundPage(app, service)).items).toEqual([]);
    });

    it("quotes each currency independently and preserves localized order terms through partial refunds", async () => {
        await createProduct(app, { ...product, translations: {
            "zh-CN": { name: "洁牙卡", description: "一次服务" }, en: { name: "Voucher" },
        } });
        const binding = await channels.saveBinding(app, product.productCode, {
            connectionId: "mock:demo", enabled: true, priceOptions: [
                { priceOptionId: "usd", source: "mosaic", amountMinor: 700, currency: "USD" },
                { priceOptionId: "jpy", source: "mosaic", amountMinor: 900, currency: "JPY" },
            ],
        }, "operator");
        expect((await catalog.list(app, true, undefined, "zh-CN"))[0]).toMatchObject({
            name: "洁牙卡", channels: expect.arrayContaining([
                expect.objectContaining({ priceOptionId: "usd", price: { amountMinor: 700, currency: "USD" } }),
                expect.objectContaining({ priceOptionId: "jpy", price: { amountMinor: 900, currency: "JPY" } }),
            ]),
        });
        await expect(channels.createQuote(app, product.productCode, buyer, {
            bindingId: binding.bindingId, priceOptionId: "jpy", currency: "USD",
        })).rejects.toThrow("Requested currency");
        const offer = await channels.createQuote(app, product.productCode, buyer, {
            bindingId: binding.bindingId, priceOptionId: "jpy", locale: "zh-CN",
        });
        const order = await orders.create(app, buyer, { quoteId: offer.quoteId, requestId: "jpy-quote" });
        expect(order).toMatchObject({ amountMinor: 900, currency: "JPY", product: { name: "洁牙卡", locale: "zh-CN" } });
        expect((await payments.pay(app, order.orderNo, buyer)).status).toBe("paid");
        await catalog.update(app, product.productCode, { translations: { "zh-CN": { name: "新译文" } } });
        expect((await orders.get(app, order.orderNo)).product.name).toBe("洁牙卡");
        const result = await refunds.request(app, order.orderNo, "operator", {
            requestId: randomUUID(), amountMinor: 200, reason: "Partial JPY refund",
        });
        expect(result).toMatchObject({ status: "approved", currency: "JPY", amountMinor: 200 });
        expect((await orders.list(app, { currency: "JPY" })).totals).toEqual([{ currency: "JPY", amountMinor: "900", count: 1 }]);
        expect((await orders.list(app, { currency: "USD" })).items).toEqual([]);
    });

    it("pages more than 100 order summaries deterministically and binds the cursor to the application and filters", async () => {
        await createProduct(app, product);
        const first = await makeOrder(app, product.productCode, "page-source");
        const original = await database.read(manager => manager.findOneOrFail(CommerceOrder, first.orderNo));
        const additional = Array.from({ length: 108 }, () => {
            const orderNo = randomUUID();
            return { ...original, orderNo, requestId: orderNo, quoteId: null };
        });
        await database.transaction(manager => manager.insert(CommerceOrder, additional));
        const params = { limit: 17, connectionId: "mock:demo", mode: "mock" as const };
        const observed: string[] = [];
        let cursor: string | undefined;
        do {
            const page = await orders.list(app, { ...params, cursor });
            observed.push(...page.items.map(row => row.orderNo));
            expect(page.items[0]).not.toHaveProperty("payments");
            cursor = page.nextCursor ?? undefined;
        } while (cursor);
        expect(observed).toEqual([original, ...additional].map(row => row.orderNo).sort().reverse());
        expect((await orders.list(app, { orderNo: observed[108] })).items[0].orderNo).toBe(observed[108]);
        const firstPage = await orders.list(app, params);
        await expect(orders.list("other", { ...params, cursor: firstPage.nextCursor! })).rejects.toThrow("cursor");
        await expect(orders.list(app, { ...params, status: "paid", cursor: firstPage.nextCursor! })).rejects.toThrow("cursor");
        await expect(orders.list(app, { connectionId: "mock:other" })).rejects.toThrow("not found");
    });

    it("lists only orders for the buyer and application with a scoped cursor and a private-field-free summary", async () => {
        await createProduct(app, product);
        const first = await makeOrder(app, product.productCode, "buyer-history");
        const original = await database.read(manager => manager.findOneOrFail(CommerceOrder, first.orderNo));
        const later = { ...original, orderNo: randomUUID(), requestId: "second", quoteId: null,
            createdAt: new Date(Date.parse(original.createdAt) + 1).toISOString() };
        const other = [
            { userId: "another-buyer" },
            { realmKey: "other-realm" },
            { appKey: "other-app" },
        ].map(scope => ({ ...later, ...scope, orderNo: randomUUID() }));
        await database.transaction(manager => manager.insert(CommerceOrder, [later, ...other]));

        const page = await orders.listForBuyer(app, buyer, { limit: 1 });
        expect(page.items).toEqual([{ orderNo: later.orderNo, createdAt: later.createdAt, status: later.status,
            name: later.product.name, amountMinor: later.product.amountMinor, currency: later.product.currency }]);
        expect(page.nextCursor).not.toBeNull();
        const next = await orders.listForBuyer(app, buyer, { limit: 1, cursor: page.nextCursor! });
        expect(next.items.map(row => row.orderNo)).toEqual([first.orderNo]);
        expect(next.nextCursor).toBeNull();
        await expect(orders.listForBuyer(app, { ...buyer, userId: "another-buyer" }, { cursor: page.nextCursor! })).rejects.toThrow("cursor");
        await expect(orders.listForBuyer(app, { ...buyer, realmKey: "other-realm" }, { cursor: page.nextCursor! })).rejects.toThrow("cursor");
        await expect(orders.listForBuyer("other-app", buyer, { cursor: page.nextCursor! })).rejects.toThrow("cursor");
    });

    it("requires merchant, checkout, event delivery, transaction lookup and the selected release to enable a dynamic connection", async () => {
        const registry = new PaymentProviderRegistry();
        let checkoutReady = false;
        let eventsReady = true;
        let transactionLookupReady = false;
        let selected = "1.0.0";
        const usdPrice = { ...externalPrice, currency: "USD" };
        const runtime: PaymentProvider = { ...supplier, mode: "mock",
            catalog: { ...supplier.catalog!, getPrice: async () => usdPrice },
            quote: async () => ({ amountMinor: 816, subtotalMinor: 800, taxMinor: 16, currency: "USD" }),
            inspectConnection: async () => ({ accountId: "sandbox-shop", checkoutReady, eventsReady, transactionLookupReady }) };
        jest.spyOn(registry, "forConnection").mockImplementation(connection => connection.capability ? runtime : provider);
        jest.spyOn(registry, "release").mockReturnValue({ selected, loaded: "1.0.0" });
        const workspace = new CommerceChannelsService(database, registry);
        const workspaceCatalog = new CommerceCatalogService(database, new CommerceAccess(new ConfigService()), workspace);
        const connectionId = "check-shop";
        await workspace.createConnection(app, { connectionId, providerCode: "commerce-mock", mode: "mock",
            accountId: "sandbox-shop", accountLabel: "Readiness test", salesEnabled: false,
            capability: { capabilityId: "app.commerce-mock.payment", serviceKey: "commerce-mock", scope: "commerce-mock", contractMajor: 1 } });
        await expect(workspace.setSalesEnabled(app, connectionId, true)).rejects.toThrow("readiness checks failed");
        expect((await workspace.connectionDetails(app, connectionId)).salesCheck?.checks).toContainEqual({ key: "checkout", passed: false });
        checkoutReady = true;
        eventsReady = false;
        expect((await workspace.checkConnection(app, connectionId)).checks).toContainEqual({ key: "events", passed: false });
        eventsReady = true;
        await expect(workspace.setSalesEnabled(app, connectionId, true)).rejects.toThrow("readiness checks failed");
        expect((await workspace.connectionDetails(app, connectionId)).salesCheck?.checks).toContainEqual({ key: "transaction_lookup", passed: false });
        transactionLookupReady = true;
        const enabled = await workspace.setSalesEnabled(app, connectionId, true);
        expect(enabled.salesCheck?.passed).toBe(true);
        expect(await workspace.assertSalesRelease(enabled)).toBeUndefined();
        await createProduct(app, product);
        const supplierChannel = await workspace.saveBinding(app, product.productCode, {
            connectionId, enabled: true, source: "provider",
            externalProductId: externalProduct.externalProductId, externalPriceId: externalPrice.externalPriceId,
        }, "operator");
        const ownChannel = (await channels.bindings(app, product.productCode)).find(item => item.connectionId === "mock:demo")!;
        const buyFromRemainingChannel = async (requestId: string) => {
            const offer = await channels.createQuote(app, product.productCode, buyer, { bindingId: ownChannel.bindingId });
            return orders.create(app, buyer, { quoteId: offer.quoteId, requestId });
        };
        const original = await buyFromRemainingChannel("before-other-channel-pause");
        expect((await workspaceCatalog.list(app, true))[0].channels).toHaveLength(2);
        selected = "1.0.1";
        jest.spyOn(registry, "release").mockReturnValue({ selected, loaded: "1.0.0" });
        await expect(workspace.assertSalesRelease(enabled)).rejects.toThrow("approved release");
        await expect(workspace.setSalesEnabled(app, connectionId, true)).rejects.toThrow("readiness checks failed");
        expect((await workspace.connectionDetails(app, connectionId)).salesEnabled).toBe(false);
        await expect(workspace.createQuote(app, product.productCode, buyer, { bindingId: supplierChannel.bindingId }))
            .rejects.toThrow("not available for new purchases");
        expect((await workspaceCatalog.list(app, true))[0].channels).toHaveLength(1);
        expect((await buyFromRemainingChannel("after-other-channel-pause")).amountMinor).toBe(original.amountMinor);
        expect((await orders.adminDetail(app, original.orderNo)).quote).toEqual(original.quote);
    });

    it("keeps a later pause when an earlier enable or readiness check completes", async () => {
        const registry = new PaymentProviderRegistry();
        const ready = { accountId: "sandbox-shop", checkoutReady: true, eventsReady: true, transactionLookupReady: true };
        const inspectConnection = jest.fn(async () => ready);
        jest.spyOn(registry, "forConnection").mockReturnValue({ ...supplier, mode: "mock", inspectConnection });
        jest.spyOn(registry, "release").mockReturnValue({ selected: "1.0.0", loaded: "1.0.0" });
        const workspace = new CommerceChannelsService(database, registry);
        const connectionId = "pause-during-inspection";
        await workspace.createConnection(app, { connectionId, providerCode: "commerce-mock", mode: "mock",
            accountId: "sandbox-shop", accountLabel: "Pause test", salesEnabled: false,
            capability: { capabilityId: "app.commerce-mock.payment", serviceKey: "commerce-mock", scope: "commerce-mock", contractMajor: 1 } });
        const enabled = await workspace.setSalesEnabled(app, connectionId, true);
        expect(enabled.salesEnabled).toBe(true);
        for (const enable of [true, false]) {
            let started: () => void;
            let finish: () => void;
            const entered = new Promise<void>(resolve => { started = resolve; });
            const waiting = new Promise<void>(resolve => { finish = resolve; });
            inspectConnection.mockImplementationOnce(async () => {
                started();
                await waiting;
                return { ...ready, checkoutReady: enable };
            });
            const result = enable ? workspace.setSalesEnabled(app, connectionId, true) : workspace.checkConnection(app, connectionId);
            const rejected = expect(result).rejects.toThrow(/superseded|Sales changed/);
            await entered;
            const pause = await workspace.setSalesEnabled(app, connectionId, false);
            expect(pause.salesEnabled).toBe(false);
            finish();
            await rejected;
            expect(await workspace.connectionDetails(app, connectionId))
                .toMatchObject({ salesEnabled: false, salesCheck: enabled.salesCheck });
        }
    });

    it("backfills the original connection and environment on a persisted order", async () => {
        await createProduct(app, product);
        const order = await makeOrder(app, product.productCode, "before-admin-workspace");
        const migration = new CommerceAdminWorkspace1797382800004();
        const runner = connection.createQueryRunner();
        try {
            await migration.down(runner);
            await migration.up(runner);
        } finally {
            await runner.release();
        }
        expect(await orders.adminDetail(app, order.orderNo)).toMatchObject({
            orderNo: order.orderNo, connectionId: "mock:demo", mode: "mock", quote: order.quote,
        });
        expect((await orders.list(app, { connectionId: "mock:demo" })).items).toHaveLength(1);
    });

    it("recovers a reserved refund with one supplier refund and one business change when submissions overlap", async () => {
        await createProduct(app, { ...product, fulfillmentServiceKey: "shop" });
        const order = await makeOrder(app, product.productCode, "recover-refund");
        await payments.pay(app, order.orderNo, buyer);
        const input = { requestId: randomUUID(), amountMinor: 500, reason: "Interrupted request" };
        const originalRequest = provider.refunds.request;
        const missing = jest.spyOn(provider.refunds, "request").mockRejectedValueOnce(new Error("Interrupted before sending"));
        const application = await refunds.request(app, order.orderNo, "operator", input);
        expect(application.status).toBe("unknown");
        await expect(refunds.request(app, order.orderNo, "operator", { ...input, requestId: randomUUID(), amountMinor: 201 }))
            .rejects.toThrow("remaining captured payment");
        await refunds.sync(app, order.orderNo);
        expect(missing).toHaveBeenCalledTimes(1);
        await expect(refunds.recover(app, order.orderNo, application.refundId, "stranger")).rejects.toThrow("not found");
        const concurrent = await Promise.all([
            refunds.recover(app, order.orderNo, application.refundId, "shop"),
            refunds.recover(app, order.orderNo, application.refundId, "shop"),
        ]);
        expect(concurrent[0]).toEqual(concurrent[1]);
        expect(concurrent[0]).toMatchObject({ status: "approved", refundId: application.refundId });
        expect((await orders.get(app, order.orderNo)).refunds).toHaveLength(1);
        const rows = await database.read(manager => manager.find(CommerceRefund, { orderNo: order.orderNo }));
        expect(rows).toHaveLength(1);
        expect(rows[0].deliveryPosition).toBe(1);
        const page = await delivery.refundPage(app, "shop");
        expect(page.items.map(item => item.refundId)).toEqual([application.refundId]);
        expect((await delivery.refundPage(app, "shop", page.nextCursor!)).items).toEqual([]);

        missing.mockImplementationOnce(async request => {
            await originalRequest(request);
            throw new Error("Response lost");
        });
        const lost = await refunds.request(app, order.orderNo, "operator", { ...input, requestId: randomUUID(), amountMinor: 200 });
        expect(lost.status).toBe("unknown");
        missing.mockClear();
        await expect(refunds.recover(app, order.orderNo, lost.refundId)).resolves.toMatchObject({ status: "approved" });
        expect(missing).not.toHaveBeenCalled();
    });

    it("opens, restores and completes a manual Mock checkout for the original buyer", async () => {
        await configureMock({ COMMERCE_MOCK_CHECKOUT: "manual" });
        await createProduct(app, product);
        const order = await makeOrder(app, product.productCode, "manual-checkout");
        const pending = await payments.pay(app, order.orderNo, buyer);
        expect(pending).toMatchObject({ status: "pending", checkout: { type: "mock", execution: "manual",
            paymentId: pending.payment!.paymentId, expiresAt: order.quote!.expiresAt } });
        const paymentId = pending.payment!.paymentId;
        await expect(payments.checkout(app, order.orderNo, paymentId, { ...buyer, userId: "wrong" })).rejects.toThrow("Order not found");
        expect((await payments.pay(app, order.orderNo, buyer)).checkout).toEqual(pending.checkout);
        for (const close of [true, false]) {
            await expect(payments.checkout(app, order.orderNo, paymentId, buyer, close, undefined, ["second"]))
                .rejects.toThrow("Connection outside site grant");
        }
        const paid = await payments.checkout(app, order.orderNo, paymentId, buyer, false, undefined, ["mock:demo"]);
        expect(paid).toMatchObject({ status: "paid", verification: "confirmed", receiptEvidence: { state: "captured",
            amountMinor: 700, currency: "USD" }, fulfillment: { receipt: `mock:${order.orderNo}` } });
        await expect(payments.checkout(app, order.orderNo, paymentId, buyer)).resolves.toEqual(paid);
    });

    it("allows readback and closure of a pending checkout after its channel stops selling", async () => {
        await configureMock({ COMMERCE_MOCK_CHECKOUT: "manual" });
        await createProduct(app, product);
        const order = await makeOrder(app, product.productCode, "close-checkout");
        const pending = await payments.pay(app, order.orderNo, buyer);
        const paymentId = pending.payment!.paymentId;
        await channels.setSalesEnabled(app, "mock:demo", false);
        expect((await payments.pay(app, order.orderNo, buyer)).checkout).toBeUndefined();
        await expect(payments.checkout(app, order.orderNo, paymentId, buyer)).rejects.toThrow("no longer available");
        await expect(payments.checkout(app, order.orderNo, paymentId, buyer, true)).resolves.toMatchObject({
            status: "pending", payment: { status: "failed", paymentId }, receiptEvidence: { providerStatus: "canceled" },
        });
    });

    it("accepts Mock local pricing and supplier pricing on separate connections for one product", async () => {
        await createProduct(app, product, 900);
        await channels.createConnection(app, { connectionId: "mock:catalog", providerCode: "mock", mode: "mock",
            accountLabel: "Mock catalog account", salesEnabled: true });
        const [remote] = (await channels.catalog(app, "mock:catalog")).items;
        expect(remote).toMatchObject({ externalProductId: "mock-pack" });
        const binding = await channels.saveBinding(app, product.productCode, { connectionId: "mock:catalog", enabled: true,
            source: "provider", externalProductId: "mock-pack", externalPriceId: "mock-pack-usd" }, "operator");
        const offer = await channels.createQuote(app, product.productCode, buyer, {
            bindingId: binding.bindingId, billing: { email: "test@example.com", countryCode: "US" },
        });
        expect(offer).toMatchObject({ amountMinor: 700, currency: "USD" });
        const order = await orders.create(app, buyer, { quoteId: offer.quoteId, requestId: "mock-supplier-price" });
        expect(await payments.pay(app, order.orderNo, buyer)).toMatchObject({ status: "paid",
            quote: { connection: { connectionId: "mock:catalog" }, pricing: { source: "provider" } } });
        await channels.setSalesEnabled(app, "mock:catalog", false);
        expect((await catalog.list(app, true))[0].channels).toMatchObject([{ price: { amountMinor: 900 } }]);
        await expect(channels.catalog("other", "mock:catalog")).rejects.toThrow("Payment connection not found");
    });

    it("blocks a second order from claiming a previously captured Mock transaction", async () => {
        await createProduct(app, product);
        const first = await makeOrder(app, product.productCode, "claim-first");
        const second = await makeOrder(app, product.productCode, "claim-second");
        const paid = await payments.pay(app, first.orderNo, buyer);
        const externalRef = paid.payment!.externalRef!;
        jest.spyOn(provider, "pay").mockImplementationOnce(async request => ({
            ...request, status: "succeeded", externalRef, evidence: paid.receiptEvidence!,
        }));
        await expect(payments.pay(app, second.orderNo, buyer)).rejects.toThrow("conflicts");
        expect(await orders.get(app, second.orderNo)).toMatchObject({ status: "pending", verification: "review",
            receiptEvidence: null, fulfillment: null });
        expect(await orders.get(app, first.orderNo)).toMatchObject({ status: "paid", payment: { externalRef } });
    });

    it("recovers an automatic Mock capture after losing the provider response", async () => {
        await createProduct(app, product);
        const order = await makeOrder(app, product.productCode, "capture-response-lost");
        const start = provider.pay.bind(provider);
        const first = jest.spyOn(provider, "pay").mockImplementationOnce(async request => {
            await start(request);
            throw new Error("Response interrupted");
        });
        await expect(payments.pay(app, order.orderNo, buyer)).rejects.toThrow("Response interrupted");
        const interrupted = await orders.get(app, order.orderNo, buyer);
        expect(interrupted.status).toBe("pending");
        const restored = await payments.pay(app, order.orderNo, buyer);
        expect(restored).toMatchObject({ status: "paid", payment: { paymentId: interrupted.payment!.paymentId },
            receiptEvidence: { state: "captured" } });
        expect(first).toHaveBeenCalledTimes(1);
    });

    it("uses a signed durable Mock notification to confirm the original order after restart", async () => {
        const secret = "test-mock-webhook-key";
        await configureMock({ COMMERCE_MOCK_CHECKOUT: "manual", COMMERCE_MOCK_WEBHOOK_SECRET: secret });
        await createProduct(app, product);
        const order = await makeOrder(app, product.productCode, "notify-checkout");
        const pending = await payments.pay(app, order.orderNo, buyer);
        const event = { orderNo: order.orderNo, paymentId: pending.payment!.paymentId, kind: "payment", eventId: randomUUID() };
        const fixturePath = join(dir, "supplier", createHash("sha256").update(event.paymentId).digest("hex") + ".json.checkout");
        const { firstPayment } = JSON.parse(readFileSync(fixturePath, "utf8")) as MockProviderFixture;
        const earlierState = await provider.query(firstPayment);
        await provider.completeCheckout(firstPayment);
        const raw = Buffer.from(JSON.stringify(event));
        const timestamp = Math.floor(Date.now() / 1000).toString();
        const scope = JSON.stringify([app, "mock:demo", "mock", timestamp]);
        const signature = timestamp + "." + createHmac("sha256", secret).update(scope).update(raw).digest("hex");
        await expect(notifications.receiveMock(app, "mock:demo", Buffer.concat([raw, Buffer.from(" ")]), signature)).rejects.toThrow("verified");
        await expect(notifications.receiveMock("other", "mock:other", raw, signature)).rejects.toThrow("verified");
        const storage = jest.spyOn(database, "transaction").mockRejectedValueOnce(new Error("Storage unavailable"));
        await expect(notifications.receiveMock(app, "mock:demo", raw, signature)).rejects.toThrow("Storage unavailable");
        storage.mockRestore();
        await Promise.all(Array.from({ length: 2 }, () => notifications.receiveMock(app, "mock:demo", raw, signature)));
        expect(await connection.manager.count(CommerceProviderNotification)).toBe(1);
        expect((await orders.get(app, order.orderNo)).status).toBe("pending");
        await configureMock(settings);
        await notifications.processBatch();
        const paid = await orders.get(app, order.orderNo);
        expect(paid).toMatchObject({ status: "paid", receiptEvidence: { state: "captured" } });
        const late = Buffer.from(JSON.stringify({ ...event, eventId: randomUUID() }));
        const lateSignature = timestamp + "." + createHmac("sha256", secret).update(scope).update(late).digest("hex");
        await configureMock({ COMMERCE_MOCK_WEBHOOK_SECRET: secret });
        jest.spyOn(provider, "query").mockResolvedValueOnce(earlierState);
        await notifications.receiveMock(app, "mock:demo", late, lateSignature);
        await notifications.processBatch();
        expect(await orders.get(app, order.orderNo)).toEqual(paid);
        expect((await orders.audit(app, order.orderNo)).filter(record => record.type === "payment_verified")).toHaveLength(1);
    });

    it("holds an unknown Mock refund and publishes one change after approval", async () => {
        await configureMock({ COMMERCE_MOCK_REFUND_DELAY_MS: "1000" });
        await createProduct(app, { ...product, fulfillmentServiceKey: "demo-consumer" });
        const order = await makeOrder(app, product.productCode, "async-refund");
        await payments.pay(app, order.orderNo, buyer);
        const now = Date.now();
        const clock = jest.spyOn(Date, "now").mockReturnValue(now);
        const submit = provider.refunds.request.bind(provider.refunds);
        const write = jest.spyOn(provider.refunds, "request").mockImplementationOnce(async request => {
            await submit(request);
            throw new Error("Response interrupted");
        });
        try {
            const input = { requestId: randomUUID(), amountMinor: 500, reason: "Acceptance" };
            const refund = await refunds.request(app, order.orderNo, "operator", input);
            expect(refund).toMatchObject({ status: "unknown", externalRefundId: null });
            await expect(refunds.request(app, order.orderNo, "operator", { ...input, requestId: randomUUID() }))
                .rejects.toThrow("remaining captured");
            await refunds.sync(app, order.orderNo);
            expect((await orders.get(app, order.orderNo)).refunds).toMatchObject([{ refundId: refund.refundId, status: "pending_approval" }]);
            expect((await delivery.refundPage(app, "demo-consumer")).items).toEqual([]);
            clock.mockReturnValue(now + 1001);
            await refunds.sync(app, order.orderNo);
            await refunds.sync(app, order.orderNo);
            expect((await delivery.refundPage(app, "demo-consumer")).items).toMatchObject([{ refundId: refund.refundId, amountMinor: 500 }]);
            expect(write).toHaveBeenCalledTimes(1);
        } finally {
            clock.mockRestore();
            write.mockRestore();
        }
    });

    it("retains an authenticated supplier event that arrived before its payment attempt", async () => {
        const connectionId = "mock:demo";
        const providerConnection = { appKey: app, connectionId, accountId: "mock-manual", mode: "mock" as const, providerCode: "mock" };
        await connection.manager.update(CommerceProviderConnection, { appKey: app, connectionId }, { accountId: "mock-manual",
            capability: { serviceKey: "commerce-mock", scope: "commerce-provider-mock", capabilityId: "app.commerce-mock.payment", contractMajor: 1 } });
        const purchase = { kind: "payment" as const, eventId: randomUUID(), externalRef: "mock:early-payment",
            connection: providerConnection, paymentId: randomUUID() };
        const write = jest.spyOn(database, "transaction").mockRejectedValueOnce(new Error("Temporary inbox failure"));
        await expect(notifications.receiveProvider("commerce-mock", purchase)).rejects.toThrow("Temporary inbox failure");
        write.mockRestore();
        await notifications.receiveProvider("commerce-mock", purchase);
        await notifications.receiveProvider("commerce-mock", purchase);
        await notifications.processBatch();
        expect(await connection.manager.find(CommerceProviderNotification)).toEqual([expect.objectContaining({
            eventId: purchase.eventId, attempts: 1, processedAt: null,
        })]);
        expect(await connection.manager.count(CommercePayment)).toBe(0);
    });

    it("releases the reserved balance when the Mock provider rejects the original refund", async () => {
        await configureMock({ COMMERCE_MOCK_REFUND_DELAY_MS: "30000" });
        await createProduct(app, product);
        const order = await makeOrder(app, product.productCode, "rejected-refund");
        await payments.pay(app, order.orderNo, buyer);
        const input = { requestId: randomUUID(), amountMinor: 600, reason: "Acceptance" };
        const pending = await refunds.request(app, order.orderNo, "operator", input);
        const read = jest.spyOn(provider.refunds, "query").mockResolvedValueOnce({ status: "rejected",
            externalTransactionId: (await orders.get(app, order.orderNo)).payment!.externalRef!,
            externalRefundId: pending.externalRefundId!, amountMinor: pending.amountMinor, currency: pending.currency });
        await refunds.sync(app, order.orderNo);
        read.mockRestore();
        await expect(refunds.request(app, order.orderNo, "operator", input)).resolves.toMatchObject({ refundId: pending.refundId, status: "rejected" });
        await expect(refunds.request(app, order.orderNo, "operator", { ...input, requestId: randomUUID(), amountMinor: 700 }))
            .resolves.toMatchObject({ status: "pending_approval", amountMinor: 700 });
    });

    afterEach(async () => {
        if (connection?.isConnected) await connection.close();
        rmSync(dir, { recursive: true, force: true });
    });

    it("isolates the catalog and replays the original purchase after price and status change", async () => {
        await createProduct("demo", product);
        await createProduct("other", product, 899);
        await expect(catalog.create("demo", product)).rejects.toThrow("already exists");
        await expect(catalog.update("demo", product.productCode, { fulfillmentKey: "missing" })).resolves.toMatchObject({ status: "active" });

        const firstQuote = await quote("demo", product.productCode);
        const anotherQuote = await quote("demo", product.productCode);
        const input = { quoteId: firstQuote.quoteId, requestId: "same-purchase" };
        const [a, b] = await Promise.all([orders.create("demo", buyer, input), orders.create("demo", buyer, input)]);
        expect(b.orderNo).toBe(a.orderNo);
        await setMockPrice("demo", product.productCode, 800);
        await catalog.update("demo", product.productCode, { status: "inactive" });
        expect(await catalog.list("demo", true)).toEqual([]);
        expect((await catalog.list("other", true))[0].channels[0].price?.amountMinor).toBe(899);
        expect(await orders.create("demo", buyer, input)).toMatchObject({ orderNo: a.orderNo, amountMinor: 700 });
        await expect(orders.create("demo", buyer, { ...input, quoteId: anotherQuote.quoteId })).rejects.toThrow("different order");
        await expect(orders.create("demo", buyer, { requestId: "new-purchase", quoteId: anotherQuote.quoteId })).rejects.toThrow("Quote changed");
        await catalog.update("demo", product.productCode, { status: "archived" });
        expect(await catalog.list("demo", false, undefined, undefined, "archived")).toHaveLength(1);
        await expect(catalog.update("demo", product.productCode, { status: "inactive" })).rejects.toThrow("Archived products");
        await expect(orders.get("demo", a.orderNo, buyer)).resolves.toMatchObject({ orderNo: a.orderNo });
        await expect(payments.pay("other", a.orderNo, buyer)).rejects.toThrow("Order not found");
        await expect(orders.get("demo", a.orderNo, { ...buyer, userId: "buyer-2" })).rejects.toThrow("Order not found");
    });

    it("uses exactly one supported price source per connection and snapshots two checkout prices for the same product", async () => {
        await createProduct(app, product);
        const connectionId = "paddle:sandbox";
        await channels.createConnection(app, { connectionId, providerCode: "paddle-fixture", mode: "sandbox",
            accountLabel: "Paddle sandbox", checkoutOrigin: "https://checkout.example.com", salesEnabled: true });
        const source = { connectionId, enabled: true, source: "provider" as const, externalProductId: externalProduct.externalProductId,
            externalPriceId: externalPrice.externalPriceId };
        await expect(channels.saveBinding(app, product.productCode, { ...source, amountMinor: 700, currency: "USD" }, "test-admin"))
            .rejects.toThrow("one price source");
        await expect(channels.saveBinding(app, product.productCode, { connectionId, enabled: true,
            source: "mosaic", amountMinor: 700, currency: "USD" }, "test-admin")).rejects.toThrow("does not support");
        const binding = await channels.saveBinding(app, product.productCode, source, "test-admin");
        expect(await channels.saveBinding(app, product.productCode, source, "test-admin")).toMatchObject({
            bindingId: binding.bindingId, version: 2,
        });
        expect(await channels.bindings(app, product.productCode)).toHaveLength(2);
        const local = await makeOrder(app, product.productCode, "local");
        const remote = await channels.createQuote(app, product.productCode, buyer, { bindingId: binding.bindingId,
            billing: { email: "buyer@example.com", countryCode: "FR" } });
        await expect(orders.create("other", buyer, { quoteId: remote.quoteId, requestId: "foreign" })).rejects.toThrow("Quote not found");
        await expect(orders.create(app, { ...buyer, userId: "other" }, { quoteId: remote.quoteId, requestId: "foreign-buyer" }))
            .rejects.toThrow("Quote not found");
        const order = await orders.create(app, buyer, { quoteId: remote.quoteId, requestId: "provider" });
        expect(local).toMatchObject({ amountMinor: 700, currency: "USD", quote: { connection: { connectionId: "mock:demo" } } });
        expect(order).toMatchObject({ amountMinor: 816, currency: "EUR", quote: { amountMinor: 816, taxMinor: 16, connection: { connectionId } } });
        await channels.setSalesEnabled(app, connectionId, false);
        await setMockPrice(app, product.productCode, 999);
        expect(await orders.get(app, local.orderNo)).toMatchObject({ amountMinor: 700, currency: "USD" });
        expect(await orders.get(app, order.orderNo)).toMatchObject({ amountMinor: 816, currency: "EUR" });
        expect((await catalog.list(app, true))[0].channels).toHaveLength(1);
    });

    it("requires a fresh confirmation after a supplier rebinding and isolates unavailable supplier quotes", async () => {
        await createProduct(app, product);
        const connectionId = "paddle:preview";
        await channels.createConnection(app, { connectionId, providerCode: "paddle-fixture", mode: "sandbox",
            accountLabel: "Paddle fixture", checkoutOrigin: "https://checkout.example.com", salesEnabled: true });
        const source = { connectionId, enabled: true, source: "provider" as const, externalProductId: externalProduct.externalProductId,
            externalPriceId: externalPrice.externalPriceId };
        const binding = await channels.saveBinding(app, product.productCode, source, "test-admin");
        const billing = { email: "buyer@example.com", countryCode: "FR" };
        const makeSupplierQuote = () => channels.createQuote(app, product.productCode, buyer, { bindingId: binding.bindingId, billing });
        const preview = (await catalog.list(app, true))[0].channels;
        expect(preview.find(channel => channel.bindingId === binding.bindingId)).toMatchObject({
            price: null, displayPrice: { amountMinor: 800, currency: "EUR" },
        });
        const appRecord = { appKey: app, realmKey: buyer.realmKey, publicOrigin: "https://shop.example.com",
            adminIds: [], serviceKeys: [], locales: ["en"], defaultLocale: "en", currencies: ["USD"],
            defaultCurrency: "USD", salesEnabled: true, revision: 1 };
        await database.transaction(manager => manager.insert(CommerceAppRecord, appRecord));
        const allowed = (await catalog.list(app, true))[0].channels;
        expect(allowed.some(channel => channel.bindingId === binding.bindingId)).toBe(false);
        expect(allowed.some(channel => channel.price?.currency === "USD")).toBe(true);
        await database.transaction(manager => manager.update(CommerceAppRecord, { appKey: app }, { currencies: ["USD", "EUR"] }));
        expect((await catalog.list(app, true))[0].channels.find(channel => channel.bindingId === binding.bindingId))
            .toMatchObject({ displayPrice: { currency: "EUR" } });
        const oldQuote = await makeSupplierQuote();
        expect(oldQuote).toMatchObject({ amountMinor: 816, subtotalMinor: 800, taxMinor: 16, currency: "EUR" });

        const quoteSupplier = jest.spyOn(supplier, "quote").mockResolvedValue({ amountMinor: 918, subtotalMinor: 900, taxMinor: 18, currency: "EUR" });
        const getPrice = jest.spyOn(supplier.catalog!, "getPrice");
        try {
            await channels.saveBinding(app, product.productCode, source, "test-admin");
            await expect(orders.create(app, buyer, { quoteId: oldQuote.quoteId, requestId: "stale" })).rejects.toThrow("Confirm a new quote");
            const current = await makeSupplierQuote();
            const order = await orders.create(app, buyer, { quoteId: current.quoteId, requestId: "confirmed" });
            expect(order).toMatchObject({ amountMinor: 918, currency: "EUR", quote: { taxMinor: 18 } });

            getPrice.mockResolvedValueOnce({ ...externalPrice, status: "archived" });
            await expect(makeSupplierQuote()).rejects.toThrow("Provider price does not match the product terms");
            getPrice.mockRejectedValueOnce(new Error("Catalog unavailable"));
            await expect(makeSupplierQuote()).rejects.toThrow("Catalog unavailable");
            getPrice.mockRejectedValueOnce(new Error("Catalog unavailable"));
            const options = (await catalog.list(app, true))[0].channels;
            expect(options.find(channel => channel.bindingId === binding.bindingId)).toMatchObject({ price: null });
            expect(options.some(channel => channel.price?.amountMinor === 700)).toBe(true);
            await expect(makeOrder(app, product.productCode, "mock-still-available")).resolves.toMatchObject({ amountMinor: 700, currency: "USD" });
            await expect(orders.get(app, order.orderNo)).resolves.toMatchObject({ amountMinor: 918, currency: "EUR" });
        } finally {
            quoteSupplier.mockRestore();
            getPrice.mockRestore();
        }
    });

    it("publishes a refund independently of the original fulfillment and resumes after restart", async () => {
        const serviceKey = "consumer";
        await createProduct(app, { ...product, fulfillmentServiceKey: serviceKey });
        const first = await makeOrder(app, product.productCode, "delivery-first");
        const second = await makeOrder(app, product.productCode, "delivery-second");
        const initialDelivery = await delivery.fulfillmentPage(app, serviceKey);
        const initialRefunds = await delivery.refundPage(app, serviceKey);
        expect(initialDelivery.items).toEqual([]);
        const [paid] = await Promise.all([payments.pay(app, first.orderNo, buyer), payments.pay(app, second.orderNo, buyer)]);
        const delivered = await delivery.fulfillmentPage(app, serviceKey, initialDelivery.nextCursor!);
        expect(delivered.items.map(item => item.orderNo).sort()).toEqual([first.orderNo, second.orderNo].sort());
        expect(paid.fulfillment?.receipt).toBeNull();
        expect(await delivery.fulfillmentPage(app, serviceKey, initialDelivery.nextCursor!)).toEqual(delivered);
        await expect(delivery.refundPage(app, serviceKey, delivered.nextCursor!)).rejects.toThrow("Invalid delivery cursor");
        await expect(delivery.refundPage("other", serviceKey, initialRefunds.nextCursor!)).rejects.toThrow("Invalid delivery cursor");
        await expect(delivery.refundPage(app, "another-service", initialRefunds.nextCursor!)).rejects.toThrow("Invalid delivery cursor");
        const productionConfig = new ConfigService();
        jest.spyOn(productionConfig, "get").mockImplementation(key => key === "NODE_ENV" ? "production" : "test-cursor-key");
        const productionFeed = new CommerceDeliveryService(new CommerceDatabase(connection), productionConfig);
        await expect(productionFeed.refundPage(app, serviceKey, initialRefunds.nextCursor!)).rejects.toThrow("Invalid delivery cursor");

        const evidence = { externalTransactionId: paid.payment!.externalRef!, externalRefundId: "refund-1",
            amountMinor: 200, currency: "USD" };
        const pending = await refunds.recordVerified(app, "mock:demo", paid.orderNo, { ...evidence, status: "pending_approval" });
        await refunds.recordVerified(app, "mock:demo", paid.orderNo, { ...evidence, externalRefundId: "refund-2", status: "rejected" });
        expect((await delivery.refundPage(app, serviceKey, initialRefunds.nextCursor!)).items).toEqual([]);
        await expect(refunds.recordVerified(app, "mock:demo", second.orderNo, { ...evidence, status: "approved" }))
            .rejects.toThrow("original payment");
        const approve = () => refunds.recordVerified(app, "mock:demo", paid.orderNo, { ...evidence, status: "approved" });
        const [approved, repeated] = await Promise.all([approve(), approve()]);
        expect(approved).toEqual(repeated);
        expect(approved.refundId).toBe(pending.refundId);
        await connection.close();
        await connect();
        const changes = await delivery.refundPage(app, serviceKey, initialRefunds.nextCursor!);
        expect(changes.items).toEqual([{ refundId: pending.refundId, orderNo: first.orderNo,
            amountMinor: 200, currency: "USD", mode: "mock", periodId: null }]);
        expect(await delivery.refundPage(app, serviceKey, initialRefunds.nextCursor!)).toEqual(changes);
        expect((await delivery.refundPage(app, serviceKey, changes.nextCursor!)).items).toEqual([]);
        expect((await delivery.fulfillmentPage(app, serviceKey, delivered.nextCursor!)).items).toEqual([]);
        const original = await orders.get(app, first.orderNo, buyer);
        expect(original).toMatchObject({ status: "paid", payment: paid.payment, fulfillment: paid.fulfillment });
        expect(original.refunds).toEqual(expect.arrayContaining([approved]));
    });

    it("serializes Mock refund requests against the original captured balance and keeps the application", async () => {
        await createProduct(app, product);
        const order = await makeOrder(app, product.productCode, "refundable");
        const partial = { requestId: randomUUID(), amountMinor: 500, reason: "Duplicate purchase" };
        const submit = (input = partial) => refunds.request(app, order.orderNo, "test-operator", input);
        await expect(submit()).rejects.toThrow("confirmed order");
        await payments.pay(app, order.orderNo, buyer);
        await channels.setSalesEnabled(app, "mock:demo", false);

        const concurrent = await Promise.allSettled([submit(), submit(), submit({ ...partial, requestId: randomUUID() })]);
        const [approved, repeated, excess] = concurrent;
        expect(approved).toMatchObject({ status: "fulfilled", value: { status: "approved", currency: "USD", amountMinor: 500 } });
        if (approved.status !== "fulfilled") throw approved.reason;
        expect(repeated).toMatchObject({ status: "fulfilled", value: { refundId: approved.value.refundId } });
        await expect(submit()).resolves.toEqual(approved.value);
        expect(excess).toMatchObject({ status: "rejected", reason: { message: "Refund exceeds the remaining captured payment" } });
        await expect(submit({ ...partial, amountMinor: 200 })).rejects.toThrow("different parameters");
        expect(await connection.manager.findOne(CommerceRefund, { requestId: partial.requestId })).toMatchObject({
            requestedBy: "test-operator", reason: partial.reason,
        });
        await expect(submit({ requestId: randomUUID(), amountMinor: 200, reason: "Refund remainder" }))
            .resolves.toMatchObject({ status: "approved", currency: "USD", amountMinor: 200 });
        await expect(submit({ ...partial, requestId: randomUUID(), amountMinor: 1 })).rejects.toThrow("remaining captured payment");
    });

    it.each(["approved", "rejected"] as const)("checks an unlinked refund without resubmitting, then applies %s evidence", async status => {
        await createProduct(app, product, 100);
        const order = await makeOrder(app, product.productCode, "refund-recovery");
        const paid = await payments.pay(app, order.orderNo, buyer);
        const send = jest.spyOn(provider.refunds, "request").mockRejectedValueOnce(new Error("Upstream may have received the refund"));
        const read = jest.spyOn(provider.refunds, "query").mockResolvedValue(undefined);
        const unknown = await refunds.request(app, order.orderNo, "test-operator", {
            requestId: randomUUID(), amountMinor: 60, reason: "Refund recovery fixture",
        });
        const recovery = new CommerceRecoveryService(database, payments, refunds, events);
        const list = () => recovery.list(app, { kind: "refund", mode: "mock", connectionId: "mock:demo" });
        const before = (await list()).items[0];
        expect(before).toMatchObject({ id: unknown.refundId, status: "unknown", amountMinor: 60, startedAt: expect.any(String) });
        expect(before).not.toHaveProperty("requestedBy");
        const recover = () => recovery.checkRefund(app, order.orderNo, unknown.refundId, "reviewer");
        await expect(recover()).resolves.toMatchObject({ finding: "no_match" });
        await expect(recover()).resolves.toMatchObject({ finding: "no_match" });
        expect((await list()).items[0]).toMatchObject({ startedAt: before.startedAt, lastFinding: "no_match", lastCheckedAt: expect.any(String) });
        expect(send).toHaveBeenCalledTimes(1);
        await expect(refunds.request(app, order.orderNo, "test-operator", {
            requestId: randomUUID(), amountMinor: 41, reason: "Should exceed reserved balance",
        })).rejects.toThrow("remaining captured payment");
        await connection.manager.delete(CommerceEvent, { refundId: unknown.refundId, type: "refund_requested" });
        expect((await list()).items[0]).toMatchObject({ startedAt: null, startSource: null });
        expect((await recovery.list(app, { kind: "refund", minAgeMinutes: 0 })).items).toEqual([]);
        read.mockResolvedValue({ externalTransactionId: paid.payment.externalRef, externalRefundId: "external-adjustment",
            amountMinor: 60, currency: "USD", status });
        await expect(recover()).resolves.toMatchObject({ finding: status === "approved" ? "confirmed" : "failed" });
        await expect(recover()).resolves.toMatchObject({ refund: { refundId: unknown.refundId, status } });
        expect((await list()).items).toEqual([]);
        expect(send).toHaveBeenCalledTimes(1);
        expect((await orders.audit(app, order.orderNo)).filter(event => event.type === "refund_manual_check")).toEqual(
            expect.arrayContaining([expect.objectContaining({ refundId: unknown.refundId, actorId: "reviewer", reason: "no_match" })]));
        read.mockRestore();
        await expect(refunds.request(app, order.orderNo, "test-operator", {
            requestId: randomUUID(), amountMinor: status === "approved" ? 40 : 100, reason: "Remaining balance",
        })).resolves.toMatchObject({ status: "approved" });
    });

    it("keeps an unknown supplier payment on its original attempt even after the channel is paused", async () => {
        await createProduct(app, product);
        const connectionId = "paddle:unknown";
        await channels.createConnection(app, { connectionId, providerCode: "paddle-fixture", mode: "sandbox",
            accountLabel: "Paddle sandbox", checkoutOrigin: "https://checkout.example.com", salesEnabled: true });
        const binding = await channels.saveBinding(app, product.productCode, { connectionId, source: "provider", enabled: true,
            externalProductId: externalProduct.externalProductId, externalPriceId: externalPrice.externalPriceId }, "test-admin");
        const quote = await channels.createQuote(app, product.productCode, buyer, { bindingId: binding.bindingId,
            billing: { email: "buyer@example.com", countryCode: "FR" } });
        const order = await orders.create(app, buyer, { quoteId: quote.quoteId, requestId: "purchase-unknown" });
        const submit = jest.spyOn(supplier, "pay").mockRejectedValueOnce(new Error("Lost provider response"));
        const query = jest.spyOn(supplier, "query");
        try {
            await expect(payments.pay(app, order.orderNo, buyer)).rejects.toThrow("Lost provider response");
            const pending = await orders.get(app, order.orderNo, buyer);
            await channels.setSalesEnabled(app, connectionId, false);
            const recovered = await payments.pay(app, order.orderNo, buyer);
            expect(recovered.payment).toEqual(pending.payment);
            expect(recovered.payments).toHaveLength(1);
            expect(recovered.status).toBe("pending");
            expect(submit).toHaveBeenCalledTimes(1);
            expect(query).toHaveBeenCalledWith(expect.objectContaining({ paymentId: pending.payment?.paymentId,
                quote: expect.objectContaining({ connection: expect.objectContaining({ connectionId }) }),
            }));
        } finally {
            submit.mockRestore();
            query.mockRestore();
        }
    });

    it.each(["primary", "review", "mapped", "deep", "hosted"])("recovers a signed Paddle creation once at the original entry: %s", async scenario => {
        const released = scenario !== "review";
        const hosted = scenario === "hosted";
        const site = hosted || scenario === "mapped" || scenario === "deep" ? {
            origin: "https://shop.other.test", prefix: scenario === "deep" ? "/market/books" : "/",
            realmKey: buyer.realmKey, appKey: app, applicationKey: "client-app", resourceKey: "paddle-sandbox",
            clientId: "browser-client", version: 2,
        } : undefined;
        const connectionId = "paddle-sandbox";
        const checkoutOrigin = "https://shop.example.com";
        const merchant = "slr_" + "a".repeat(26);
        const secret = "fixture-notification-secret";
        const externalRef = "txn_" + "b".repeat(26);
        const identity = { customerId: "ctm_" + "c".repeat(26), addressId: "add_" + "d".repeat(26) };
        await configureMock({
            COMMERCE_PADDLE_CONNECTIONS: JSON.stringify([{ appKey: app, connectionId, mode: "sandbox", sellerId: merchant,
                apiKeyEnv: "COMMERCE_PADDLE_SANDBOX_API_KEY", webhookSecretEnv: "COMMERCE_PADDLE_SANDBOX_WEBHOOK_SECRET",
                clientToken: "test_fixture" }]),
            COMMERCE_PADDLE_SANDBOX_API_KEY: "fixture-key",
            COMMERCE_PADDLE_SANDBOX_WEBHOOK_SECRET: secret,
        });
        Object.assign(paddle.catalog, supplier.catalog);
        jest.spyOn(paddle.catalog, "getPrice").mockResolvedValue({ ...externalPrice, ...(released && { taxInclusive: true }) });
        jest.spyOn(paddle, "inspectConnection").mockResolvedValue({ accountId: merchant });
        jest.spyOn(paddle, "validateSales").mockResolvedValue();
        const preview = jest.spyOn(paddle, "previewPrice")
            .mockResolvedValue({ amountMinor: 700, subtotalMinor: 643, taxMinor: 57, currency: "USD" });
        const quoteProvider = jest.spyOn(paddle, "quote").mockImplementation(supplier.quote!);
        const submit = jest.fn().mockRejectedValue(new Error("Paddle create response lost"));
        const prepare = jest.spyOn(paddle, "preparePayment").mockResolvedValue({ identity, submit });
        let captured = false;
        const query = jest.spyOn(paddle, "query").mockImplementation(async request => ({
            ...request, externalRef, status: captured ? "succeeded" : "pending",
            evidence: { amountMinor: request.amountMinor, currency: request.currency, externalTransactionId: externalRef,
                externalAttemptId: captured ? "capture" : null, state: captured ? "captured" : "pending",
                providerStatus: captured ? "completed" : "billed", capturedAt: captured ? new Date().toISOString() : null },
        }));
        await database.transaction(manager => manager.insert(CommerceAppRecord, {
            appKey: app, realmKey: buyer.realmKey, applicationKey: "client-app", publicOrigin: checkoutOrigin, shopPath: "/shop",
            ...(hosted && { checkoutPath: "/checkout" }),
            adminIds: [], serviceKeys: [], locales: ["en"], defaultLocale: "en", currencies: ["USD", "EUR"],
            defaultCurrency: "USD", salesEnabled: true, revision: 1,
        }));
        await createProduct(app, product);
        await channels.createConnection(app, { connectionId, providerCode: "paddle", mode: "sandbox",
            accountLabel: "Paddle sandbox", checkoutOrigin, salesEnabled: true });
        const binding = await channels.saveBinding(app, product.productCode, { connectionId, enabled: true, source: "provider",
            externalProductId: externalProduct.externalProductId, externalPriceId: externalPrice.externalPriceId }, "test-admin");
        const [listed] = await catalog.list(app, true);
        const card = listed.channels.find(channel => channel.bindingId === binding.bindingId);
        expect(card).toMatchObject({ displayPrice: { amountMinor: 800, currency: "EUR" }, demoBilling: true, price: null });
        if (released) {
            expect(card?.checkoutPrice).toEqual({ amountMinor: 700, currency: "USD" });
            expect(preview).toHaveBeenCalledWith(expect.objectContaining({ address: { countryCode: "US", postalCode: "10001" } }));
        } else {
            expect(card?.checkoutPrice).toBeUndefined();
            expect(preview).not.toHaveBeenCalled();
        }
        const billing = { email: "checkout@example.com", countryCode: "FR" };
        const quoteInput = { bindingId: binding.bindingId };
        await expect(channels.createQuote(app, product.productCode, buyer, quoteInput)).rejects.toThrow("Billing information is required");
        await expect(channels.createQuote(app, product.productCode, buyer, { ...quoteInput, demoBilling: true, billing }))
            .rejects.toThrow("Demo billing is only available");
        if (released) {
            await channels.createQuote(app, product.productCode, { ...buyer, userId: "other" }, { ...quoteInput, demoBilling: true });
        }
        const quote = await channels.createQuote(app, product.productCode, buyer, {
            ...quoteInput, ...(released ? { demoBilling: true } : { billing }),
        });
        const expectedBilling = released
            ? { email: expect.stringMatching(/^mosaic-demo-[a-f0-9]{40}@example\.com$/), countryCode: "US", postalCode: "10001" }
            : billing;
        expect(quoteProvider).toHaveBeenLastCalledWith(expect.objectContaining({ billing: expectedBilling }));
        const quotedBilling = quoteProvider.mock.calls.at(-1)![0].billing;
        if (released) expect(quotedBilling.email).not.toBe(quoteProvider.mock.calls[0][0].billing.email);
        expect(quote).toMatchObject({ subtotalMinor: 800, taxMinor: 16, amountMinor: 816, currency: "EUR" });
        expect(quote).not.toHaveProperty("billing");
        expect(prepare).not.toHaveBeenCalled();
        const order = await orders.create(app, buyer, { quoteId: quote.quoteId, requestId: "paddle-lost-reply" });
        const returnOrigin = site?.origin ?? checkoutOrigin;
        const url = returnOrigin + (site ? site.prefix === "/" ? "" : site.prefix : "/shop") + "/orders/" + order.orderNo + "?app=" + app;
        if (site) {
            await expect(payments.pay(app, order.orderNo, buyer, undefined, { ...site, resourceKey: "other" }))
                .rejects.toThrow("Connection outside site grant");
            await expect(payments.pay(app, order.orderNo, buyer, undefined, { ...site, appKey: "other" }))
                .rejects.toThrow("not approved");
            expect(prepare).not.toHaveBeenCalled();
        }
        const { checkout } = checkoutService();
        const host = checkoutRequest();
        let id = "";
        if (hosted) {
            const result = await checkout.pay(app, order.orderNo, checkoutRequest(site));
            id = (await connection.manager.findOneOrFail(CommerceCheckout, { orderNo: order.orderNo })).sessionId;
            expect(result).toMatchObject({ checkout: { type: "redirect", origin: checkoutOrigin, url: checkoutOrigin + "/checkout/" + id } });
            expect(prepare).not.toHaveBeenCalled();
            await expect(checkout.open(id, host)).rejects.toThrow("create response lost");
        } else {
            await expect(payments.pay(app, order.orderNo, buyer, undefined, site)).rejects.toThrow("create response lost");
        }
        expect(prepare).toHaveBeenCalledWith(expect.objectContaining({ billing: quotedBilling }),
            hosted ? checkoutOrigin + "/checkout/" + id : url);
        const payment = (await orders.get(app, order.orderNo)).payment!;
        const send = async (type: string, key: string) => {
            const body = Buffer.from(JSON.stringify({ event_id: "evt_" + key.repeat(26), event_type: type,
                data: { id: externalRef, custom_data: { mosaic: { appId: app, attemptId: payment.paymentId } } } }));
            const ts = Math.floor(Date.now() / 1000);
            const digest = createHmac("sha256", secret).update(ts + ":").update(body).digest("hex");
            await notifications.receivePaddle(app, connectionId, body, `ts=${ts};h1=${digest}`);
        };
        await send("transaction.created", "a");
        await send("transaction.created", "a");
        await notifications.processBatch();
        expect(query).toHaveBeenCalledWith(expect.objectContaining({ externalRef, providerCheckoutIdentity: identity }));
        if (hosted) {
            const read = () => connection.manager.findOneOrFail(CommercePayment, { paymentId: payment.paymentId });
            expect((await read()).providerCheckoutReleasedAt).toBeNull();
            await expect(payments.paddleCheckout(app, order.orderNo, payment.paymentId, buyer, site)).rejects.toThrow("not found");
            await expect(checkout.open(id, checkoutRequest(site))).rejects.toThrow("registered host");
            await expect(checkout.open(id, host)).resolves.toMatchObject({
                action: { type: "paddle", transactionId: externalRef, origin: checkoutOrigin } });
            const releasedAt = (await read()).providerCheckoutReleasedAt;
            expect(releasedAt).toBeTruthy();
            await checkout.open(id, host);
            expect((await read()).providerCheckoutReleasedAt).toBe(releasedAt);
            expect(submit).toHaveBeenCalledTimes(1);
        } else {
            if (site) {
                await expect(payments.pay(app, order.orderNo, buyer)).rejects.toThrow("original shop");
                await expect(payments.paddleCheckout(app, order.orderNo, payment.paymentId, buyer, { ...site, clientId: "reissued" }))
                    .rejects.toThrow("original shop");
                await expect(payments.paddleCheckout(app, order.orderNo, payment.paymentId, buyer, { ...site, prefix: "/changed" }))
                    .rejects.toThrow("original shop");
            }
            expect(await payments.pay(app, order.orderNo, buyer, undefined, site)).toMatchObject({ status: "pending",
                checkout: { type: "redirect", paymentId: payment.paymentId, origin: returnOrigin, url: url + "&paddleCheckout=" + payment.paymentId } });
            expect(submit).toHaveBeenCalledTimes(1);
            await expect(payments.paddleCheckout(app, order.orderNo, payment.paymentId, { ...buyer, userId: "other" }))
                .rejects.toThrow("Order not found");
            if (released) {
                await expect(payments.paddleCheckout(app, order.orderNo, payment.paymentId, buyer, site)).resolves.toMatchObject({
                    type: "paddle", transactionId: externalRef, origin: returnOrigin,
                });
            }
        }
        captured = true;
        await send("transaction.completed", "b");
        await notifications.processBatch();
        if (released) {
            expect(await orders.get(app, order.orderNo)).toMatchObject({ status: "paid", payment: { externalRef } });
        } else {
            expect(await orders.get(app, order.orderNo)).toMatchObject({ status: "pending", verification: "review" });
            const pending = await connection.manager.findOne(CommercePayment, { paymentId: payment.paymentId });
            expect(pending?.receiptEvidence).toMatchObject({ state: "captured", externalTransactionId: externalRef });
            await expect(payments.paddleCheckout(app, order.orderNo, payment.paymentId, buyer)).rejects.toThrow("Checkout not found");
        }
    });

    it("reserves once, rolls back a failed audit write, and rejects conflicting evidence", async () => {
        await createProduct("demo", product);
        const order = await makeOrder("demo", product.productCode, "lost-response");
        let observed: PaymentRequest;
        const original = provider.pay.bind(provider);
        jest.spyOn(provider, "pay").mockImplementationOnce(async request => {
            observed = request;
            throw new Error("Connection lost");
        });
        await expect(payments.pay("demo", order.orderNo, buyer)).rejects.toThrow("Connection lost");
        const success = await original(observed!);
        await expect(payments.confirm(observed!.paymentId, { ...success, currency: "EUR" })).rejects.toThrow("conflicts");
        const realRecord = events.record.bind(events);
        const auditFailure = jest.spyOn(events, "record").mockImplementation((event, manager) => {
            if (event.eventType === "payment_verified") throw new Error("Audit database failed");
            return realRecord(event, manager);
        });
        await expect(payments.confirm(observed!.paymentId, success)).rejects.toThrow("Audit database failed");
        expect(await orders.get("demo", order.orderNo)).toMatchObject({ status: "pending", payment: { status: "pending" }, fulfillment: null });
        auditFailure.mockRestore();
        await Promise.all([payments.confirm(observed!.paymentId, success), payments.confirm(observed!.paymentId, success)]);
        expect(await orders.get("demo", order.orderNo)).toMatchObject({ status: "paid", fulfillment: { status: "pending", receipt: null } });
        const eventsForOrder = await orders.audit("demo", order.orderNo);
        expect(eventsForOrder.filter(event => event.type === "payment_verified")).toHaveLength(1);
        expect(eventsForOrder.filter(event => event.type === "payment_duplicate")).toHaveLength(1);

        await connection.close();
        await connect();
        const issueReceipt = jest.spyOn(fulfillment as unknown as { mockReceipt: () => string }, "mockReceipt")
            .mockImplementationOnce(() => { throw new Error("Demo error"); });
        await expect(fulfillment.deliver("demo", order.orderNo)).resolves.toMatchObject({ status: "failed", attempts: 1, receipt: null });
        expect(await orders.get("demo", order.orderNo)).toMatchObject({ status: "paid", fulfillment: { status: "failed" } });
        await Promise.all([fulfillment.deliver("demo", order.orderNo, true, "test-operator"),
            fulfillment.deliver("demo", order.orderNo, true, "test-operator")]);
        await expect(fulfillment.deliver("demo", order.orderNo, true, "test-operator")).resolves.toMatchObject({
            status: "succeeded", attempts: 2, receipt: `mock:${order.orderNo}`,
        });
        expect(issueReceipt.mock.results.map(result => result.type)).toEqual(["throw", "return"]);
        expect(await orders.get("demo", order.orderNo)).toMatchObject({ status: "paid", payment: { paymentId: observed!.paymentId },
            fulfillment: { status: "succeeded", attempts: 2, receipt: `mock:${order.orderNo}` } });
        const fulfillmentEvents = await orders.audit("demo", order.orderNo);
        expect(fulfillmentEvents.filter(event => event.type === "fulfillment_failed")).toHaveLength(1);
        const results = fulfillmentEvents.filter(event => event.type === "fulfillment_succeeded");
        expect(results).toHaveLength(1);
        expect(results[0]).toMatchObject({ actorId: "test-operator", orderNo: order.orderNo });
    });

    it("uses a new payment after a definitive failure and replays concurrent retry requests", async () => {
        await createProduct("demo", { ...product, productCode: "retry-pack" });
        const order = await makeOrder("demo", "retry-pack", "retry-intent");
        const failed = await payments.pay("demo", order.orderNo, buyer);
        expect(failed.payment?.status).toBe("failed");
        expect(await payments.pay("demo", order.orderNo, buyer)).toMatchObject({ payment: failed.payment });
        const retryOf = failed.payment!.paymentId;
        const [a, b] = await Promise.all([payments.pay("demo", order.orderNo, buyer, retryOf), payments.pay("demo", order.orderNo, buyer, retryOf)]);
        expect(a.payment?.paymentId).toBe(b.payment?.paymentId);
        expect(a.payment?.paymentId).not.toBe(retryOf);
        expect(a).toMatchObject({ status: "paid", payment: { status: "succeeded", mode: "mock" }, fulfillment: { status: "succeeded" } });
        expect(await connection.getRepository(CommercePayment).count({ orderNo: order.orderNo })).toBe(2);
        expect(await payments.getPayment("demo", order.orderNo, retryOf)).toMatchObject({ status: "failed" });
        const report = jest.fn();
        await payments.reconcile("demo", order.orderNo, { connectionId: "mock:demo", paymentId: retryOf }, report);
        expect(report).toHaveBeenCalledWith("failed");
        const env = process.env.NODE_ENV;
        try {
            process.env.NODE_ENV = "production";
            expect(new CommerceMockProvider(new ConfigService({ COMMERCE_MOCK_ENABLED: "true" })).isAvailable()).toBe(false);
        } finally {
            process.env.NODE_ENV = env;
        }
    });

    it("atomically binds a subscription after recovering first period evidence without another payment", async () => {
        await expect(catalog.create(app, { ...monthly, productCode: "plan-based", billingInterval: undefined })).resolves.toMatchObject({ status: "draft" });
        await expect(catalog.create(app, { ...product, billingInterval: "month" })).rejects.toThrow("billing interval");
        const order = await makeMonthly();
        expect(order).toMatchObject({ status: "pending", kind: "subscription_initial", period: null, subscriptionId: null });
        const pay = provider.pay.bind(provider);
        const initialPay = jest.spyOn(provider, "pay").mockImplementationOnce(async request => {
            const { initialSubscription, ...captureOnly } = await pay(request);
            return captureOnly;
        });
        const pending = await payments.pay(app, order.orderNo, buyer);
        expect(pending).toMatchObject({ status: "pending", payment: { status: "pending", externalRef: expect.any(String) }, period: null });
        expect(await connection.getRepository(CommerceSubscription).count()).toBe(0);
        const realRecord = events.record.bind(events);
        const auditFailure = jest.spyOn(events, "record").mockImplementation((event, manager) => {
            if (event.eventType === "payment_verified") throw new Error("Initial settlement audit unavailable");
            return realRecord(event, manager);
        });
        await expect(payments.pay(app, order.orderNo, buyer)).rejects.toThrow("Initial settlement audit unavailable");
        expect(await orders.get(app, order.orderNo, buyer)).toEqual(pending);
        expect(await connection.getRepository(CommerceBillingPeriod).count()).toBe(0);
        expect(await connection.getRepository(CommerceSubscription).count()).toBe(0);
        auditFailure.mockRestore();
        const result = await Promise.all([payments.pay(app, order.orderNo, buyer), payments.pay(app, order.orderNo, buyer)]);
        const [paid, replay] = result;
        expect(replay.period).toEqual(paid.period);
        expect(paid).toMatchObject({ orderNo: order.orderNo, status: "paid", payment: { paymentId: pending.payment!.paymentId },
            period: { orderNo: order.orderNo, paidAt: paid.paidAt }, fulfillment: { receipt: "mock:" + order.orderNo } });
        expect(initialPay).toHaveBeenCalledTimes(1);
        const binding = await connection.getRepository(CommerceSubscription).findOneOrFail(paid.subscriptionId!);
        const store = connection.getRepository(CommerceSubscription);
        await expect(store.insert({ ...binding, subscriptionId: "duplicate-first", externalSubscriptionId: "different" })).rejects.toThrow("UNIQUE");
        await expect(store.insert({ ...binding, subscriptionId: "duplicate-provider", initialOrderNo: "different" })).rejects.toThrow("UNIQUE");
    });

    it("reconciles supplier attempts and historical periods, preserving coverage on conflict and replay", async () => {
        const original = await makeMonthly();
        const first = await payments.pay(app, original.orderNo, buyer);
        const id = first.subscriptionId!;
        const fixture = supplierFixture(first);
        const state = fixture.read();
        const previousEnd = first.period!.endsAt;
        const addDays = (time: string, days: number) => new Date(Date.parse(time) + days * 86400000).toISOString();
        const laterStart = addDays(previousEnd, 31);
        const laterEnd = addDays(laterStart, 31);
        const supplierPay = jest.spyOn(provider, "pay");
        const queryTime = jest.spyOn(Date, "now").mockReturnValue(Date.parse(laterEnd));
        try {
            expect(await subscriptions.sync(app, id)).toMatchObject({ paidThrough: previousEnd, periods: [first.period] });
            expect(fixture.read()).toEqual(state);
        } finally { queryTime.mockRestore(); }
        expect(supplierPay).not.toHaveBeenCalled();

        await setMockPrice(app, monthly.productCode, 999);
        const current = await makeOrder(app, monthly.productCode, "new-price");
        expect(current.amountMinor).toBe(999);
        const transaction = renewalFor(state, "later-renewal", laterStart, laterEnd);
        transaction.attempts.push({ externalAttemptId: "external-try-1", paidAt: null, status: "failed" });
        const late = { ...state, renewals: [transaction], subscription: { ...state.subscription!, revision: 3,
            status: "past_due" as const, nextChargeAt: laterEnd } };
        fixture.write(late);
        const failed = await subscriptions.sync(app, id);
        const renewalNo = failed.periods[1].orderNo;
        expect(failed).toMatchObject({ paidThrough: previousEnd, nextChargeAt: laterEnd });
        expect(await orders.get(app, renewalNo)).toMatchObject({ status: "pending", amountMinor: 700, fulfillment: null,
            payment: { status: "failed", externalAttemptId: "external-try-1" } });
        await expect(payments.pay(app, renewalNo, buyer)).rejects.toThrow("provider can pay");

        const paidAt = addDays(laterStart, 2);
        const recovered = { ...transaction, attempts: [...transaction.attempts, {
            externalAttemptId: "external-try-2", status: "succeeded" as const, paidAt,
        }] };
        for (const invalid of [
            { amountMinor: 999 }, { currency: "EUR" }, { appKey: "foreign" }, { mode: "live" as const },
            { buyer: { ...buyer, userId: "foreign" } }, { externalSubscriptionId: "another-subscription" },
            { startsAt: addDays(laterStart, 1) }, { externalTransactionId: "different-transaction" },
        ]) {
            fixture.write({ ...late, renewals: [{ ...recovered, ...invalid }] });
            await expect(subscriptions.sync(app, id)).rejects.toThrow();
            expect((await subscriptions.get(app, id)).periods).toEqual(failed.periods);
        }
        expect((await orders.audit(app, first.orderNo)).filter(event => event.type === "subscription_evidence_rejected")).toHaveLength(8);
        const fresh = { ...late, renewals: [recovered], subscription: { ...late.subscription, revision: 4, status: "active" as const } };
        fixture.write(fresh);
        const realRecord = events.record.bind(events);
        const failAudit = jest.spyOn(events, "record").mockImplementation((event, manager) => {
            if (event.eventType === "payment_verified") throw new Error("Renewal settlement audit unavailable");
            return realRecord(event, manager);
        });
        await expect(subscriptions.sync(app, id)).rejects.toThrow("Renewal settlement audit unavailable");
        expect((await orders.get(app, renewalNo)).payments.map(payment => payment.status)).toEqual(["failed"]);
        failAudit.mockRestore();
        await Promise.all([subscriptions.sync(app, id), subscriptions.sync(app, id)]);
        const before = await orders.get(app, renewalNo);
        expect(before).toMatchObject({ paidAt, status: "paid", period: { startsAt: laterStart, endsAt: laterEnd, paidAt },
            fulfillment: { attempts: 1, receipt: "mock:" + renewalNo } });
        expect(before.payments.map(payment => payment.status)).toEqual(["failed", "succeeded"]);
        const attempts = connection.getRepository(CommercePayment);
        const recorded = await attempts.findOneOrFail(before.payment!.paymentId);
        await expect(attempts.insert({ ...recorded, paymentId: "duplicate", attempt: 10, source: "different", slot: null })).rejects.toThrow("UNIQUE");
        const historical = renewalFor(state, "historical-renewal", previousEnd, laterStart);
        historical.attempts.push({ externalAttemptId: "historical-attempt", status: "succeeded", paidAt: previousEnd });
        fixture.write({ ...late, renewals: [transaction, historical] });
        await connection.close();
        await connect();
        const after = await subscriptions.sync(app, id);
        expect(after).toMatchObject({ paidThrough: laterEnd, status: "active" });
        expect(after.periods).toHaveLength(3);
        expect(await orders.get(app, renewalNo)).toEqual(before);
        expect(await orders.get(app, first.orderNo)).toEqual(first);
        expect((await orders.audit(app, renewalNo)).filter(event => event.type === "payment_verified")).toHaveLength(1);
    });

    it("audits an operator cancellation with a lost response and resolves it from the original subscription", async () => {
        const original = await makeMonthly();
        const first = await payments.pay(app, original.orderNo, buyer);
        const id = first.subscriptionId!;
        const cancel = provider.cancelAtPeriodEnd.bind(provider);
        const get = provider.getSubscription.bind(provider);
        const cancelCall = jest.spyOn(provider, "cancelAtPeriodEnd").mockImplementationOnce(async binding => {
            await cancel(binding);
            throw new Error("Supplier response lost");
        });
        await expect(subscriptions.adminCancel("other", id, "operator", "Reason")).rejects.toThrow("not found");
        expect(cancelCall).not.toHaveBeenCalled();
        jest.spyOn(provider, "getSubscription").mockImplementationOnce(get).mockRejectedValueOnce(new Error("Lookup was interrupted"));
        expect(await subscriptions.adminCancel(app, id, "operator", "End next month"))
            .toMatchObject({ status: "pending", subscription: { cancellationPending: true } });
        expect(cancelCall).toHaveBeenCalledTimes(1);
        await connection.close();
        await connect();
        expect(await subscriptions.getAdmin(app, id)).toMatchObject({
            cancellationPending: true, cancelEffectiveAt: null, paidThrough: first.period!.endsAt,
        });
        expect(await subscriptions.get(app, id, buyer)).not.toHaveProperty("cancellationPending");
        expect(await subscriptions.get(app, id)).not.toHaveProperty("cancellationPending");
        await expect(subscriptions.getAdmin("other", id)).rejects.toThrow("not found");
        const resolved = await subscriptions.sync(app, id);
        expect(resolved).toMatchObject({ paidThrough: first.period!.endsAt, cancelEffectiveAt: first.period!.endsAt });
        expect(await subscriptions.getAdmin(app, id)).toEqual(resolved);
        const repeated = jest.spyOn(provider, "cancelAtPeriodEnd");
        expect(await subscriptions.adminCancel(app, id, "operator", "End next month"))
            .toMatchObject({ status: "confirmed", subscription: resolved });
        expect(repeated).not.toHaveBeenCalled();
        expect(await orders.audit(app, first.orderNo)).toEqual(expect.arrayContaining([
            expect.objectContaining({ type: "subscription_cancel_requested", actorId: "operator", reason: "End next month" }),
            expect.objectContaining({ type: "subscription_cancel_unconfirmed", actorId: "operator" }),
        ]));
    });

    it("recovers a lost cancellation response and reconciles a renewal already at the supplier", async () => {
        const original = await makeMonthly();
        const first = await payments.pay(app, original.orderNo, buyer);
        const id = first.subscriptionId!;
        const fixture = supplierFixture(first);
        const state = fixture.read();
        const startsAt = first.period!.endsAt;
        const endsAt = new Date(Date.parse(startsAt) + 31 * 86400000).toISOString();
        const renewal = renewalFor(state, "already-issued", startsAt, endsAt);
        renewal.attempts = [{ externalAttemptId: "capture", status: "succeeded", paidAt: startsAt }];
        fixture.write({ ...state, renewals: [renewal], subscription: { ...state.subscription!, nextChargeAt: endsAt, revision: 2 } });
        const cancel = provider.cancelAtPeriodEnd.bind(provider);
        const spy = jest.spyOn(provider, "cancelAtPeriodEnd").mockImplementationOnce(async binding => {
            await cancel(binding);
            throw new Error("Provider connection lost");
        });
        await expect(subscriptions.cancel("other", id, buyer)).rejects.toThrow("Subscription not found");
        await expect(subscriptions.cancel(app, id, { ...buyer, userId: "other" })).rejects.toThrow("Subscription not found");
        expect(spy).not.toHaveBeenCalled();
        expect(await subscriptions.cancel(app, id, buyer)).toMatchObject({ cancelEffectiveAt: endsAt, paidThrough: startsAt });
        expect(await subscriptions.sync(app, id)).toMatchObject({ cancelEffectiveAt: endsAt, paidThrough: endsAt, nextChargeAt: null });
        const own = await subscriptions.list(app, buyer);
        expect(own).toHaveLength(1);
        expect(own[0]).toMatchObject({ subscriptionId: id, initialOrderNo: first.orderNo,
            cancelEffectiveAt: endsAt, paidThrough: endsAt, nextChargeAt: null });
        expect(await subscriptions.list(app, { ...buyer, userId: "other" })).toEqual([]);
        expect(await subscriptions.list(app, { ...buyer, realmKey: "other" })).toEqual([]);
        expect(await subscriptions.list("other", buyer)).toEqual([]);
    });
    it("reserves one checkout per subscription group and permits a new term after confirmed expiry", async () => {
        const subscriptionGroup = "membership";
        const annual = { ...monthly, productCode: "annual", billingInterval: "year" as const, subscriptionGroup };
        await createProduct(app, { ...monthly, subscriptionGroup });
        await createProduct(app, annual);
        const firstOffer = await quote(app, monthly.productCode);
        const secondOffer = await quote(app, annual.productCode);
        const firstIntent = { quoteId: firstOffer.quoteId, requestId: "group-first" };
        const [first, blocked] = await Promise.allSettled([
            orders.create(app, buyer, firstIntent),
            orders.create(app, buyer, { quoteId: secondOffer.quoteId, requestId: "group-second" }),
        ]);
        if (first.status !== "fulfilled") throw first.reason;
        expect(blocked.status).toBe("rejected");
        expect(await catalog.listGroups(app, true)).toEqual([{ subscriptionGroup, name: subscriptionGroup }]);
        expect((await catalog.list(app, true, subscriptionGroup)).map(product => product.productCode)).toEqual(["annual", "monthly"]);
        expect(await catalog.list(app, true, "different-group")).toEqual([]);
        expect(await catalog.listGroups("other", true)).toEqual([]);
        expect(await orders.create(app, buyer, firstIntent)).toMatchObject({ orderNo: first.value.orderNo });

        const paid = await payments.pay(app, first.value.orderNo, buyer);
        expect(paid).toMatchObject({ status: "paid", product: { subscriptionGroup } });
        expect(await subscriptions.list(app, buyer, subscriptionGroup)).toMatchObject([{ subscriptionId: paid.subscriptionId,
            product: { subscriptionGroup } }]);
        expect(await subscriptions.list(app, buyer, "different-group")).toEqual([]);
        const id = paid.subscriptionId!;
        await expect(makeOrder(app, annual.productCode, "existing-active")).rejects.toThrow("this group already exists");
        const scheduled = await subscriptions.cancel(app, id, buyer);
        expect(scheduled.cancelEffectiveAt).toBe(scheduled.paidThrough);
        await expect(makeOrder(app, annual.productCode, "existing-scheduled")).rejects.toThrow("this group already exists");

        const fixture = supplierFixture(paid);
        const state = fixture.read();
        fixture.write({ ...state, subscription: { ...state.subscription!, status: "canceled", revision: state.subscription!.revision + 1 } });
        await subscriptions.sync(app, id);
        await expect(makeOrder(app, annual.productCode, "still-paid")).rejects.toThrow("this group already exists");
        const clock = jest.spyOn(Date, "now").mockReturnValue(Date.parse(scheduled.paidThrough!) + 1);
        try {
            expect(await makeOrder(app, annual.productCode, "next-term")).toMatchObject({
                status: "pending", product: { subscriptionGroup, billingInterval: "year" },
            });
        } finally { clock.mockRestore(); }
    });

    it("releases an expired unstarted group checkout and prevents the old order from taking payment", async () => {
        await createProduct(app, { ...monthly, subscriptionGroup: "membership" });
        const offer = await quote(app, monthly.productCode);
        const abandoned = await orders.create(app, buyer, { quoteId: offer.quoteId, requestId: "abandoned" });
        const clock = jest.spyOn(Date, "now").mockReturnValue(Date.parse(offer.expiresAt) + 1);
        let replacement: OrderVerification;
        try {
            replacement = await makeOrder(app, monthly.productCode, "replacement");
        } finally { clock.mockRestore(); }
        expect(replacement.orderNo).not.toBe(abandoned.orderNo);
        await expect(payments.pay(app, abandoned.orderNo, buyer)).rejects.toThrow("Subscription group is reserved");
        expect(await payments.pay(app, replacement.orderNo, buyer)).toMatchObject({ status: "paid" });
    });

});
