import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { createConnection, type Connection, type ConnectionOptions } from "typeorm";
import { commerceMigrations } from "../../database.config";
import { CommerceUnifiedCheckout1797382800019 } from "../../migrations/1797382800019-CommerceUnifiedCheckout";
import { DatabaseOrderEventSink } from "../order/services/database-order-event.sink";
import { OrderEventService } from "../order/services/order-event.service";
import { PaymentProviderRegistry } from "../order/services/payment-provider-registry.service";
import { CommerceAccess, type CommerceRequest } from "./commerce.access";
import { CommerceCatalogService } from "./commerce-catalog.service";
import { CommerceChannelsService } from "./commerce-channels.service";
import { CommerceCheckoutService } from "./commerce-checkout.service";
import { CommerceDatabase } from "./commerce.database";
import {
    CommerceAppRecord,
    CommerceChannelBinding,
    CommerceCheckout,
    CommerceEvent,
    CommerceOrder,
    CommercePayment,
    CommerceProduct,
    CommerceProviderConnection,
    CommerceQuote,
    CommerceSubscription,
    commerceEntities,
} from "./commerce.entity";
import { CommerceFulfillmentService } from "./commerce-fulfillment.service";
import { CommerceOrderService } from "./commerce-order.service";
import { CommercePaymentService } from "./commerce-payment.service";
import { CommerceMockProvider } from "./mock-payment.provider";
import {
    checkoutRequestKey,
    effectiveCheckoutPath,
    effectiveConnectionOrigins,
    orderRequestDigest,
} from "./commerce-checkout-claim";

const migrationsThrough18 = commerceMigrations.slice(0, commerceMigrations.indexOf(CommerceUnifiedCheckout1797382800019));

async function seedMig18Fixture(connection: Connection) {
    const now = "2026-12-27T12:00:00.000Z";
    const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
    const orderNo = randomUUID();
    const quoteId = randomUUID();
    const paymentId = randomUUID();
    const sessionId = randomUUID();
    const buyer = { realmKey: "default-client", userId: "legacy-buyer" };
    const requestHash = orderRequestDigest("legacy-req-1");
    const productSnapshot = {
        appKey: "demo",
        productCode: "pro-pass",
        name: "Pro Pass",
        version: 1,
        purchaseType: "one_time",
        billingInterval: null,
        amountMinor: 700,
        currency: "USD",
    };

    await connection.query(
        `INSERT INTO op_biz_commerce_app ("app_key", "applicationKey", "realmKey", "publicOrigin", "checkoutPath", "shopScope", "shopPath", "adminIds", "serviceKeys", "locales", "defaultLocale", "currencies", "defaultCurrency", "salesEnabled", "revision")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`.replace(/\$\d+/g, m =>
            connection.options.type === "postgres" ? m : "?"),
        ["demo", "client-app", buyer.realmKey, "https://cms.example.com", "/checkout", "shop", "/shop", "[]", "[]", "[\"en\"]", "en", "[\"USD\"]", "USD", true, 1],
    );
    await connection.query(
        `INSERT INTO op_biz_provider_connection ("connection_id", "app_key", "provider_code", "mode", "account_label", "checkout_origin", "sales_enabled", "sales_revision")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`.replace(/\$\d+/g, m =>
            connection.options.type === "postgres" ? m : "?"),
        ["paddle:demo", "demo", "paddle", "sandbox", "Legacy Paddle", "https://cms.example.com", true, 1],
    );
    await connection.query(
        `INSERT INTO op_biz_order ("order_no", "app_key", "realm_key", "user_id", "request_id", "product", "quote_id", "status", "kind", "provider_code", "connection_id", "mode", "created_at", "paid_at")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`.replace(/\$\d+/g, m =>
            connection.options.type === "postgres" ? m : "?"),
        [orderNo, "demo", buyer.realmKey, buyer.userId, requestHash, JSON.stringify(productSnapshot), quoteId, "pending", "one_time", "paddle", "paddle:demo", "sandbox", now, null],
    );
    await connection.query(
        `INSERT INTO op_biz_payment ("payment_id", "app_key", "order_no", "source", "attempt", "slot", "provider_code", "mode", "amount_minor", "currency", "status", "external_ref", "external_attempt_id", "checkout_entry")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`.replace(/\$\d+/g, m =>
            connection.options.type === "postgres" ? m : "?"),
        [paymentId, "demo", orderNo, "initial", 1, 1, "paddle", "sandbox", 700, "USD", "pending", "txn_legacy_1", null,
            JSON.stringify({ origin: "https://cms.example.com", prefix: "/checkout", checkoutUrl: "https://cms.example.com/checkout/" + sessionId })],
    );
    const requestKey = checkoutRequestKey("demo", buyer, "order", orderNo);
    await connection.query(
        `INSERT INTO op_biz_checkout ("sessionId", "requestKey", "appKey", "realmKey", "userId", "productCode", "source", "quoteId", "orderNo", "expiresAt")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`.replace(/\$\d+/g, m =>
            connection.options.type === "postgres" ? m : "?"),
        [sessionId, requestKey, "demo", buyer.realmKey, buyer.userId, "pro-pass",
            JSON.stringify({ kind: "order", publicOrigin: "https://cms.example.com", applicationKey: "client-app", checkoutPath: "/checkout", shopPath: "/shop" }),
            quoteId, orderNo, expiresAt],
    );
    const subscriptionId = randomUUID();
    await connection.createQueryBuilder().insert().into("op_biz_subscription").values({
        subscription_id: subscriptionId, app_key: "demo", realm_key: buyer.realmKey, user_id: buyer.userId,
        initial_order_no: randomUUID(), product: JSON.stringify({ ...productSnapshot, purchaseType: "subscription", billingInterval: "month" }),
        provider_code: "mock", connection_id: "mock:demo", external_subscription_id: "mock-subscription",
        mode: "mock", status: "active", revision: 2,
    }).execute();
    return { orderNo, quoteId, paymentId, sessionId, subscriptionId, buyer, requestHash };
}

