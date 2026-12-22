import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import makePaymentCapability from "../payment-sdk.mjs";
import { openMockStore } from "../store.mjs";

const buyer = { userId: "buyer", realmKey: "test" };
const connection = { appKey: "demo", connectionId: "connection", accountId: "mock-manual", mode: "mock", providerCode: "commerce-mock" };
const config = { apps: new Set(["demo"]), origin: "https://shop.example", refundDelay: 0, fixtures: true };

function request(connection, monthly = false) {
    return { ...connection, paymentId: "payment", orderNo: "order", attempt: 1, productCode: "pack", buyer,
        amountMinor: 700, currency: "USD", ...(monthly ? { billingInterval: "month" } : {}),
        quote: { quoteId: "quoted", productCode: "pack", connection, amountMinor: 700, currency: "USD",
            expiresAt: new Date(Date.now() + 30_000).toISOString(), pricing: { source: "mosaic" } } };
}

test("manual checkout is buyer scoped and retries the same event after a service restart", async t => {
    const dir = await mkdtemp(join(tmpdir(), "commerce-mock-store-"));
    const database = join(dir, "mock.sqlite");
    const input = request(connection);
    let store = openMockStore(database, config);
    try {
        const started = store.operations.pay(input);
        assert.equal(started.status, "pending");
        assert.throws(() => store.checkout(started.checkout.context, { ...buyer, userId: "another-buyer" }, true), { status: 404 });
        store.checkout(started.checkout.context, buyer, true);
        const [event] = store.pendingEvents();
        store.retry(event.id, event.attempts);
        store.close();
        store = openMockStore(database, config);
        const now = Date.now();
        const clock = t.mock.method(Date, "now", () => now + 501);
        const paid = store.operations.pay(input);
        assert.equal(paid.status, "succeeded");
        const pending = store.pendingEvents();
        assert.equal(pending.length, 1);
        assert.deepEqual({ ...pending[0] }, { ...event, attempts: 1 });
        assert.equal(JSON.parse(pending[0].body).externalRef, paid.externalRef);
        clock.mock.restore();
        store.acknowledge(event.id);
        assert.throws(() => store.operations.payment({ ...input, amountMinor: 1 }), { status: 409 });
        const refund = { connection, refundId: "refund", reason: "original order", externalTransactionId: paid.externalRef, amountMinor: 200, currency: "USD" };
        assert.equal(store.operations.refund(refund).status, "approved");
        assert.deepEqual(store.operations.refund(refund), store.operations["refund-status"](refund));
        assert.throws(() => store.operations.refund({ ...refund, refundId: "another-refund", amountMinor: 501 }), { status: 409 });
        assert.equal(store.pendingEvents().length, 1);
    } finally {
        store.close();
        await rm(dir, { recursive: true });
    }
});

test("expired quotes and tickets cannot collect payment and a proven closure keeps the original reference", t => {
    const store = openMockStore(":memory:", config);
    try {
        const input = request(connection);
        const expired = { ...input, quote: { ...input.quote, expiresAt: new Date(Date.now() - 1).toISOString() } };
        assert.throws(() => store.operations.pay(expired), { status: 409 });
        assert.equal(store.operations.payment(expired).externalRef, undefined);
        const pending = store.operations.pay(input);
        const clock = t.mock.method(Date, "now", () => Date.parse(input.quote.expiresAt));
        assert.throws(() => store.checkout(pending.checkout.context, buyer, true), { status: 409 });
        assert.equal(store.operations.payment(input).status, "pending");
        clock.mock.restore();
        const closed = store.operations.close(input);
        assert.equal(closed.externalRef, pending.externalRef);
        assert.equal(closed.evidence.state, "failed");
        assert.equal(store.operations.pay(input).status, "failed");
        assert.throws(() => store.checkout(pending.checkout.context, buyer, true), { status: 409 });
    } finally { store.close(); }
});

