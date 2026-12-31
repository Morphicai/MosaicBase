import "reflect-metadata";
import { createHmac, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Connection, createConnection } from "typeorm";
import { ExecutionContext } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Reflector } from "@nestjs/core";
import { IntrospectAuthGuard } from "@mosaic-base/service-auth-guard";
import {
    ALLOW_ANONYMOUS_KEY,
    ALLOW_NO_PERM_KEY,
    CLIENT_USER_AUTH_KEY,
    PERM_CODE_KEY,
    PERM_RESOURCE_KEY,
    REQUIRED_GRANT_KEY,
    SERVICE_AUTH_KEY,
    SUPER_ADMIN_KEY,
} from "../../shared/decorators/auth.decorators";
import { commerceMigrations } from "../../database.config";
import { DatabaseOrderEventSink } from "../order/services/database-order-event.sink";
import { OrderEventService } from "../order/services/order-event.service";
import { PaymentProviderRegistry } from "../order/services/payment-provider-registry.service";
import { CommerceAccess } from "./commerce.access";
import { CommerceCatalogService } from "./commerce-catalog.service";
import { CommerceChannelsService } from "./commerce-channels.service";
import { CommerceDatabase } from "./commerce.database";
import { CommerceDeliveryService } from "./commerce-delivery.service";
import { CommerceAppAudit, CommerceAppRecord, CommerceEvent, commerceEntities } from "./commerce.entity";
import { CommerceVerificationController } from "./commerce.controller";
import { CommerceFulfillmentService } from "./commerce-fulfillment.service";
import { CommerceNotifications } from "./commerce-notifications";
import { CommerceOrderService } from "./commerce-order.service";
import { CommercePaymentService } from "./commerce-payment.service";
import { CommerceRefundsService } from "./commerce-refunds.service";
import { CommerceRecoveryService } from "./commerce-recovery.service";
import { CommerceSubscriptionService } from "./commerce-subscription.service";
import { CommerceMockProvider } from "./mock-payment.provider";
import { PaddlePaymentProvider } from "./paddle-payment.provider";

const SELLER_ID = "slr_" + "a".repeat(26);
const PRODUCT_ID = "pro_" + "b".repeat(26);
const OTHER_PRODUCT_ID = "pro_" + "z".repeat(26);
const PRICE_EXCL_ID = "pri_" + "c".repeat(26);
const PRICE_MONTHLY_ID = "pri_" + "m".repeat(26);
const PRICE_REPLACEMENT_MONTHLY_ID = "pri_" + "n".repeat(26);
const SUBSCRIPTION_ID = "sub_" + "s".repeat(26);
const PRICE_INCL_ID = "pri_" + "d".repeat(26);
const CUSTOMER_ID = "ctm_" + "e".repeat(26);
const ADDRESS_ID = "add_" + "f".repeat(26);
const LINE_ITEM_ID = "txnitm_" + "g".repeat(26);
const WEBHOOK_SECRET = "paddle-sandbox-webhook-test-secret";
const API_KEY = "paddle-sandbox-api-key-test";
const CLIENT_TOKEN = "test_sandbox_client_token";
const SHOP_ORIGIN = "https://shop.example.test";
const APP_KEY = "demo";
const CONN_ID = "paddle-sandbox";
const CONN_ID_ALT = "paddle-sandbox-alt";
const LIVE_ID = "paddle-live";
const LIVE_SELLER = "slr_" + "l".repeat(26);
const LIVE_KEY = "fixture-live-key";
const LIVE_TOKEN = "live_fixture";
const LIVE_TOKEN_ID = "ctkn_" + "l".repeat(26);
const LIVE_NOTIFICATION = "ntfset_" + "l".repeat(26);
const LIVE_HOOK_URL = `${SHOP_ORIGIN}/api/commerce/v1/webhooks/paddle/${APP_KEY}/${LIVE_ID}`;
const LIVE_SECRET = "live-fixture-webhook";
const BUSINESS_SERVICE = "entitlement-svc";
const BUYER = { realmKey: "default-client", userId: "buyer-paddle-1" };
const BILLING = { email: "buyer@example.test", countryCode: "US", postalCode: "10001" };

function signPaddleWebhook(body: Buffer, secret = WEBHOOK_SECRET, offsetSeconds = 0) {
    const timestamp = Math.floor(Date.now() / 1000) + offsetSeconds;
    const hmac = createHmac("sha256", secret).update(`${timestamp}:`).update(body).digest("hex");
    return `ts=${timestamp};h1=${hmac}`;
}

function jsonResponse(payload: unknown): Response {
    return { ok: true, status: 200, json: async () => payload } as Response;
}