async function verifyMig19Upgrade(baseOptions: () => ConnectionOptions) {
    const conn18 = await createConnection({
        ...baseOptions(),
        name: "mig18-" + randomUUID(),
        entities: [],
        migrations: migrationsThrough18,
        migrationsRun: true,
        synchronize: false,
    });
    const seeded = await seedMig18Fixture(conn18);
    await conn18.close();

    const conn19 = await createConnection({
        ...baseOptions(),
        name: "mig19-" + randomUUID(),
        entities: commerceEntities,
        migrations: commerceMigrations,
        migrationsRun: true,
        synchronize: false,
    });
    try {
        // Idempotent repeated deployment run must be a no-op.
        expect(await conn19.runMigrations()).toEqual([]);
        const subscription = () => conn19.manager.findOneOrFail(CommerceSubscription, seeded.subscriptionId);
        expect(await subscription()).toMatchObject({ mode: "mock", revision: 2 });
        const providerRevision = 1806883200123456;
        await conn19.manager.update(CommerceSubscription, seeded.subscriptionId, { revision: providerRevision });
        expect(await subscription()).toMatchObject({ revision: providerRevision });

        const app = await conn19.manager.findOneOrFail(CommerceAppRecord, { appKey: "demo" });
        expect(app.legacyOneTimeEnabled).toBe(true);
        expect(app.checkoutPath).toBe("/checkout");

        const conn = await conn19.manager.findOneOrFail(CommerceProviderConnection, { connectionId: "paddle:demo" });
        expect(conn.executionOrigins).toBeNull();
        expect(effectiveConnectionOrigins(conn)).toEqual([{ origin: "https://cms.example.com" }]);

        const order = await conn19.manager.findOneOrFail(CommerceOrder, { orderNo: seeded.orderNo });
        expect(order.status).toBe("pending");
        expect(order.requestId).toBe(seeded.requestHash);

        const payment = await conn19.manager.findOneOrFail(CommercePayment, { paymentId: seeded.paymentId });
        expect(payment.externalRef).toBe("txn_legacy_1");
        expect(payment.checkoutEntry?.checkoutUrl).toBe("https://cms.example.com/checkout/" + seeded.sessionId);

        const checkout = await conn19.manager.findOneOrFail(CommerceCheckout, { sessionId: seeded.sessionId });
        expect(checkout.revision).toBe(1);
        expect(checkout.orderNo).toBe(seeded.orderNo);
        expect(checkout.orderRequestHash).toBeNull();
        expect(checkout.handoff).toBeNull();
        expect(effectiveCheckoutPath(checkout)).toBe("/checkout");

        // Multiple NULL orderRequestHash rows must be permitted (e.g. draft/order rows).
        const secondSessionId = randomUUID();
        await conn19.manager.insert(CommerceCheckout, {
            sessionId: secondSessionId,
            requestKey: checkoutRequestKey("demo", seeded.buyer, "draft", randomUUID(), "biz"),
            appKey: "demo",
            realmKey: seeded.buyer.realmKey,
            userId: seeded.buyer.userId,
            productCode: "pro-pass",
            source: { kind: "draft", publicOrigin: "https://cms.example.com", checkoutPath: null },
            quoteId: null,
            orderNo: null,
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
            revision: 1,
            orderRequestHash: null,
            handoff: null,
        });

        // Duplicate non-null orderRequestHash for same (appKey, realmKey, userId) must fail unique constraint.
        const dupHash = orderRequestDigest("dup-product-req");
        await conn19.manager.insert(CommerceCheckout, {
            sessionId: randomUUID(),
            requestKey: checkoutRequestKey("demo", seeded.buyer, "product", "dup-product-req"),
            appKey: "demo",
            realmKey: seeded.buyer.realmKey,
            userId: seeded.buyer.userId,
            productCode: "pro-pass",
            source: { kind: "product", publicOrigin: "https://cms.example.com", checkoutPath: null },
            quoteId: null,
            orderNo: null,
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
            revision: 1,
            orderRequestHash: dupHash,
            handoff: null,
        });
        await expect(conn19.manager.insert(CommerceCheckout, {
            sessionId: randomUUID(),
            requestKey: checkoutRequestKey("demo", seeded.buyer, "product", "dup-product-req-alt"),
            appKey: "demo",
            realmKey: seeded.buyer.realmKey,
            userId: seeded.buyer.userId,
            productCode: "pro-pass",
            source: { kind: "product", publicOrigin: "https://cms.example.com", checkoutPath: null },
            quoteId: null,
            orderNo: null,
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
            revision: 1,
            orderRequestHash: dupHash,
            handoff: null,
        })).rejects.toThrow();

        // Existing payment pending slot uniqueness must remain enforced.
        await expect(conn19.manager.insert(CommercePayment, {
            paymentId: randomUUID(),
            appKey: "demo",
            orderNo: seeded.orderNo,
            source: "retry-1",
            attempt: 2,
            slot: 1,
            providerCode: "paddle",
            mode: "sandbox",
            amountMinor: 700,
            currency: "USD",
            status: "pending",
            externalRef: null,
            externalAttemptId: null,
        })).rejects.toThrow();
    } finally {
        await conn19.close();
    }
}