test("the exported Node capability uses persisted supplier records for payment, renewal and cancellation", async () => {
    const store = openMockStore(":memory:", config);
    try {
        const node = makePaymentCapability({ target: "node", options: { call: async (operation, body) => store.operations[operation](body) } });
        const browser = makePaymentCapability({ target: "browser", options: { scope: "commerce-provider-mock" } });
        assert.equal(typeof browser.open, "function");
        const input = request({ ...connection, accountId: "mock-automatic" }, true);
        const paid = await node.pay(input);
        assert.equal(paid.status, "succeeded");
        assert.equal(paid.checkout, undefined);
        assert.deepEqual(await node.query(input), paid);
        const binding = paid.initialSubscription.subscription;
        const failure = store.fixtureRenewal({ binding, outcome: "failed" });
        assert.equal(failure.attempts[0].status, "failed");
        const recovered = store.fixtureRenewal({ binding, outcome: "recovered" });
        assert.equal(recovered.externalTransactionId, failure.externalTransactionId);
        assert.deepEqual(recovered.attempts.map(attempt => attempt.status), ["failed", "succeeded"]);
        assert.equal((await node.subscriptions.cancelAtPeriodEnd(binding)).cancelEffectiveAt, recovered.endsAt);
        store.fixtureRenewal({ binding, outcome: "ended" });
        const canceled = await node.subscriptions.getSubscription(binding);
        assert.equal(canceled.status, "canceled");
        assert.equal(canceled.nextChargeAt, null);
        assert.equal((await node.subscriptions.listRenewals(binding)).length, 1);
    } finally { store.close(); }
});

test("catalog prices enforce the billing interval and renew on the original calendar anchor", t => {
    const cases = [
        { interval: "month", price: "monthly", start: "2024-01-31", firstEnd: "2024-02-29", renewalEnd: "2024-03-31" },
        { interval: "quarter", price: "quarterly", start: "2023-11-30", firstEnd: "2024-02-29", renewalEnd: "2024-05-30" },
        { interval: "year", price: "annual", start: "2024-02-29", firstEnd: "2025-02-28", renewalEnd: "2026-02-28" },
    ];
    const automatic = { ...connection, accountId: "mock-automatic" };
    const at = date => date + "T12:00:00.000Z";
    t.mock.timers.enable({ apis: ["Date"] });
    const store = openMockStore(":memory:", config);
    try {
        for (const { interval, price, start, firstEnd, renewalEnd } of cases) {
            t.mock.timers.setTime(Date.parse(at(start)));
            const input = { ...request(automatic), paymentId: `payment-${interval}`, billingInterval: interval };
            const pricing = { source: "provider", externalProductId: "mock-pack", externalPriceId: `mock-${price}-usd` };
            const amounts = store.operations.quote({ connection: automatic, price: pricing });
            Object.assign(input, amounts);
            Object.assign(input.quote, amounts, { pricing });
            assert.throws(() => store.operations.pay({ ...input, billingInterval: "week" }), { status: 409 });
            const otherInterval = interval === "month" ? "year" : "month";
            assert.throws(() => store.operations.pay({ ...input, billingInterval: otherInterval }), { status: 409 });
            const paid = store.operations.pay(input);
            assert.equal(paid.initialSubscription.transaction.endsAt, at(firstEnd));
            assert.throws(() => store.operations.payment({ ...input, billingInterval: otherInterval }), { status: 409 });
            const binding = paid.initialSubscription.subscription;
            const renewal = store.fixtureRenewal({ binding, outcome: "failed" });
            assert.equal(renewal.startsAt, at(firstEnd));
            assert.equal(renewal.endsAt, at(renewalEnd));
            const recovered = store.fixtureRenewal({ binding, outcome: "recovered" });
            assert.equal(recovered.externalTransactionId, renewal.externalTransactionId);
            assert.equal(recovered.amountMinor, paid.amountMinor);
            assert.equal(store.operations["cancel-subscription"](binding).cancelEffectiveAt, at(renewalEnd));
        }
    } finally { store.close(); }
});