describe("Paddle one-time checkout, signed webhook, fulfillment handoff and refund-change loop", () => {
    const originalFetch = globalThis.fetch;
    let dir: string;
    let connection: Connection;
    let catalog: CommerceCatalogService;
    let channels: CommerceChannelsService;
    let orders: CommerceOrderService;
    let payments: CommercePaymentService;
    let fulfillment: CommerceFulfillmentService;
    let delivery: CommerceDeliveryService;
    let refunds: CommerceRefundsService;
    let recovery: CommerceRecoveryService;
    let notifications: CommerceNotifications;
    let subscriptions: CommerceSubscriptionService;
    let access: CommerceAccess;

    // Stateful Paddle Sandbox REST stub
    let productStatus: "active" | "archived" = "active";
    let previewSubtotal = "700";
    let previewTax = "62";
    let previewTotal = "762";
    let previewFails = false;
    let failNextTransactionCreateAfterWrite = false;
    let failNextTransactionBeforeSend = false;
    let failNextAdjustmentCreateAfterWrite = false;
    let transactionLookupIncomplete = false;
    let duplicateReturnTxnId: string | null = null;
    let transactionCreateCalls = 0;
    let adjustmentCreateCalls = 0;
    let liveKeyFile: string;
    let liveSecretFile: string;
    let transactions = new Map<string, any>();
    let adjustments = new Map<string, any>();
    let remoteSubscription: any = null;
    let monthlyTaxMode = "external";
    let customers = new Map<string, any>();
    let txnCounter = 0;
    let adjCounter = 0;

    function nextPaddleId(prefix: string, seq: number) {
        return `${prefix}_${String(seq).padStart(26, "0")}`;
    }

    function installPaddleStub() {
        globalThis.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
            const method = (init?.method ?? "GET").toUpperCase();
            const body = init?.body ? JSON.parse(String(init.body)) : undefined;

            const live = url.hostname === "api.paddle.com";
            if (!live && url.hostname !== "sandbox-api.paddle.com") {
                throw new Error(`Unexpected external host: ${url.hostname}`);
            }
            if ((init?.headers as Record<string, string>)?.Authorization !== `Bearer ${live ? LIVE_KEY : API_KEY}`) {
                return new Response(null, { status: 401 });
            }
            if (url.pathname === "/") {
                return jsonResponse({
                    data: {
                        api: { environment: live ? "production" : "sandbox" },
                        caller: {
                            auth_type: "api_key",
                            account: { id: live ? LIVE_SELLER : SELLER_ID },
                            permissions: ["transaction.write", "customer.write", "address.write", "payment_method.read", "adjustment.write",
                                "transaction.read", "adjustment.read", "subscription.read", "subscription.write"],
                        },
                    },
                });
            }
            if (live && url.pathname === "/settings/checkout-url") {
                return jsonResponse({ data: { default_url: SHOP_ORIGIN + "/shop" } });
            }
            if (live && url.pathname === "/client-tokens/" + LIVE_TOKEN_ID) {
                return jsonResponse({ data: { status: "active", token: LIVE_TOKEN } });
            }
            if (live && url.pathname === "/notification-settings/" + LIVE_NOTIFICATION) {
                return jsonResponse({ data: { destination: LIVE_HOOK_URL, active: true, type: "url", api_version: 1,
                    traffic_source: "platform", endpoint_secret_key: LIVE_SECRET,
                    subscribed_events: [{ name: "transaction.completed" }, { name: "adjustment.updated" }] } });
            }
            if (live && url.pathname === "/checkout-domains") {
                return jsonResponse({ data: [{ domain: new URL(SHOP_ORIGIN).hostname, status: "approved" }] });
            }
            if (url.pathname === "/settings/checkout-features") {
                return jsonResponse({ data: { saved_payment_methods_enabled: false } });
            }
            if (url.pathname === "/products") {
                return jsonResponse({
                    data: [{ id: PRODUCT_ID, name: "Token Pack", status: productStatus }],
                    meta: { pagination: { has_more: false } },
                });
            }
            if (url.pathname === `/products/${PRODUCT_ID}`) {
                return jsonResponse({ data: { id: PRODUCT_ID, name: "Token Pack", status: productStatus } });
            }
            if (url.pathname === `/products/${OTHER_PRODUCT_ID}`) {
                return jsonResponse({ data: { id: OTHER_PRODUCT_ID, name: "Other Product", status: "active" } });
            }
            if (url.pathname === "/prices") {
                return jsonResponse({
                    data: [
                        {
                            id: PRICE_EXCL_ID, product_id: PRODUCT_ID, name: "USD Excl", status: "active",
                            billing_cycle: null, trial_period: null, tax_mode: "external",
                            unit_price: { amount: "700", currency_code: "USD" },
                        },
                        {
                            id: PRICE_INCL_ID, product_id: PRODUCT_ID, name: "USD Incl", status: "active",
                            billing_cycle: null, trial_period: null, tax_mode: "internal",
                            unit_price: { amount: "700", currency_code: "USD" },
                        },
                    ],
                    meta: { pagination: { has_more: false } },
                });
            }
            if (url.pathname === `/prices/${PRICE_EXCL_ID}`) {
                return jsonResponse({
                    data: {
                        id: PRICE_EXCL_ID, product_id: PRODUCT_ID, name: "USD Excl", status: "active",
                        billing_cycle: null, trial_period: null, tax_mode: "external",
                        unit_price: { amount: "700", currency_code: "USD" },
                    },
                });
            }
            if (url.pathname === `/prices/${PRICE_INCL_ID}`) {
                return jsonResponse({
                    data: {
                        id: PRICE_INCL_ID, product_id: PRODUCT_ID, name: "USD Incl", status: "active",
                        billing_cycle: null, trial_period: null, tax_mode: "internal",
                        unit_price: { amount: "700", currency_code: "USD" },
                    },
                });
            }
            if ([PRICE_MONTHLY_ID, PRICE_REPLACEMENT_MONTHLY_ID].some(price => url.pathname === `/prices/${price}`)) {
                const original = url.pathname.endsWith(PRICE_MONTHLY_ID);
                return jsonResponse({ data: {
                    id: original ? PRICE_MONTHLY_ID : PRICE_REPLACEMENT_MONTHLY_ID,
                    product_id: PRODUCT_ID, name: "USD Monthly", status: "active",
                    billing_cycle: { interval: "month", frequency: 1 }, trial_period: null, tax_mode: monthlyTaxMode,
                    unit_price: { amount: original ? "700" : "800", currency_code: "USD" },
                } });
            }
            if (url.pathname === `/subscriptions/${SUBSCRIPTION_ID}` && method === "GET") {
                return remoteSubscription ? jsonResponse({ data: remoteSubscription }) : new Response(null, { status: 404 });
            }
            if (url.pathname === `/subscriptions/${SUBSCRIPTION_ID}/cancel` && method === "POST") {
                expect(body).toEqual({ effective_from: "next_billing_period" });
                remoteSubscription = { ...remoteSubscription, updated_at: "2027-04-05T00:00:00.123457Z",
                    next_billed_at: null, scheduled_change: { action: "cancel", effective_at: remoteSubscription.current_billing_period.ends_at } };
                return jsonResponse({ data: remoteSubscription });
            }
            if (url.pathname === "/transactions/preview" && method === "POST") {
                if (previewFails) return new Response(null, { status: 503 });
                const priceId = body.items[0].price_id;
                const totals = priceId === PRICE_INCL_ID
                    ? { subtotal: "643", tax: "57", total: "700", grand_total: "700", discount: "0", credit: "0", currency_code: "USD" }
                    : { subtotal: previewSubtotal, tax: previewTax, total: previewTotal, grand_total: previewTotal, discount: "0", credit: "0", currency_code: "USD" };
                return jsonResponse({
                    data: {
                        currency_code: "USD",
                        details: {
                            totals,
                            line_items: [{ price_id: priceId, quantity: 1, product: { id: PRODUCT_ID } }],
                        },
                    },
                });
            }
            if (url.pathname === "/customers" && method === "GET") {
                const email = url.searchParams.get("email") ?? "";
                const existing = customers.get(email);
                return jsonResponse({ data: existing ? [existing] : [] });
            }
            if (url.pathname === "/customers" && method === "POST") {
                const record = { id: CUSTOMER_ID, email: body.email, status: "active", custom_data: body.custom_data };
                customers.set(body.email, record);
                return jsonResponse({ data: record });
            }
            if (url.pathname === `/customers/${CUSTOMER_ID}/addresses` && method === "POST") {
                return jsonResponse({
                    data: { id: ADDRESS_ID, customer_id: CUSTOMER_ID, country_code: body.country_code, postal_code: body.postal_code },
                });
            }
            if (url.pathname === `/customers/${CUSTOMER_ID}/payment-methods` && method === "GET") {
                return jsonResponse({ data: [] });
            }
            if (url.pathname === "/transactions" && method === "POST") {
                transactionCreateCalls += 1;
                const id = duplicateReturnTxnId ?? nextPaddleId("txn", ++txnCounter);
                const forced = duplicateReturnTxnId !== null;
                duplicateReturnTxnId = null;
                const priceId = body.items[0].price_id;
                const totals = priceId === PRICE_INCL_ID
                    ? { subtotal: "643", tax: "57", grand_total: "700", discount: "0", credit: "0" }
                    : { subtotal: previewSubtotal, tax: previewTax, grand_total: previewTotal, discount: "0", credit: "0" };
                const record = {
                    id,
                    status: "billed",
                    currency_code: "USD",
                    origin: "api",
                    collection_mode: "automatic",
                    customer_id: body.customer_id,
                    address_id: body.address_id,
                    custom_data: body.custom_data,
                    ...(priceId === PRICE_MONTHLY_ID && { items: [{ quantity: 1, price: { id: priceId, product_id: PRODUCT_ID,
                        tax_mode: monthlyTaxMode, unit_price: { amount: "700", currency_code: "USD" } } }] }),
                    details: {
                        totals,
                        line_items: [{ id: LINE_ITEM_ID, price_id: priceId, quantity: 1, product: { id: PRODUCT_ID } }],
                    },
                    payments: [],
                };
                if (!forced) transactions.set(id, record);
                if (failNextTransactionCreateAfterWrite) {
                    failNextTransactionCreateAfterWrite = false;
                    throw new Error("Simulated network drop after Paddle created transaction");
                }
                return jsonResponse({ data: record });
            }
            if (url.pathname === "/transactions" && method === "GET") {
                return jsonResponse({
                    data: [...transactions.values()].filter(row => !url.searchParams.has("subscription_id") ||
                        row.subscription_id === url.searchParams.get("subscription_id") && row.origin === "subscription_recurring"),
                    meta: { pagination: { has_more: transactionLookupIncomplete } },
                });
            }
            if (url.pathname.startsWith("/transactions/") && method === "GET") {
                const id = url.pathname.slice("/transactions/".length);
                const record = transactions.get(id);
                if (!record) return new Response(null, { status: 404 });
                return jsonResponse({ data: record });
            }
            if (url.pathname === "/adjustments" && method === "POST") {
                adjustmentCreateCalls += 1;
                const id = nextPaddleId("adj", ++adjCounter);
                const amount = body.items[0].amount;
                const record = {
                    id,
                    transaction_id: body.transaction_id,
                    action: "refund",
                    reason: body.reason,
                    currency_code: "USD",
                    status: "pending_approval",
                    totals: { total: amount },
                };
                adjustments.set(id, record);
                if (failNextAdjustmentCreateAfterWrite) {
                    failNextAdjustmentCreateAfterWrite = false;
                    throw new Error("Simulated network drop after Paddle created adjustment");
                }
                return jsonResponse({ data: record });
            }
            if (url.pathname === "/adjustments" && method === "GET") {
                const txnId = url.searchParams.get("transaction_id");
                const matching = [...adjustments.values()].filter(row => row.transaction_id === txnId);
                return jsonResponse({ data: matching, meta: { pagination: { has_more: false } } });
            }
            throw new Error(`Unhandled Paddle stub call: ${method} ${url.pathname}${url.search}`);
        }) as typeof fetch;
    }

    beforeEach(async () => {
        dir = mkdtempSync(join(tmpdir(), "mosaic-paddle-loop-"));
        productStatus = "active";
        previewSubtotal = "700";
        previewTax = "62";
        previewTotal = "762";
        previewFails = false;
        failNextTransactionCreateAfterWrite = false;
        failNextTransactionBeforeSend = false;
        failNextAdjustmentCreateAfterWrite = false;
        transactionLookupIncomplete = false;
        duplicateReturnTxnId = null;
        transactionCreateCalls = 0;
        adjustmentCreateCalls = 0;
        transactions = new Map();
        adjustments = new Map();
        remoteSubscription = null;
        monthlyTaxMode = "external";
        customers = new Map();
        txnCounter = 0;
        adjCounter = 0;
        installPaddleStub();

        connection = await createConnection({
            type: "better-sqlite3",
            database: join(dir, "commerce.sqlite"),
            entities: commerceEntities,
            migrations: commerceMigrations,
            migrationsRun: true,
            synchronize: false,
        });
        const db = new CommerceDatabase(connection);
        liveKeyFile = join(dir, "live-api-key");
        liveSecretFile = join(dir, "live-notification-secret");
        writeFileSync(liveKeyFile, LIVE_KEY, { mode: 0o600 });
        writeFileSync(liveSecretFile, LIVE_SECRET, { mode: 0o600 });
        const settings = {
            NODE_ENV: "test",
            GATEWAY_CONTEXT_SECRET: "paddle-loop-cursor-secret",
            COMMERCE_MOCK_ENABLED: "true",
            COMMERCE_PADDLE_CONNECTIONS: JSON.stringify([{
                appKey: APP_KEY,
                connectionId: CONN_ID,
                mode: "sandbox",
                sellerId: SELLER_ID,
                apiKeyEnv: "COMMERCE_PADDLE_SANDBOX_API_KEY",
                webhookSecretEnv: "COMMERCE_PADDLE_SANDBOX_WEBHOOK_SECRET",
                clientToken: CLIENT_TOKEN,
            }, {
                appKey: APP_KEY,
                connectionId: CONN_ID_ALT,
                mode: "sandbox",
                sellerId: SELLER_ID,
                apiKeyEnv: "COMMERCE_PADDLE_SANDBOX_API_KEY",
                webhookSecretEnv: "COMMERCE_PADDLE_SANDBOX_WEBHOOK_SECRET",
                clientToken: CLIENT_TOKEN,
            }, {
                appKey: APP_KEY,
                connectionId: LIVE_ID,
                mode: "live",
                sellerId: LIVE_SELLER,
                apiKeyEnv: "COMMERCE_PADDLE_FIXTURE_LIVE_API_KEY",
                webhookSecretEnv: "COMMERCE_PADDLE_FIXTURE_LIVE_WEBHOOK_SECRET",
                webhookUrl: LIVE_HOOK_URL,
                notificationId: LIVE_NOTIFICATION,
                clientToken: LIVE_TOKEN,
                clientTokenId: LIVE_TOKEN_ID,
            }]),
            COMMERCE_PADDLE_FIXTURE_LIVE_API_KEY_FILE: liveKeyFile,
            COMMERCE_PADDLE_FIXTURE_LIVE_WEBHOOK_SECRET_FILE: liveSecretFile,
            COMMERCE_PADDLE_SANDBOX_API_KEY: API_KEY,
            COMMERCE_PADDLE_SANDBOX_WEBHOOK_SECRET: WEBHOOK_SECRET,
        };
        const config = new ConfigService(settings);
        delivery = new CommerceDeliveryService(db, config);
        const events = new OrderEventService(new DatabaseOrderEventSink(connection.getRepository(CommerceEvent)));
        fulfillment = new CommerceFulfillmentService(db, events);
        const mockProvider = new CommerceMockProvider(config);
        const paddleProvider = new PaddlePaymentProvider(config);
        const preparePayment = paddleProvider.preparePayment.bind(paddleProvider);
        jest.spyOn(paddleProvider, "preparePayment").mockImplementation(async (...args) => {
            const prepared = await preparePayment(...args);
            if (!failNextTransactionBeforeSend) return prepared;
            failNextTransactionBeforeSend = false;
            return { ...prepared, submit: async () => { throw new Error("Process stopped before sending the transaction"); } };
        });
        const registry = new PaymentProviderRegistry([mockProvider, paddleProvider]);
        registry.onModuleInit();
        refunds = new CommerceRefundsService(db, registry, events);
        channels = new CommerceChannelsService(db, registry);
        access = new CommerceAccess(config, db);
        catalog = new CommerceCatalogService(db, access, channels);
        orders = new CommerceOrderService(db, events, access);
        payments = new CommercePaymentService(db, registry, events, orders, fulfillment, channels);
        recovery = new CommerceRecoveryService(db, payments, refunds, events);
        subscriptions = new CommerceSubscriptionService(db, registry, events, fulfillment);
        notifications = new CommerceNotifications(db, registry, payments, refunds, subscriptions, events);

        await connection.getRepository(CommerceAppRecord).save({
            appKey: APP_KEY,
            applicationKey: "client-app",
            realmKey: "default-client",
            publicOrigin: SHOP_ORIGIN,
            shopScope: "shop",
            shopPath: "/shop",
            adminIds: ["admin-1"],
            serviceKeys: [BUSINESS_SERVICE],
            locales: ["en-US"],
            defaultLocale: "en-US",
            currencies: ["USD"],
            defaultCurrency: "USD",
            salesEnabled: true,
            revision: 1,
            legacyOneTimeEnabled: true,
        });
        await channels.createConnection(APP_KEY, {
            connectionId: CONN_ID,
            providerCode: "paddle",
            mode: "sandbox",
            accountLabel: "Sandbox Seller",
            checkoutOrigin: SHOP_ORIGIN,
            salesEnabled: true,
        }, "admin-1");
        await channels.createConnection(APP_KEY, {
            connectionId: `mock:${APP_KEY}`,
            providerCode: "mock",
            mode: "mock",
            accountLabel: "Mock Channel",
            salesEnabled: true,
        }, "admin-1");
    });

    afterEach(async () => {
        globalThis.fetch = originalFetch;
        if (connection?.isConnected) await connection.close();
        rmSync(dir, { recursive: true, force: true });
    });

    it("uses the configured Live merchant and verifies its original payment and refund after pausing sales", async () => {
        const previousEnv = process.env.NODE_ENV;
        process.env.NODE_ENV = "production";
        try {
            const live = { providerCode: "paddle", mode: "live" as const, accountLabel: "Live fixture merchant",
                connectionId: LIVE_ID, checkoutOrigin: SHOP_ORIGIN, salesEnabled: false };
            await expect(channels.createConnection(APP_KEY, { ...live, salesEnabled: true })).rejects.toThrow(/paused/i);
            await expect(channels.createConnection(APP_KEY, { ...live, connectionId: "missing-live" })).rejects.toThrow();
            await expect(channels.createConnection(APP_KEY, live)).resolves.toMatchObject({ accountId: LIVE_SELLER, salesEnabled: false });
            await expect(channels.connectionDetails(APP_KEY, LIVE_ID)).resolves.toMatchObject({
                capabilities: { subscriptions: false },
            });
            await expect(channels.setSalesEnabled(APP_KEY, CONN_ID, true)).rejects.toThrow(/readiness/i);
            await channels.setExecutionOrigins(APP_KEY, LIVE_ID, { executionOrigins: [{ origin: "https://unapproved.example.test" }] }, "admin-1");
            await expect(channels.setSalesEnabled(APP_KEY, LIVE_ID, true)).rejects.toThrow(/readiness/i);
            await expect(channels.connectionDetails(APP_KEY, LIVE_ID)).resolves.toMatchObject({
                readyForSales: false,
                operationReadiness: { catalog: "verified", checkout: "unavailable", query: "verified", refunds: "verified" },
            });
            await channels.setExecutionOrigins(APP_KEY, LIVE_ID, { executionOrigins: [{ origin: SHOP_ORIGIN }] }, "admin-1");
            await expect(channels.setSalesEnabled(APP_KEY, LIVE_ID, true)).resolves.toMatchObject({ salesEnabled: true });
            await expect(channels.connectionDetails(APP_KEY, LIVE_ID)).resolves.toMatchObject({ readyForSales: true });
            expect(transactionCreateCalls).toBe(0);

            const code = "pro-live";
            await catalog.create(APP_KEY, { productCode: code, name: "Live fixture product", fulfillmentServiceKey: BUSINESS_SERVICE });
            const binding = await channels.saveBinding(APP_KEY, code, { connectionId: LIVE_ID, enabled: true, source: "provider",
                externalProductId: PRODUCT_ID, externalPriceId: PRICE_EXCL_ID }, "admin-1");
            await catalog.update(APP_KEY, code, { status: "active" });
            await expect(channels.createQuote(APP_KEY, code, BUYER, { bindingId: binding.bindingId, demoBilling: true })).rejects.toThrow(/sandbox/i);
            const quoteInput = { bindingId: binding.bindingId, billing: BILLING };
            for (const [file, secret] of [[liveKeyFile, LIVE_KEY], [liveSecretFile, LIVE_SECRET]]) {
                writeFileSync(file, "rotated-fixture-value");
                await expect(channels.connectionDetails(APP_KEY, LIVE_ID)).resolves.toMatchObject({ readyForSales: false });
                await expect(catalog.list(APP_KEY, true)).resolves.toEqual([]);
                await expect(channels.createQuote(APP_KEY, code, BUYER, quoteInput)).rejects.toThrow(/recheck/i);
                writeFileSync(file, secret);
            }
            const quote = await channels.createQuote(APP_KEY, code, BUYER, quoteInput);
            const order = await orders.create(APP_KEY, BUYER, { quoteId: quote.quoteId, requestId: "live-original-order" });
            const started = await payments.pay(APP_KEY, order.orderNo, BUYER);
            const txnId = started.payment!.externalRef!;
            const paymentId = started.payment!.paymentId;
            const checkout = await payments.paddleCheckout(APP_KEY, order.orderNo, paymentId, BUYER);
            expect(checkout).toMatchObject({ mode: "live", clientToken: LIVE_TOKEN, origin: SHOP_ORIGIN });
            expect(transactionCreateCalls).toBe(1);
            await channels.setSalesEnabled(APP_KEY, LIVE_ID, false);
            await expect(channels.createQuote(APP_KEY, code, BUYER, { bindingId: binding.bindingId, billing: BILLING })).rejects.toThrow();
            transactions.set(txnId, { ...transactions.get(txnId), status: "completed",
                payments: [{ status: "captured", amount: "762", payment_attempt_id: "pay_fixture_live",
                    captured_at: new Date(Date.now() + 2000).toISOString() }] });
            const body = Buffer.from(JSON.stringify({ event_id: "evt_" + "l".repeat(26), event_type: "transaction.completed",
                data: { id: txnId, custom_data: { mosaic: { appId: APP_KEY, connectionId: LIVE_ID, attemptId: paymentId } } } }));
            await expect(notifications.receivePaddle(APP_KEY, LIVE_ID, body, signPaddleWebhook(body))).rejects.toThrow(/verified/i);
            for (let i = 0; i < 2; i++) await notifications.receivePaddle(APP_KEY, LIVE_ID, body, signPaddleWebhook(body, LIVE_SECRET));
            await notifications.processBatch();
            await expect(orders.get(APP_KEY, order.orderNo, BUYER)).resolves.toMatchObject({
                status: "paid", payment: { paymentId, externalRef: txnId, mode: "live" },
            });

            const refund = await refunds.request(APP_KEY, order.orderNo, "admin-1", {
                requestId: "651332c9-752c-43fb-b3ae-3d0e54cd017f", reason: "Live fixture refund", amountMinor: 200,
            });
            const adjustment = [...adjustments.values()][0];
            adjustments.set(adjustment.id, { ...adjustment, status: "approved" });
            const adjustmentBody = Buffer.from(JSON.stringify({
                event_id: "evt_" + "r".repeat(26), event_type: "adjustment.updated",
                data: { id: adjustment.id, transaction_id: txnId, action: "refund",
                    reason: `[Mosaic refund ${refund.refundId}] Live fixture refund` },
            }));
            for (let i = 0; i < 2; i++) {
                await notifications.receivePaddle(APP_KEY, LIVE_ID, adjustmentBody, signPaddleWebhook(adjustmentBody, LIVE_SECRET));
            }
            await notifications.processBatch();
            await refunds.sync(APP_KEY, order.orderNo);
            expect(adjustmentCreateCalls).toBe(1);
            await expect(orders.get(APP_KEY, order.orderNo, BUYER)).resolves.toMatchObject({
                refunds: [expect.objectContaining({ refundId: refund.refundId, status: "approved", amountMinor: 200 })],
            });
            const productionDelivery = new CommerceDeliveryService(new CommerceDatabase(connection),
                new ConfigService({ NODE_ENV: "production", GATEWAY_CONTEXT_SECRET: "paddle-loop-cursor-secret" }));
            const fulfilled = await productionDelivery.fulfillmentPage(APP_KEY, BUSINESS_SERVICE);
            expect(fulfilled.items).toEqual([{ orderNo: order.orderNo, mode: "live", periodId: null }]);
            const changes = await productionDelivery.refundPage(APP_KEY, BUSINESS_SERVICE);
            expect(changes.items).toEqual([{
                orderNo: order.orderNo, refundId: refund.refundId, amountMinor: 200, currency: "USD", periodId: null, mode: "live",
            }]);
            expect((await productionDelivery.refundPage(APP_KEY, BUSINESS_SERVICE, changes.nextCursor)).items).toEqual([]);
        } finally {
            process.env.NODE_ENV = previousEnv;
        }
    });

    it("closes Paddle catalog, price-drift isolation, lost-create recovery, signed webhooks, fulfillment handoff and refund-change cursor end-to-end", async () => {
        // 1.3 & 2.1: Catalog verification, mismatched product/price rejection, dual Paddle + Mock bindings, tax-inclusive quote, and failure isolation
        const auditsBefore = await connection.getRepository(CommerceAppAudit).find({ where: { appKey: APP_KEY } });
        expect(auditsBefore.some(item => (item.configuration as any)?.action === "connection_created" && (item.configuration as any)?.connectionId === CONN_ID)).toBe(true);

        const remoteProducts = await channels.catalog(APP_KEY, CONN_ID);
        expect(remoteProducts.items).toEqual([expect.objectContaining({ externalProductId: PRODUCT_ID, status: "active" })]);
        productStatus = "archived";
        const archivedProducts = await channels.catalog(APP_KEY, CONN_ID);
        expect(archivedProducts.items).toEqual([expect.objectContaining({ externalProductId: PRODUCT_ID, status: "archived" })]);
        productStatus = "active";
        const remotePrices = await channels.catalog(APP_KEY, CONN_ID, PRODUCT_ID);
        expect((remotePrices.items as unknown as Array<{ externalPriceId: string }>).map(item => item.externalPriceId)).toEqual([PRICE_EXCL_ID, PRICE_INCL_ID]);

        await catalog.create(APP_KEY, {
            productCode: "pro-tokens",
            name: "Pro Tokens",
            fulfillmentKey: "tokens-v1",
            fulfillmentServiceKey: BUSINESS_SERVICE,
        });
        await expect(channels.saveBinding(APP_KEY, "pro-tokens", {
            connectionId: CONN_ID,
            enabled: true,
            source: "provider",
            externalProductId: OTHER_PRODUCT_ID,
            externalPriceId: PRICE_EXCL_ID,
        }, "admin-1")).rejects.toThrow(/another provider product/i);

        const paddleBinding = await channels.saveBinding(APP_KEY, "pro-tokens", {
            connectionId: CONN_ID,
            enabled: true,
            source: "provider",
            externalProductId: PRODUCT_ID,
            externalPriceId: PRICE_EXCL_ID,
        }, "admin-1");
        const mockBinding = await channels.saveBinding(APP_KEY, "pro-tokens", {
            connectionId: `mock:${APP_KEY}`,
            enabled: true,
            source: "mosaic",
            amountMinor: 700,
            currency: "USD",
        }, "admin-1");
        await catalog.update(APP_KEY, "pro-tokens", { status: "active" });

        // Tax-exclusive live quote (700 + 62 = 762)
        const initialQuote = await channels.createQuote(APP_KEY, "pro-tokens", BUYER, {
            bindingId: paddleBinding.bindingId,
            billing: BILLING,
        });
        expect(initialQuote).toMatchObject({ subtotalMinor: 700, taxMinor: 62, amountMinor: 762, currency: "USD" });

        // Tax-inclusive live quote (643 + 57 = 700)
        await catalog.create(APP_KEY, {
            productCode: "pro-tokens-incl",
            name: "Pro Tokens Tax Inclusive",
            fulfillmentKey: "tokens-v1",
            fulfillmentServiceKey: BUSINESS_SERVICE,
        });
        const inclBinding = await channels.saveBinding(APP_KEY, "pro-tokens-incl", {
            connectionId: CONN_ID,
            enabled: true,
            source: "provider",
            externalProductId: PRODUCT_ID,
            externalPriceId: PRICE_INCL_ID,
        }, "admin-1");
        await catalog.update(APP_KEY, "pro-tokens-incl", { status: "active" });
        const inclQuote = await channels.createQuote(APP_KEY, "pro-tokens-incl", BUYER, {
            bindingId: inclBinding.bindingId,
            billing: BILLING,
        });
        expect(inclQuote).toMatchObject({ subtotalMinor: 643, taxMinor: 57, amountMinor: 700, currency: "USD" });

        // Failure isolation: Paddle outage only blocks Paddle quote; Mock binding keeps quoting
        previewFails = true;
        await expect(channels.createQuote(APP_KEY, "pro-tokens", BUYER, {
            bindingId: paddleBinding.bindingId,
            billing: BILLING,
        })).rejects.toThrow();
        const mockQuote = await channels.createQuote(APP_KEY, "pro-tokens", BUYER, {
            bindingId: mockBinding.bindingId,
        });
        expect(mockQuote).toMatchObject({ amountMinor: 700, currency: "USD" });
        previewFails = false;

        // Price drift check: Paddle upstream price changes after buyer confirmed quote -> preparePayment rejects stale quote
        const driftedOrder = await orders.create(APP_KEY, BUYER, { quoteId: initialQuote.quoteId, requestId: "order-drift-1" });
        previewSubtotal = "900";
        previewTax = "80";
        previewTotal = "980";
        await expect(payments.pay(APP_KEY, driftedOrder.orderNo, BUYER)).rejects.toThrow(/price or tax changed/i);
        previewSubtotal = "700";
        previewTax = "62";
        previewTotal = "762";

        const unsubmittedOffer = await channels.createQuote(APP_KEY, "pro-tokens", BUYER, {
            bindingId: paddleBinding.bindingId, billing: BILLING,
        });
        const unsubmitted = await orders.create(APP_KEY, BUYER, {
            quoteId: unsubmittedOffer.quoteId, requestId: "recovery-before-send",
        });
        failNextTransactionBeforeSend = true;
        await expect(payments.pay(APP_KEY, unsubmitted.orderNo, BUYER)).rejects.toThrow("Process stopped");
        const beforeSend = (await orders.get(APP_KEY, unsubmitted.orderNo)).payment!;
        expect(beforeSend.status).toBe("pending");
        expect(await recovery.checkPayment(APP_KEY, unsubmitted.orderNo, beforeSend.paymentId, "admin-1"))
            .toEqual({ finding: "no_match" });
        expect(transactionCreateCalls).toBe(0);
        expect((await orders.get(APP_KEY, unsubmitted.orderNo)).payment).toMatchObject({
            paymentId: beforeSend.paymentId, status: "pending",
        });

        // 2.5, 3.1, 3.2, 3.3, 3.4: Real Paddle order -> lost create response -> recovery -> signed webhook -> fulfillment handoff
        const freshQuote = await channels.createQuote(APP_KEY, "pro-tokens", BUYER, {
            bindingId: paddleBinding.bindingId,
            billing: BILLING,
        });
        const created = await orders.create(APP_KEY, BUYER, { quoteId: freshQuote.quoteId, requestId: "order-paddle-1" });
        expect(created.status).toBe("pending");

        // Simulate lost HTTP response after Paddle created transaction
        failNextTransactionCreateAfterWrite = true;
        await expect(payments.pay(APP_KEY, created.orderNo, BUYER)).rejects.toThrow();
        expect(transactionCreateCalls).toBe(1);
        const txnId = [...transactions.keys()][0];
        expect(txnId).toMatch(/^txn_/);
        const originalPayment = (await orders.get(APP_KEY, created.orderNo)).payment!;
        const recoveryList = async () => (await recovery.list(APP_KEY, {
            kind: "payment", connectionId: CONN_ID, mode: "sandbox",
        })).items.find(item => item.id === originalPayment.paymentId);
        const start = await recoveryList();
        expect(start).toMatchObject({ id: originalPayment.paymentId, status: "pending", startedAt: expect.any(String), lastCheckedAt: null });
        expect((await recovery.list("another-app", { kind: "payment" })).items).toEqual([]);
        expect((await recovery.list(APP_KEY, { kind: "payment", mode: "live" })).items).toEqual([]);
        expect((await recovery.list(APP_KEY, { kind: "payment", minAgeMinutes: 60 })).items).toEqual([]);
        expect(JSON.stringify(start)).not.toContain(BILLING.email);
        const check = () => recovery.checkPayment(APP_KEY, created.orderNo, originalPayment.paymentId, "admin-1");
        transactionLookupIncomplete = true;
        await expect(check()).resolves.toEqual({ finding: "incomplete" });
        transactionLookupIncomplete = false;
        const otherId = nextPaddleId("txn", 38);
        transactions.set(otherId, { ...transactions.get(txnId), id: otherId });
        await expect(check()).resolves.toEqual({ finding: "conflict" });
        transactions.delete(otherId);
        await expect(check()).resolves.toEqual({ finding: "pending" });
        expect(await recoveryList()).toMatchObject({ startedAt: start.startedAt, lastCheckedAt: expect.any(String) });

        // Retry recovers the exact existing Paddle transaction without issuing a second POST /transactions
        const recoveredStart = await payments.pay(APP_KEY, created.orderNo, BUYER);
        expect(transactionCreateCalls).toBe(1);
        expect(recoveredStart.payment?.externalRef).toBe(txnId);
        expect(recoveredStart.payment?.status).toBe("pending");
        expect(recoveredStart.checkout).toMatchObject({ type: "redirect", origin: SHOP_ORIGIN });
        const paddleAction = await payments.paddleCheckout(APP_KEY, created.orderNo, recoveredStart.payment!.paymentId, BUYER);
        expect(paddleAction).toMatchObject({
            type: "paddle",
            transactionId: txnId,
            clientToken: CLIENT_TOKEN,
            mode: "sandbox",
            origin: SHOP_ORIGIN,
        });

        // Pause Paddle sales: existing pending checkout remains verifiable while new quotes are blocked
        await channels.setSalesEnabled(APP_KEY, CONN_ID, false, "admin-1");
        const auditsAfterPause = await connection.getRepository(CommerceAppAudit).find({ where: { appKey: APP_KEY } });
        expect(auditsAfterPause.some(item => (item.configuration as any)?.action === "connection_sales_disabled" && (item.configuration as any)?.connectionId === CONN_ID)).toBe(true);
        await expect(channels.createQuote(APP_KEY, "pro-tokens", BUYER, {
            bindingId: paddleBinding.bindingId,
            billing: BILLING,
        })).rejects.toThrow();

        // 3.1: Webhook signature verification rejects bad signature, tampered byte, stale ts, wrong connection
        const completedEventPayload = {
            event_id: "evt_" + "1".repeat(26),
            event_type: "transaction.completed",
            data: {
                id: txnId,
                custom_data: { mosaic: { appId: APP_KEY, attemptId: recoveredStart.payment!.paymentId } },
            },
        };
        const rawEvent = Buffer.from(JSON.stringify(completedEventPayload), "utf8");
        await expect(notifications.receivePaddle(APP_KEY, CONN_ID, rawEvent, signPaddleWebhook(rawEvent, "wrong-webhook-secret", 0))).rejects.toThrow(/verified/i);
        await expect(notifications.receivePaddle(APP_KEY, CONN_ID, Buffer.concat([rawEvent, Buffer.from(" ")]), signPaddleWebhook(rawEvent))).rejects.toThrow(/verified/i);
        await expect(notifications.receivePaddle(APP_KEY, CONN_ID, rawEvent, signPaddleWebhook(rawEvent, WEBHOOK_SECRET, -60))).rejects.toThrow(/verified/i);
        await expect(notifications.receivePaddle(APP_KEY, "unknown-conn", rawEvent, signPaddleWebhook(rawEvent))).rejects.toThrow();
        expect(await notifications.diagnostics(APP_KEY, CONN_ID)).toEqual([]);

        // 3.3: Valid full capture (USD 7.62), deliver signed webhook twice, and confirm order + fulfillment handoff
        transactions.set(txnId, {
            ...transactions.get(txnId),
            status: "ready",
            payments: [],
        });
        await payments.reconcile(APP_KEY, created.orderNo, {
            connectionId: CONN_ID,
            paymentId: recoveredStart.payment!.paymentId,
            externalRef: txnId,
        });
        const readyOrder = await orders.get(APP_KEY, created.orderNo, BUYER);
        expect(readyOrder.status).toBe("pending");
        expect(readyOrder.fulfillment).toBeNull();
        expect((await delivery.fulfillmentPage(APP_KEY, BUSINESS_SERVICE)).items).toEqual([]);

        const capturedAt = new Date(Date.now() + 2_000).toISOString();
        transactions.set(txnId, {
            ...transactions.get(txnId),
            status: "completed",
            payments: [{ status: "captured", amount: "762", payment_attempt_id: "pay_ok_1", captured_at: capturedAt }],
        });
        await notifications.receivePaddle(APP_KEY, CONN_ID, rawEvent, signPaddleWebhook(rawEvent));
        await notifications.receivePaddle(APP_KEY, CONN_ID, rawEvent, signPaddleWebhook(rawEvent));
        await notifications.processBatch();

        const paidOrder = await orders.get(APP_KEY, created.orderNo, BUYER);
        expect(paidOrder.status).toBe("paid");
        expect(paidOrder.payments).toHaveLength(1);
        expect(await recoveryList()).toBeUndefined();
        expect(paidOrder.paidAt).toBe(capturedAt);
        expect(paidOrder.payment).toMatchObject({
            status: "succeeded",
            externalRef: txnId,
            mode: "sandbox",
            amountMinor: 762,
            currency: "USD",
        });
        // Sandbox order with assigned business service does NOT auto-issue mock receipt
        expect(paidOrder.fulfillment).toMatchObject({ status: "pending", receipt: null });
        expect(await fulfillment.deliver(APP_KEY, created.orderNo)).toMatchObject({ status: "pending", receipt: null });
        expect(await notifications.diagnostics(APP_KEY, CONN_ID)).toEqual([
            expect.objectContaining({ eventId: completedEventPayload.event_id, outcome: "verified", externalRef: txnId }),
        ]);

        // 3.4: Business service reads fulfillment handoff via order:verify cursor, verifies order, and reports receipt idempotently
        const handoffPage1 = await delivery.fulfillmentPage(APP_KEY, BUSINESS_SERVICE);
        expect(handoffPage1.items).toEqual([{ orderNo: created.orderNo, periodId: null, mode: "sandbox" }]);
        expect((await delivery.fulfillmentPage(APP_KEY, BUSINESS_SERVICE, handoffPage1.nextCursor)).items).toEqual([]);
        expect((await delivery.fulfillmentPage(APP_KEY, "other-svc")).items).toEqual([]);
        await expect(delivery.fulfillmentPage(APP_KEY, "other-svc", handoffPage1.nextCursor)).rejects.toThrow(/cursor/i);
        await expect(delivery.fulfillmentPage("other-app", BUSINESS_SERVICE, handoffPage1.nextCursor)).rejects.toThrow(/cursor/i);
        await expect(delivery.refundPage(APP_KEY, BUSINESS_SERVICE, handoffPage1.nextCursor)).rejects.toThrow(/cursor/i);
        const prodDelivery = new CommerceDeliveryService(
            new CommerceDatabase(connection),
            { get: (key: string) => (key === "NODE_ENV" ? "production" : "paddle-loop-cursor-secret") } as unknown as ConfigService,
        );
        expect((await prodDelivery.fulfillmentPage(APP_KEY, BUSINESS_SERVICE)).items).toEqual([]);
        await expect(prodDelivery.fulfillmentPage(APP_KEY, BUSINESS_SERVICE, handoffPage1.nextCursor)).rejects.toThrow(/cursor/i);
        await expect(access.service(APP_KEY, { serviceIdentity: { key: "other-svc", grants: ["order:verify"] } } as any)).rejects.toThrow();
        await expect(access.service(APP_KEY, { serviceIdentity: { key: BUSINESS_SERVICE, grants: ["order:verify"] } } as any)).resolves.toBeUndefined();
        await expect(orders.requireBusinessOrder(APP_KEY, created.orderNo, BUSINESS_SERVICE)).resolves.toBeUndefined();
        await expect(fulfillment.report(APP_KEY, created.orderNo, "other-svc", "forged")).rejects.toThrow(/not found/i);

        const reported1 = await fulfillment.report(APP_KEY, created.orderNo, BUSINESS_SERVICE, "entitlement:granted:1");
        expect(reported1).toMatchObject({ status: "succeeded", attempts: 1, receipt: "entitlement:granted:1" });
        const reportedReplay = await fulfillment.report(APP_KEY, created.orderNo, BUSINESS_SERVICE, "entitlement:granted:1");
        expect(reportedReplay).toMatchObject({ status: "succeeded", attempts: 1, receipt: "entitlement:granted:1" });
        await expect(fulfillment.report(APP_KEY, created.orderNo, BUSINESS_SERVICE, "entitlement:different")).rejects.toThrow(/already been recorded/i);

        // 4.2, 4.3, 5.3: Admin Paddle partial refund -> lost response recovery -> approved webhook dedupe -> refund-change cursor -> remainder refund
        failNextAdjustmentCreateAfterWrite = true;
        const unknownRefund = await refunds.request(APP_KEY, created.orderNo, "admin-1", {
            requestId: randomUUID(),
            amountMinor: 200,
            reason: "Partial refund 1",
        });
        expect(unknownRefund.status).toBe("unknown");
        expect(adjustmentCreateCalls).toBe(1);
        const adjId1 = [...adjustments.keys()][0];

        // Recover links the exact existing Paddle Adjustment without creating a second one
        const pendingRefund = await refunds.recover(APP_KEY, created.orderNo, unknownRefund.refundId);
        expect(adjustmentCreateCalls).toBe(1);
        expect(pendingRefund).toMatchObject({
            refundId: unknownRefund.refundId,
            externalRefundId: adjId1,
            status: "pending_approval",
            amountMinor: 200,
            currency: "USD",
        });
        // Pending refund MUST NOT appear in business refund-change stream
        expect((await delivery.refundPage(APP_KEY, BUSINESS_SERVICE)).items).toEqual([]);

        // Approve adjustment at Paddle and deliver two signed adjustment.updated webhooks
        adjustments.set(adjId1, { ...adjustments.get(adjId1), status: "approved" });
        await channels.createConnection(APP_KEY, {
            connectionId: CONN_ID_ALT,
            providerCode: "paddle",
            mode: "sandbox",
            accountLabel: "Same merchant, separate connection",
            salesEnabled: false,
        });
        for (const seq of ["2", "3"]) {
            const refundWebhook = Buffer.from(JSON.stringify({
                event_id: "evt_" + seq.repeat(26),
                event_type: "adjustment.updated",
                data: {
                    id: adjId1,
                    transaction_id: txnId,
                    action: "refund",
                    reason: `[Mosaic refund ${unknownRefund.refundId}] Partial refund 1`,
                },
            }), "utf8");
            await notifications.receivePaddle(APP_KEY, CONN_ID_ALT, refundWebhook, signPaddleWebhook(refundWebhook));
            await notifications.receivePaddle(APP_KEY, CONN_ID, refundWebhook, signPaddleWebhook(refundWebhook));
        }
        await notifications.processBatch();
        const otherConnectionEvents = await notifications.diagnostics(APP_KEY, CONN_ID_ALT);
        expect(otherConnectionEvents).toHaveLength(2);
        for (const event of otherConnectionEvents) {
            expect(event).toMatchObject({ outcome: "rejected", reason: "ownership_mismatch", processedAt: expect.any(String) });
        }

        // Business refund-change cursor discovers exactly ONE approved refund; original payment and fulfillment stay intact
        const refundPage1 = await delivery.refundPage(APP_KEY, BUSINESS_SERVICE);
        expect(refundPage1.items).toEqual([{
            orderNo: created.orderNo,
            refundId: unknownRefund.refundId,
            amountMinor: 200,
            currency: "USD",
            periodId: null,
            mode: "sandbox",
        }]);
        expect((await delivery.refundPage(APP_KEY, BUSINESS_SERVICE, refundPage1.nextCursor)).items).toEqual([]);
        await expect(delivery.refundPage(APP_KEY, "other-svc", refundPage1.nextCursor)).rejects.toThrow(/cursor/i);

        // Request remaining USD 5.62 refund (562) and reject any USD 0.01 over-refund
        const remainder = await refunds.request(APP_KEY, created.orderNo, "admin-1", {
            requestId: randomUUID(),
            amountMinor: 562,
            reason: "Refund remainder",
        });
        expect(remainder).toMatchObject({ status: "pending_approval", amountMinor: 562, currency: "USD" });
        await expect(refunds.request(APP_KEY, created.orderNo, "admin-1", {
            requestId: randomUUID(),
            amountMinor: 1,
            reason: "Exceed balance",
        })).rejects.toThrow(/remaining captured payment/i);

        // Buyer, Admin, and Business views agree on original payment, fulfillment receipt, and refunds
        const buyerView = await orders.get(APP_KEY, created.orderNo, BUYER);
        const adminView = await orders.get(APP_KEY, created.orderNo);
        expect(buyerView.payment).toEqual(adminView.payment);
        expect(buyerView.fulfillment).toMatchObject({ status: "succeeded", receipt: "entitlement:granted:1" });
        expect(adminView.fulfillment).toEqual(buyerView.fulfillment);
        expect(adminView.refunds).toHaveLength(2);
        expect(adminView.refunds).toEqual(expect.arrayContaining([
            expect.objectContaining({ refundId: unknownRefund.refundId, externalRefundId: adjId1, status: "approved", amountMinor: 200 }),
            expect.objectContaining({ refundId: remainder.refundId, status: "pending_approval", amountMinor: 562 }),
        ]));
        expect(buyerView.refunds).toEqual(adminView.refunds);
    });

    it("holds a Paddle order in review on captured amount conflict without issuing fulfillment handoff (3.3)", async () => {
        await catalog.create(APP_KEY, {
            productCode: "conflict-pack",
            name: "Conflict Pack",
            fulfillmentKey: "tokens-v1",
            fulfillmentServiceKey: BUSINESS_SERVICE,
        });
        const binding = await channels.saveBinding(APP_KEY, "conflict-pack", {
            connectionId: CONN_ID,
            enabled: true,
            source: "provider",
            externalProductId: PRODUCT_ID,
            externalPriceId: PRICE_EXCL_ID,
        }, "admin-1");
        await catalog.update(APP_KEY, "conflict-pack", { status: "active" });
        const offer = await channels.createQuote(APP_KEY, "conflict-pack", BUYER, {
            bindingId: binding.bindingId,
            billing: BILLING,
        });
        const created = await orders.create(APP_KEY, BUYER, { quoteId: offer.quoteId, requestId: "order-conflict-1" });
        const started = await payments.pay(APP_KEY, created.orderNo, BUYER);
        const txnId = started.payment!.externalRef!;
        // Release checkout first so prematureCapture is false and ONLY captured amount mismatch triggers review
        await payments.paddleCheckout(APP_KEY, created.orderNo, started.payment!.paymentId, BUYER);
        const capturedAt = new Date(Date.now() + 2_000).toISOString();

        // Simulate mismatched captured amount (USD 5.00 instead of USD 7.62)
        transactions.set(txnId, {
            ...transactions.get(txnId),
            status: "completed",
            payments: [{ status: "captured", amount: "500", payment_attempt_id: "pay_mismatch", captured_at: capturedAt }],
        });
        await expect(payments.reconcile(APP_KEY, created.orderNo, {
            connectionId: CONN_ID,
            paymentId: started.payment!.paymentId,
            externalRef: txnId,
        })).rejects.toThrow(/conflicts/i);

        const after = await orders.get(APP_KEY, created.orderNo);
        const buyerAfter = await orders.get(APP_KEY, created.orderNo, BUYER);
        expect(after.status).toBe("pending");
        expect(after.verification).toBe("review");
        expect(after.receiptEvidence).toMatchObject({ amountMinor: 500, state: "captured" });
        expect(buyerAfter.receiptEvidence).toBeNull();
        expect(after.fulfillment).toBeNull();
        expect((await delivery.fulfillmentPage(APP_KEY, BUSINESS_SERVICE)).items).toEqual([]);
    });

    it("holds a Paddle order in review on premature capture even when amount matches (3.3)", async () => {
        await catalog.create(APP_KEY, {
            productCode: "premature-pack",
            name: "Premature Capture Pack",
            fulfillmentKey: "tokens-v1",
            fulfillmentServiceKey: BUSINESS_SERVICE,
        });
        const binding = await channels.saveBinding(APP_KEY, "premature-pack", {
            connectionId: CONN_ID,
            enabled: true,
            source: "provider",
            externalProductId: PRODUCT_ID,
            externalPriceId: PRICE_EXCL_ID,
        }, "admin-1");
        await catalog.update(APP_KEY, "premature-pack", { status: "active" });
        const offer = await channels.createQuote(APP_KEY, "premature-pack", BUYER, {
            bindingId: binding.bindingId,
            billing: BILLING,
        });
        const created = await orders.create(APP_KEY, BUYER, { quoteId: offer.quoteId, requestId: "order-premature-1" });
        const started = await payments.pay(APP_KEY, created.orderNo, BUYER);
        const txnId = started.payment!.externalRef!;

        // Never call payments.paddleCheckout -> providerCheckoutReleasedAt stays null, even with exact USD 7.62 capture
        transactions.set(txnId, {
            ...transactions.get(txnId),
            status: "completed",
            payments: [{ status: "captured", amount: "762", payment_attempt_id: "pay_premature", captured_at: new Date(Date.now() + 2_000).toISOString() }],
        });
        await expect(payments.reconcile(APP_KEY, created.orderNo, {
            connectionId: CONN_ID,
            paymentId: started.payment!.paymentId,
            externalRef: txnId,
        })).rejects.toThrow(/conflicts/i);

        const adminView = await orders.get(APP_KEY, created.orderNo);
        const buyerView = await orders.get(APP_KEY, created.orderNo, BUYER);
        expect(adminView.status).toBe("pending");
        expect(adminView.verification).toBe("review");
        expect(buyerView.receiptEvidence).toBeNull();
        expect(adminView.fulfillment).toBeNull();
        expect((await delivery.fulfillmentPage(APP_KEY, BUSINESS_SERVICE)).items).toEqual([]);
    });

    it.each(["external", "internal"])("settles fixed monthly %s tax purchases, renewals and period-end cancellation", async taxMode => {
        monthlyTaxMode = taxMode;
        const taxIncluded = taxMode === "internal";
        const initialAmount = taxIncluded ? 700 : 762;
        const renewalAmount = taxIncluded ? 700 : 770;
        if (taxIncluded) {
            previewSubtotal = "643";
            previewTax = "57";
            previewTotal = "700";
        }
        await catalog.create(APP_KEY, { productCode: "monthly", name: "Monthly access", purchaseType: "subscription",
            fulfillmentKey: "monthly-v1", fulfillmentServiceKey: BUSINESS_SERVICE });
        const bind = (externalPriceId: string) => channels.saveBinding(APP_KEY, "monthly", { connectionId: CONN_ID, enabled: true,
            source: "provider", externalProductId: PRODUCT_ID, externalPriceId }, "admin-1");
        await expect(bind(PRICE_INCL_ID)).rejects.toThrow();
        const binding = await bind(PRICE_MONTHLY_ID);
        await catalog.update(APP_KEY, "monthly", { status: "active" });
        const quote = await channels.createQuote(APP_KEY, "monthly", BUYER, { bindingId: binding.bindingId, demoBilling: true });
        expect(quote).toMatchObject({ billingInterval: "month", amountMinor: initialAmount });
        const created = await orders.create(APP_KEY, BUYER, { quoteId: quote.quoteId, requestId: "order-monthly" });
        const started = await payments.pay(APP_KEY, created.orderNo, BUYER);
        const paymentId = started.payment!.paymentId;
        const txnId = started.payment!.externalRef!;
        await payments.paddleCheckout(APP_KEY, created.orderNo, paymentId, BUYER);

        const first = { starts_at: "2027-01-31T00:00:00.123456Z", ends_at: "2027-02-28T00:00:00.123456Z" };
        const second = { starts_at: first.ends_at, ends_at: "2027-03-31T00:00:00.123456Z" };
        const third = { starts_at: second.ends_at, ends_at: "2027-04-30T00:00:00.123456Z" };
        const custom = transactions.get(txnId).custom_data;
        transactions.set(txnId, { ...transactions.get(txnId), status: "completed", subscription_id: SUBSCRIPTION_ID,
            billing_period: null, payments: [{ status: "captured", amount: String(initialAmount), payment_attempt_id: "pay_month_1",
                captured_at: new Date(Date.now() + 2000).toISOString() }] });
        const emit = async (seq: number, type: string, data: object) => {
            const eventId = nextPaddleId("evt", seq);
            const body = Buffer.from(JSON.stringify({ event_id: eventId, event_type: type, data }));
            await notifications.receivePaddle(APP_KEY, CONN_ID, body, signPaddleWebhook(body));
            await notifications.processBatch();
            return eventId;
        };
        const firstEvent = await emit(21, "transaction.completed", { id: txnId, origin: "api", custom_data: custom });
        expect(await notifications.diagnostics(APP_KEY, CONN_ID)).toContainEqual(expect.objectContaining({ eventId: firstEvent, outcome: "pending" }));
        expect((await orders.get(APP_KEY, created.orderNo, BUYER)).status).toBe("pending");
        remoteSubscription = { id: SUBSCRIPTION_ID, status: "active", customer_id: CUSTOMER_ID, currency_code: "USD", collection_mode: "automatic",
            updated_at: first.starts_at, first_billed_at: first.starts_at, next_billed_at: first.ends_at, current_billing_period: first,
            billing_cycle: { interval: "month", frequency: 1 }, scheduled_change: null,
            items: [{ quantity: 1, recurring: true, price: { id: PRICE_MONTHLY_ID, product_id: PRODUCT_ID } }] };
        await notifications.retry(APP_KEY, CONN_ID, firstEvent);
        expect(transactionCreateCalls).toBe(1);
        const paid = await orders.get(APP_KEY, created.orderNo, BUYER);
        const subscriptionId = paid.subscriptionId!;
        expect(paid).toMatchObject({ status: "paid", subscriptionId: expect.any(String), amountMinor: initialAmount });
        expect(await subscriptions.get(APP_KEY, subscriptionId, BUYER)).toMatchObject({ paidThrough: "2027-02-28T00:00:00.123Z" });
        await expect(subscriptions.cancel(APP_KEY, subscriptionId, { ...BUYER, userId: "someone-else" })).rejects.toThrow();

        const replacement = await bind(PRICE_REPLACEMENT_MONTHLY_ID);
        expect(replacement).toMatchObject({ version: binding.version + 1, pricing: { externalPriceId: PRICE_REPLACEMENT_MONTHLY_ID } });
        const renewalId = nextPaddleId("txn", 2);
        const failure = { status: "error", amount: String(renewalAmount), payment_attempt_id: "pay_month_failure", captured_at: null };
        const renewal = { id: renewalId, status: "past_due", subscription_id: SUBSCRIPTION_ID, billing_period: second,
            origin: "subscription_recurring", customer_id: CUSTOMER_ID, collection_mode: "automatic", currency_code: "USD", custom_data: custom,
            items: transactions.get(txnId).items,
            details: { ...transactions.get(txnId).details, totals: { subtotal: taxIncluded ? "630" : "700", tax: "70",
                grand_total: String(renewalAmount), discount: "0", credit: "0" } },
            payments: [failure] };
        transactions.set(renewalId, renewal);
        remoteSubscription = { ...remoteSubscription, status: "past_due", updated_at: second.starts_at, current_billing_period: second, next_billed_at: second.ends_at };
        await emit(22, "transaction.payment_failed", { id: renewalId, origin: "subscription_recurring",
            subscription_id: SUBSCRIPTION_ID, custom_data: custom });
        const unpaid = await subscriptions.get(APP_KEY, subscriptionId, BUYER);
        expect(unpaid).toMatchObject({ status: "past_due", paidThrough: "2027-02-28T00:00:00.123Z" });
        const renewedOrder = unpaid.periods[1].orderNo;
        const newerId = nextPaddleId("txn", 3);
        const capture = { status: "captured", amount: String(renewalAmount), payment_attempt_id: "pay_month_2", captured_at: "2027-04-05T00:00:00.123456Z" };
        transactions.set(newerId, { ...renewal, id: newerId, billing_period: third, status: "completed",
            payments: [{ ...capture, payment_attempt_id: "pay_month_3", captured_at: third.starts_at }] });
        remoteSubscription = { ...remoteSubscription, status: "active", updated_at: third.starts_at,
            current_billing_period: third, next_billed_at: third.ends_at };
        const newerEvent = { id: newerId, origin: "subscription_recurring", subscription_id: SUBSCRIPTION_ID, custom_data: custom };
        await emit(23, "transaction.completed", newerEvent);
        const newer = await subscriptions.get(APP_KEY, subscriptionId, BUYER);
        expect(newer.paidThrough).toBe("2027-04-30T00:00:00.123Z");
        expect(newer.periods[1]).toMatchObject({ orderNo: renewedOrder, paidAt: null });
        transactions.set(renewalId, { ...renewal, status: "completed", payments: [failure, capture] });
        remoteSubscription = { ...remoteSubscription, updated_at: capture.captured_at };
        const beforeCancel = remoteSubscription;
        const renewalEvent = { id: renewalId, origin: "subscription_recurring", subscription_id: SUBSCRIPTION_ID, custom_data: custom };
        await emit(24, "transaction.completed", renewalEvent);
        await emit(24, "transaction.completed", renewalEvent);
        expect(await orders.get(APP_KEY, renewedOrder, BUYER)).toMatchObject({ status: "paid", amountMinor: renewalAmount });
        const canceled = await subscriptions.cancel(APP_KEY, subscriptionId, BUYER);
        expect(canceled).toMatchObject({ status: "active", cancelEffectiveAt: "2027-04-30T00:00:00.123Z", paidThrough: newer.paidThrough });
        remoteSubscription = beforeCancel;
        await emit(25, "subscription.updated", { id: SUBSCRIPTION_ID, custom_data: custom });
        const adminView = await subscriptions.getAdmin(APP_KEY, subscriptionId);
        const verifier = new CommerceVerificationController(access, orders, payments, subscriptions, delivery,
            catalog, refunds, fulfillment, channels, null as never);
        const businessRequest = { serviceIdentity: { key: BUSINESS_SERVICE, grants: ["order:verify"] } } as Parameters<typeof verifier.subscription>[2];
        const businessView = (await verifier.subscription(APP_KEY, subscriptionId, businessRequest)).data;
        const coverage = { mode: "sandbox", cancelEffectiveAt: canceled.cancelEffectiveAt, paidThrough: newer.paidThrough, periods: canceled.periods };
        for (const view of [await subscriptions.get(APP_KEY, subscriptionId, BUYER), adminView, businessView]) {
            expect(view).toMatchObject(coverage);
        }
        const handoff = await delivery.fulfillmentPage(APP_KEY, BUSINESS_SERVICE);
        expect(handoff.items).toHaveLength(3);
        expect(handoff.items).toEqual(expect.arrayContaining(canceled.periods.map(({ orderNo, periodId }) => ({ orderNo, periodId, mode: "sandbox" }))));
        expect((await notifications.diagnostics(APP_KEY, CONN_ID)).map(item => item.outcome)).toEqual(Array(5).fill("verified"));
        const duplicateId = nextPaddleId("txn", 4);
        transactions.set(duplicateId, { ...transactions.get(renewalId), id: duplicateId });
        await expect(subscriptions.sync(APP_KEY, subscriptionId)).rejects.toThrow(/existing billing period/);
        expect((await delivery.fulfillmentPage(APP_KEY, BUSINESS_SERVICE)).items).toEqual(handoff.items);
        transactions.delete(duplicateId);
        remoteSubscription = { ...remoteSubscription, status: "canceled", updated_at: third.ends_at, canceled_at: third.ends_at,
            current_billing_period: null, next_billed_at: null, scheduled_change: null };
        await emit(26, "subscription.canceled", { id: SUBSCRIPTION_ID, custom_data: custom });
        expect(await subscriptions.getAdmin(APP_KEY, subscriptionId)).toMatchObject({ ...coverage, status: "canceled", nextChargeAt: null });
        expect((await notifications.diagnostics(APP_KEY, CONN_ID)).map(item => item.outcome)).toEqual(Array(6).fill("verified"));
    });

    it("closes tax-inclusive Paddle USD 7.00 checkout, signed webhook settlement, fulfillment handoff and dashboard-initiated refund sync", async () => {
        await catalog.create(APP_KEY, {
            productCode: "incl-loop-pack",
            name: "Tax-Inclusive Pack",
            fulfillmentKey: "tokens-v1",
            fulfillmentServiceKey: BUSINESS_SERVICE,
        });
        const binding = await channels.saveBinding(APP_KEY, "incl-loop-pack", {
            connectionId: CONN_ID,
            enabled: true,
            source: "provider",
            externalProductId: PRODUCT_ID,
            externalPriceId: PRICE_INCL_ID,
        }, "admin-1");
        await catalog.update(APP_KEY, "incl-loop-pack", { status: "active" });

        const quote = await channels.createQuote(APP_KEY, "incl-loop-pack", BUYER, {
            bindingId: binding.bindingId,
            billing: BILLING,
        });
        expect(quote).toMatchObject({ subtotalMinor: 643, taxMinor: 57, amountMinor: 700, currency: "USD" });

        const created = await orders.create(APP_KEY, BUYER, { quoteId: quote.quoteId, requestId: "order-incl-1" });
        const started = await payments.pay(APP_KEY, created.orderNo, BUYER);
        const txnId = started.payment!.externalRef!;
        await payments.paddleCheckout(APP_KEY, created.orderNo, started.payment!.paymentId, BUYER);

        const capturedAt = new Date(Date.now() + 2_000).toISOString();
        transactions.set(txnId, {
            ...transactions.get(txnId),
            status: "completed",
            payments: [{ status: "captured", amount: "700", payment_attempt_id: "pay_incl_1", captured_at: capturedAt }],
        });
        const paidPayload = {
            event_id: "evt_" + "7".repeat(26),
            event_type: "transaction.completed",
            data: { id: txnId, custom_data: { mosaic: { appId: APP_KEY, attemptId: started.payment!.paymentId } } },
        };
        const rawPaid = Buffer.from(JSON.stringify(paidPayload), "utf8");
        await notifications.receivePaddle(APP_KEY, CONN_ID, rawPaid, signPaddleWebhook(rawPaid));
        await notifications.processBatch();

        const paidOrder = await orders.get(APP_KEY, created.orderNo, BUYER);
        expect(paidOrder.status).toBe("paid");
        expect(paidOrder.amountMinor).toBe(700);
        expect(paidOrder.payment).toMatchObject({ status: "succeeded", amountMinor: 700, currency: "USD", externalRef: txnId });
        const handoff = await delivery.fulfillmentPage(APP_KEY, BUSINESS_SERVICE);
        expect(handoff.items).toEqual([{ orderNo: created.orderNo, periodId: null, mode: "sandbox" }]);

        // Dashboard-initiated refund (no [Mosaic refund <uuid>] reason prefix)
        const dashboardAdjId = "adj_" + "9".repeat(26);
        adjustments.set(dashboardAdjId, {
            id: dashboardAdjId,
            action: "refund",
            transaction_id: txnId,
            status: "pending_approval",
            reason: "Refunded directly in Paddle Dashboard",
            currency_code: "USD",
            totals: { total: "300" },
        });
        const pendingDashEvt = Buffer.from(JSON.stringify({
            event_id: "evt_" + "8".repeat(26),
            event_type: "adjustment.updated",
            data: { id: dashboardAdjId, action: "refund", transaction_id: txnId, reason: "Refunded directly in Paddle Dashboard" },
        }), "utf8");
        await notifications.receivePaddle(APP_KEY, CONN_ID, pendingDashEvt, signPaddleWebhook(pendingDashEvt));
        await notifications.processBatch();
        expect((await delivery.refundPage(APP_KEY, BUSINESS_SERVICE)).items).toEqual([]);
        const dashboardRefunds = (await orders.get(APP_KEY, created.orderNo)).refunds;
        expect(dashboardRefunds).toEqual([
            expect.objectContaining({ externalRefundId: dashboardAdjId, status: "pending_approval", amountMinor: 300, currency: "USD" }),
        ]);

        // Approve dashboard refund, deliver webhook + manual sync replay -> single refund-changes item and balance deducted
        adjustments.set(dashboardAdjId, { ...adjustments.get(dashboardAdjId), status: "approved" });
        await expect(recovery.checkRefund(APP_KEY, created.orderNo, dashboardRefunds[0].refundId, "admin-1"))
            .resolves.toMatchObject({ finding: "confirmed" });
        const approvedDashEvt = Buffer.from(JSON.stringify({
            event_id: "evt_" + "9".repeat(26),
            event_type: "adjustment.updated",
            data: { id: dashboardAdjId, action: "refund", transaction_id: txnId, reason: "Refunded directly in Paddle Dashboard" },
        }), "utf8");
        await notifications.receivePaddle(APP_KEY, CONN_ID, approvedDashEvt, signPaddleWebhook(approvedDashEvt));
        await notifications.receivePaddle(APP_KEY, CONN_ID, approvedDashEvt, signPaddleWebhook(approvedDashEvt));
        await notifications.processBatch();
        await refunds.sync(APP_KEY, created.orderNo);

        const refundStream = await delivery.refundPage(APP_KEY, BUSINESS_SERVICE);
        expect(refundStream.items).toEqual([
            expect.objectContaining({ orderNo: created.orderNo, amountMinor: 300, currency: "USD", mode: "sandbox" }),
        ]);
        expect((await delivery.refundPage(APP_KEY, BUSINESS_SERVICE, refundStream.nextCursor)).items).toEqual([]);
        // Remaining refundable balance is now USD 4.00 (700 - 300), so requesting USD 4.01 must fail
        await expect(refunds.request(APP_KEY, created.orderNo, "admin-1", {
            requestId: randomUUID(),
            amountMinor: 401,
            reason: "Exceeds remaining after dashboard refund",
        })).rejects.toThrow(/remaining/i);

        // Race safety: Admin refund lost response (status=unknown, externalRefundId=null) while list()-only sync runs first
        failNextAdjustmentCreateAfterWrite = true;
        const racingAdminRefund = await refunds.request(APP_KEY, created.orderNo, "admin-1", {
            requestId: randomUUID(),
            amountMinor: 200,
            reason: "Concurrent admin refund",
        });
        expect(racingAdminRefund.status).toBe("unknown");
        const racingAdjId = [...adjustments.keys()].find(key => key !== dashboardAdjId)!;
        adjustments.set(racingAdjId, { ...adjustments.get(racingAdjId), status: "approved" });
        // Simulate provider.query missing once right before provider.list returns the adjustment
        const paddleRefunds = (refunds as any).registry.getProvider("paddle").refunds;
        const querySpy = jest.spyOn(paddleRefunds, "query").mockResolvedValueOnce(null);
        await refunds.sync(APP_KEY, created.orderNo);
        querySpy.mockRestore();
        // Must bind onto the original racingAdminRefund without creating an orphan row or double-deducting balance
        const recoveredAfterSync = await refunds.recover(APP_KEY, created.orderNo, racingAdminRefund.refundId);
        expect(recoveredAfterSync).toMatchObject({
            refundId: racingAdminRefund.refundId,
            externalRefundId: racingAdjId,
            status: "approved",
            amountMinor: 200,
        });
        // Exact remaining USD 2.00 (700 - 300 - 200) must still be refundable (proves zero double-deduction)
        const finalRemainder = await refunds.request(APP_KEY, created.orderNo, "admin-1", {
            requestId: randomUUID(),
            amountMinor: 200,
            reason: "Exact final remainder",
        });
        expect(finalRemainder.status).toBe("pending_approval");

        // Original payment and fulfillment remain intact
        const finalOrder = await orders.get(APP_KEY, created.orderNo, BUYER);
        expect(finalOrder.status).toBe("paid");
        expect(finalOrder.payment?.amountMinor).toBe(700);
        expect(finalOrder.refunds).toHaveLength(3);
    });

    it("enforces order:verify and commerce:fulfillment:report grants via real IntrospectAuthGuard on CommerceVerificationController", async () => {
        let introspectGrants: string[] = [];
        globalThis.fetch = jest.fn(async () => jsonResponse({
            code: 200,
            data: { active: true, type: "service", service: { key: BUSINESS_SERVICE, grants: introspectGrants } },
        }));
        const reflector = new Reflector();
        const guard = new IntrospectAuthGuard(reflector, {
            get: (key: string) => (key === "MOSAIC_API_URL" ? "http://core.internal/api" : undefined),
        } as unknown as ConfigService, {
            serviceKey: "order-service",
            serviceIdentitySecret: "test-order-service-secret",
            requireClientRealm: true,
            decoratorKeys: {
                allowAnonymous: ALLOW_ANONYMOUS_KEY,
                clientUserAuth: CLIENT_USER_AUTH_KEY,
                permCode: PERM_CODE_KEY,
                permResource: PERM_RESOURCE_KEY,
                allowNoPerm: ALLOW_NO_PERM_KEY,
                superAdmin: SUPER_ADMIN_KEY,
                serviceAuth: SERVICE_AUTH_KEY,
                requiredGrant: REQUIRED_GRANT_KEY,
            },
        });
        const makeCtx = (handler: Function, token: string): ExecutionContext => ({
            getHandler: () => handler,
            getClass: () => CommerceVerificationController,
            switchToHttp: () => ({
                getRequest: () => ({ method: "GET", headers: { authorization: `Bearer ${token}` } }),
            }),
        } as unknown as ExecutionContext);

        introspectGrants = [];
        await expect(guard.canActivate(makeCtx(CommerceVerificationController.prototype.fulfillments, "tok-none"))).rejects.toThrow();
        await expect(guard.canActivate(makeCtx(CommerceVerificationController.prototype.refundChanges, "tok-none"))).rejects.toThrow();

        introspectGrants = ["order:verify"];
        await expect(guard.canActivate(makeCtx(CommerceVerificationController.prototype.fulfillments, "tok-verify"))).resolves.toBe(true);
        await expect(guard.canActivate(makeCtx(CommerceVerificationController.prototype.refundChanges, "tok-verify"))).resolves.toBe(true);
        await expect(guard.canActivate(makeCtx(CommerceVerificationController.prototype.reportFulfillment, "tok-verify"))).rejects.toThrow();

        introspectGrants = ["order:verify", "commerce:fulfillment:report"];
        await expect(guard.canActivate(makeCtx(CommerceVerificationController.prototype.reportFulfillment, "tok-both"))).resolves.toBe(true);
    });

    it("blocks cross-connection duplicate claim for the same Paddle merchant account (3.3)", async () => {
        await channels.createConnection(APP_KEY, {
            connectionId: CONN_ID_ALT,
            providerCode: "paddle",
            mode: "sandbox",
            accountLabel: "Sandbox Seller Secondary Connection",
            checkoutOrigin: SHOP_ORIGIN,
            salesEnabled: true,
        });
        await catalog.create(APP_KEY, {
            productCode: "dup-claim-pack",
            name: "Duplicate Claim Pack",
            fulfillmentKey: "tokens-v1",
            fulfillmentServiceKey: BUSINESS_SERVICE,
        });
        const bindingPrimary = await channels.saveBinding(APP_KEY, "dup-claim-pack", {
            connectionId: CONN_ID,
            enabled: true,
            source: "provider",
            externalProductId: PRODUCT_ID,
            externalPriceId: PRICE_EXCL_ID,
        }, "admin-1");
        const bindingAlt = await channels.saveBinding(APP_KEY, "dup-claim-pack", {
            connectionId: CONN_ID_ALT,
            enabled: true,
            source: "provider",
            externalProductId: PRODUCT_ID,
            externalPriceId: PRICE_EXCL_ID,
        }, "admin-1");
        await catalog.update(APP_KEY, "dup-claim-pack", { status: "active" });

        const quote1 = await channels.createQuote(APP_KEY, "dup-claim-pack", BUYER, {
            bindingId: bindingPrimary.bindingId,
            billing: BILLING,
        });
        const order1 = await orders.create(APP_KEY, BUYER, { quoteId: quote1.quoteId, requestId: "dup-claim-1" });
        const started1 = await payments.pay(APP_KEY, order1.orderNo, BUYER);
        const txnId1 = started1.payment!.externalRef!;
        await payments.paddleCheckout(APP_KEY, order1.orderNo, started1.payment!.paymentId, BUYER);
        const capturedAt = new Date(Date.now() + 2_000).toISOString();
        transactions.set(txnId1, {
            ...transactions.get(txnId1),
            status: "completed",
            payments: [{ status: "captured", amount: "762", payment_attempt_id: "pay_primary", captured_at: capturedAt }],
        });
        await payments.reconcile(APP_KEY, order1.orderNo, {
            connectionId: CONN_ID,
            paymentId: started1.payment!.paymentId,
            externalRef: txnId1,
        });
        expect((await orders.get(APP_KEY, order1.orderNo)).status).toBe("paid");

        // Second order on a second connection sharing the exact same Paddle sellerId tries to claim txnId1
        const quote2 = await channels.createQuote(APP_KEY, "dup-claim-pack", BUYER, {
            bindingId: bindingAlt.bindingId,
            billing: BILLING,
        });
        const order2 = await orders.create(APP_KEY, BUYER, { quoteId: quote2.quoteId, requestId: "dup-claim-2" });
        duplicateReturnTxnId = txnId1;
        await expect(payments.pay(APP_KEY, order2.orderNo, BUYER)).rejects.toThrow(/conflicts/i);

        const afterOrder1 = await orders.get(APP_KEY, order1.orderNo);
        const afterOrder2 = await orders.get(APP_KEY, order2.orderNo);
        expect(afterOrder1.status).toBe("paid");
        expect(afterOrder2.status).toBe("pending");
        expect(afterOrder2.verification).toBe("review");
        expect(afterOrder2.payment?.externalRef).toBeNull();
        expect(afterOrder2.fulfillment).toBeNull();
        expect((await delivery.fulfillmentPage(APP_KEY, BUSINESS_SERVICE)).items).toEqual([
            { orderNo: order1.orderNo, periodId: null, mode: "sandbox" },
        ]);
    });
});