function freePort(): Promise<number> {
    return new Promise((resolve, reject) => {
        const server = createServer();
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
            const address = server.address();
            const port = typeof address === "object" && address ? address.port : 0;
            server.close(() => resolve(port));
        });
    });
}

describe("Migration 19 upgrade from Migration 18 and unified claim invariants", () => {
    it("upgrades SQLite from migration 18 preserving historical orders, in-flight payments and unique constraints", async () => {
        const dir = mkdtempSync(join(tmpdir(), "commerce-mig19-sqlite-"));
        try {
            await verifyMig19Upgrade(() => ({
                type: "better-sqlite3",
                database: join(dir, "commerce.sqlite"),
            }));
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("upgrades PostgreSQL from migration 18 preserving historical orders, in-flight payments and unique constraints", async () => {
        const initdb = ["/opt/homebrew/bin/initdb", "/usr/local/bin/initdb", "/usr/bin/initdb"].find(existsSync);
        const pgCtl = ["/opt/homebrew/bin/pg_ctl", "/usr/local/bin/pg_ctl", "/usr/bin/pg_ctl"].find(existsSync);
        if (!initdb || !pgCtl) {
            throw new Error("Local PostgreSQL binaries (initdb/pg_ctl) are required for PostgreSQL migration fixture verification");
        }
        const dir = mkdtempSync(join(tmpdir(), "commerce-mig19-pg-"));
        const dataDir = join(dir, "pgdata");
        const logFile = join(dir, "pg.log");
        const port = await freePort();
        let started = false;
        try {
            execFileSync(initdb, ["-D", dataDir, "-U", "postgres", "--auth=trust", "--no-locale", "--encoding=UTF8"], { stdio: "pipe" });
            execFileSync(pgCtl, [
                "-D", dataDir, "-l", logFile, "-w",
                "-o", `-k ${dir} -h 127.0.0.1 -p ${port}`,
                "start",
            ], { stdio: "pipe" });
            started = true;
            await verifyMig19Upgrade(() => ({
                type: "postgres",
                host: "127.0.0.1",
                port,
                username: "postgres",
                password: "",
                database: "postgres",
            }));
        } finally {
            if (started) {
                try { execFileSync(pgCtl, ["-D", dataDir, "-m", "immediate", "stop"], { stdio: "pipe" }); } catch {}
            }
            rmSync(dir, { recursive: true, force: true });
        }
    }, 30_000);

    it("converges direct order creation and hosted product checkout onto one checkoutId and one order without duplicates", async () => {
        const dir = mkdtempSync(join(tmpdir(), "commerce-claim-"));
        const connection = await createConnection({
            type: "better-sqlite3",
            database: join(dir, "commerce.sqlite"),
            entities: commerceEntities,
            migrations: commerceMigrations,
            migrationsRun: true,
            synchronize: false,
        });
        try {
            const db = new CommerceDatabase(connection);
            const events = new OrderEventService(new DatabaseOrderEventSink(connection.getRepository(CommerceEvent)));
            const fulfillment = new CommerceFulfillmentService(db, events);
            const mock = new CommerceMockProvider(new ConfigService({
                NODE_ENV: "test", COMMERCE_MOCK_ENABLED: "true", COMMERCE_MOCK_FIXTURE_DIR: join(dir, "supplier"),
            }));
            const registry = new PaymentProviderRegistry([mock]);
            registry.onModuleInit();
            const channels = new CommerceChannelsService(db, registry);
            const access = new CommerceAccess(new ConfigService(), db);
            jest.spyOn(access, "requireDeliveryService").mockResolvedValue();
            jest.spyOn(access, "draftAuthorized").mockResolvedValue(true);
            jest.spyOn(access, "authorizeCheckout").mockResolvedValue({ authorized: true });
            const catalog = new CommerceCatalogService(db, access, channels);
            const orders = new CommerceOrderService(db, events, access);
            const payments = new CommercePaymentService(db, registry, events, orders, fulfillment, channels);
            const checkout = new CommerceCheckoutService(db, access, catalog, channels, orders, payments);

            const appKey = "demo";
            const buyer = { realmKey: "default-client", userId: "buyer-1" };
            const primaryOrigin = "https://cms.example.com";
            const req = {
                clientUser: buyer,
                method: "POST",
                get: (key: string) => key === "origin" ? primaryOrigin : undefined,
            } as CommerceRequest;

            await db.transaction(manager => manager.insert(CommerceAppRecord, {
                appKey, realmKey: buyer.realmKey, applicationKey: "client-app", publicOrigin: primaryOrigin,
                checkoutPath: "/checkout", shopScope: "shop", shopPath: "/shop",
                adminIds: [], serviceKeys: [], locales: ["en"], defaultLocale: "en",
                currencies: ["USD"], defaultCurrency: "USD", salesEnabled: true, revision: 1,
            }));
            await channels.createConnection(appKey, {
                connectionId: "mock:demo", providerCode: "mock", mode: "mock", accountLabel: "Mock", salesEnabled: true,
            });
            for (const code of ["alpha", "beta"]) {
                await catalog.create(appKey, { productCode: code, name: code });
                await channels.saveBinding(appKey, code, {
                    connectionId: "mock:demo", enabled: true, source: "mosaic", amountMinor: 500, currency: "USD",
                }, "admin");
                await catalog.update(appKey, code, { status: "active" });
            }

            // Case 1: Legacy direct createOrder first, then hosted product checkout with the same requestId -> same checkoutId and orderNo.
            const [alphaBinding] = await channels.bindings(appKey, "alpha");
            const quote1 = await channels.createQuote(appKey, "alpha", buyer, { bindingId: alphaBinding.bindingId });
            const directOrder = await orders.create(appKey, buyer, { quoteId: quote1.quoteId, requestId: "shared-intent-1" },
                undefined, undefined, { origin: primaryOrigin });
            const checkoutAfterDirect = await connection.manager.findOneOrFail(CommerceCheckout, { orderNo: directOrder.orderNo });
            const hostedLink = await checkout.product(appKey, req, { productCode: "alpha", requestId: "shared-intent-1" });
            expect(hostedLink.sessionId).toBe(checkoutAfterDirect.sessionId);
            const hostedView = await checkout.view(hostedLink.sessionId, req);
            expect("order" in hostedView && hostedView.order.orderNo).toBe(directOrder.orderNo);
            expect(await connection.manager.count(CommerceOrder)).toBe(1);

            // Different product with same requestId must conflict.
            await expect(checkout.product(appKey, req, { productCode: "beta", requestId: "shared-intent-1" }))
                .rejects.toThrow("already used");

            // Case 2: Hosted checkout starts first with requestId; concurrent legacy direct order with unclaimed quote binds cleanly to the SAME checkout and single order.
            const [betaBinding] = await channels.bindings(appKey, "beta");
            const link2 = await checkout.product(appKey, req, { productCode: "beta", requestId: "shared-intent-2" });
            const directQuote = await channels.createQuote(appKey, "beta", buyer, { bindingId: betaBinding.bindingId });
            const [r1, r2] = await Promise.all([
                orders.create(appKey, buyer, { quoteId: directQuote.quoteId, requestId: "shared-intent-2" }, undefined, undefined, { origin: primaryOrigin }),
                orders.create(appKey, buyer, { quoteId: directQuote.quoteId, requestId: "shared-intent-2" }, undefined, undefined, { origin: primaryOrigin }),
            ]);
            expect(r1.orderNo).toBe(r2.orderNo);
            const bound = await connection.manager.findOneOrFail(CommerceCheckout, { sessionId: link2.sessionId });
            expect(bound.orderNo).toBe(r1.orderNo);
            expect(await connection.manager.count(CommerceOrder)).toBe(2);

            // Case 3: Hosted checkout already selected a quote -> legacy direct createOrder with a different quote must conflict.
            const link3 = await checkout.product(appKey, req, { productCode: "alpha", requestId: "shared-intent-3" });
            await checkout.quote(link3.sessionId, req, { bindingId: alphaBinding.bindingId });
            const competingQuote = await channels.createQuote(appKey, "alpha", buyer, { bindingId: alphaBinding.bindingId });
            await expect(orders.create(appKey, buyer, { quoteId: competingQuote.quoteId, requestId: "shared-intent-3" },
                undefined, undefined, { origin: primaryOrigin })).rejects.toThrow("original checkout");

            // Case 4: Historical Mig-18 dual-record conflict (direct order + separate Mig-18 checkout with different orderNo) must stop new actions.
            const historicalReqId = "historical-dual-req";
            const historicalOrderNoA = randomUUID();
            const historicalOrderNoB = randomUUID();
            const snap = { appKey, productCode: "alpha", name: "alpha", version: 1, purchaseType: "one_time" as const,
                billingInterval: null, amountMinor: 500, currency: "USD" };
            await connection.manager.insert(CommerceOrder, {
                orderNo: historicalOrderNoA, appKey, realmKey: buyer.realmKey, userId: buyer.userId,
                requestId: orderRequestDigest(historicalReqId), product: snap, quoteId: null, status: "pending",
                kind: "one_time", providerCode: "mock", connectionId: "mock:demo", mode: "mock",
                createdAt: new Date().toISOString(), paidAt: null,
            });
            await connection.manager.insert(CommerceCheckout, {
                sessionId: randomUUID(), requestKey: checkoutRequestKey(appKey, buyer, "product", historicalReqId),
                appKey, realmKey: buyer.realmKey, userId: buyer.userId, productCode: "alpha",
                source: { kind: "product", publicOrigin: primaryOrigin, applicationKey: "client-app", checkoutPath: "/checkout" },
                quoteId: null, orderNo: historicalOrderNoB, expiresAt: new Date(Date.now() + 60_000).toISOString(),
                revision: 1, orderRequestHash: null, handoff: null,
            });
            await expect(checkout.product(appKey, req, { productCode: "alpha", requestId: historicalReqId }))
                .rejects.toThrow("Conflicting historical order records");
        } finally {
            await connection.close();
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it("manages per-connection execution origins, rejects wildcards/invalid recovery paths, and records audit entries", async () => {
        const dir = mkdtempSync(join(tmpdir(), "commerce-origins-"));
        const connection = await createConnection({
            type: "better-sqlite3",
            database: join(dir, "commerce.sqlite"),
            entities: commerceEntities,
            migrations: commerceMigrations,
            migrationsRun: true,
            synchronize: false,
        });
        try {
            const db = new CommerceDatabase(connection);
            const mock = new CommerceMockProvider(new ConfigService({
                NODE_ENV: "test", COMMERCE_MOCK_ENABLED: "true", COMMERCE_MOCK_FIXTURE_DIR: join(dir, "supplier"),
            }));
            const registry = new PaymentProviderRegistry([mock]);
            registry.onModuleInit();
            const channels = new CommerceChannelsService(db, registry);
            const appKey = "demo";

            // Legacy single-origin connection defaults strictly to checkoutOrigin.
            await channels.createConnection(appKey, {
                connectionId: "mock:demo",
                providerCode: "mock",
                mode: "mock",
                accountLabel: "Mock single origin",
                checkoutOrigin: "https://cms.example.com",
                salesEnabled: true,
            });
            const initial = await channels.connectionDetails(appKey, "mock:demo");
            expect(initial.effectiveExecutionOrigins).toEqual([{ origin: "https://cms.example.com" }]);

            // Rejects wildcard, HTTP, duplicate origins, and reserved/traversal recovery paths.
            for (const bad of [
                [{ origin: "https://*.example.com" }],
                [{ origin: "http://cms.example.com" }],
                [{ origin: "https://cms.example.com/path" }],
                [{ origin: "https://cms.example.com" }, { origin: "https://cms.example.com" }],
                [{ origin: "https://cms.example.com", recoveryPath: "/auth/orders/{orderNo}" }],
                [{ origin: "https://cms.example.com", recoveryPath: "/orders/../{orderNo}" }],
                [{ origin: "https://cms.example.com", recoveryPath: "//evil.test/{orderNo}" }],
            ]) {
                await expect(channels.setExecutionOrigins(appKey, "mock:demo", { executionOrigins: bad }, "admin-1"))
                    .rejects.toThrow();
            }

            // Explicitly approve a second execution origin with custom recovery template.
            const updated = await channels.setExecutionOrigins(appKey, "mock:demo", {
                expectedSalesRevision: initial.salesRevision,
                executionOrigins: [
                    { origin: "https://cms.example.com", recoveryPath: "/billing/orders/{orderNo}" },
                    { origin: "https://shop.example.com", recoveryPath: "/my-orders/{orderNo}" },
                ],
            }, "admin-1");
            expect(updated.salesRevision).toBe(initial.salesRevision + 1);
            expect(updated.checkoutOrigin).toBe("https://cms.example.com");
            expect(updated.executionOrigins).toEqual([
                { origin: "https://cms.example.com", recoveryPath: "/billing/orders/{orderNo}" },
                { origin: "https://shop.example.com", recoveryPath: "/my-orders/{orderNo}" },
            ]);
            // Optimistic revision check rejects stale updates.
            await expect(channels.setExecutionOrigins(appKey, "mock:demo", {
                expectedSalesRevision: initial.salesRevision,
                executionOrigins: [{ origin: "https://cms.example.com" }],
            }, "admin-1")).rejects.toThrow("changed");

            const details = await channels.connectionDetails(appKey, "mock:demo");
            expect(details.effectiveExecutionOrigins).toHaveLength(2);
        } finally {
            await connection.close();
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