test("the operator catalog survives restart and scopes products, quotes and charges to the merchant", async () => {
    const dir = await mkdtemp(join(tmpdir(), "commerce-mock-catalog-"));
    const database = join(dir, "mock.sqlite");
    const automatic = { ...connection, accountId: "mock-automatic" };
    const product = { externalProductId: "lab-pack", name: "Lab pack", status: "active" };
    const price = { externalPriceId: "lab-usd", externalProductId: "lab-pack", name: "Lab one-time",
        status: "active", amountMinor: 700, currency: "USD", billingInterval: null };
    const pricing = { source: "provider", externalProductId: price.externalProductId, externalPriceId: price.externalPriceId };
    const catalogAdmin = fileURLToPath(new URL("../catalog-admin.mjs", import.meta.url));
    const apply = document => execFileSync(process.execPath, ["--no-warnings", catalogAdmin, automatic.accountId], {
        input: JSON.stringify(document), env: { ...process.env, NODE_ENV: "test", COMMERCE_MOCK_ENABLED: "true", COMMERCE_MOCK_DB_PATH: database },
        stdio: ["pipe", "pipe", "pipe"],
    });
    // An existing demo volume can contain previously changed fixture prices.
    const previous = new DatabaseSync(database);
    previous.exec("CREATE TABLE price_fixtures (id TEXT PRIMARY KEY, body TEXT NOT NULL)");
    previous.prepare("INSERT INTO price_fixtures VALUES (?, ?)").run("mock-pack-usd", JSON.stringify({ amountMinor: 735, status: "active" }));
    previous.close();
    const settings = { ...config, fixtures: false };
    let store = openMockStore(database, settings);
    try {
        const extraProducts = Array.from({ length: 25 }, (_, number) => ({ ...product, externalProductId: `sample-${number}` }));
        const extraPrices = Array.from({ length: 25 }, (_, number) => ({ ...price, externalPriceId: `sample-price-${number}` }));
        apply({ products: [product, ...extraProducts], prices: [price, ...extraPrices] });
        assert.throws(() => apply({ products: [{ ...product, name: "Invalid edit" }], prices: [{ ...price, currency: "EUR" }] }), { status: 1 });
        store.close();
        store = openMockStore(database, settings);
        const node = makePaymentCapability({ target: "node", options: { call: async (operation, body) => store.operations[operation](body) } });
        const first = await node.catalog.listProducts(automatic);
        const second = await node.catalog.listProducts(automatic, first.nextCursor);
        assert.equal(new Set([...first.items, ...second.items].map(item => item.externalProductId)).size, 27);
        assert.equal(first.items.length, 25);
        assert.equal(second.nextCursor, null);
        const prices = await node.catalog.listPrices(automatic, product.externalProductId);
        assert.equal(prices.items.length, 25);
        assert.equal((await node.catalog.listPrices(automatic, product.externalProductId, prices.nextCursor)).items.length, 1);
        assert.deepEqual(await node.catalog.getProduct(automatic, product.externalProductId), product);
        assert.equal((await node.catalog.getPrice(automatic, "mock-pack-usd")).amountMinor, 735);
        await assert.rejects(node.catalog.getPrice(connection, price.externalPriceId), { status: 404 });
        assert.equal((await node.quote({ connection: automatic, price: pricing })).amountMinor, 700);

        const input = request(automatic);
        input.quote.pricing = pricing;
        const paid = await node.pay(input);
        apply({ prices: [{ ...price, amountMinor: 900 }] });
        assert.equal((await node.quote({ connection: automatic, price: pricing })).amountMinor, 900);
        await assert.rejects(node.pay({ ...input, paymentId: "new-payment" }), { status: 409 });
        apply({ products: [{ ...product, status: "archived" }] });
        await assert.rejects(node.quote({ connection: automatic, price: pricing }), { status: 409 });
        assert.deepEqual(await node.query(input), paid);
    } finally {
        store.close();
        await rm(dir, { recursive: true });
    }
});
