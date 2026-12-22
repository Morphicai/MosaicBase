const assert = require("node:assert/strict");
const { test } = require("node:test");
const { PaddleCatalog, PaddleProviderError } = require("../dist/server");
const { openPaddleCheckout } = require("../dist/web");

const productId = "pro_" + "a".repeat(26);
const priceId = "pri_" + "b".repeat(26);
const sellerId = "slr_" + "c".repeat(26);
const item = { id: productId, name: "Token pack", status: "active" };
const price = { id: priceId, product_id: productId, name: "EU price", status: "active",
    billing_cycle: null, trial_period: null, unit_price: { amount: "800", currency_code: "EUR" } };
const demo = { appKey: "demo", connectionId: "checkout", providerCode: "paddle", mode: "sandbox" };
const account = { apiKey: "synthetic-server-key", sellerId };
const identity = { data: { api: { environment: "sandbox" }, caller: { auth_type: "api_key", account: { id: sellerId } } } };

test("Paddle verifies a bound capture and recovers the original adjustment without resubmitting", async () => {
    const transactionId = "txn_" + "d".repeat(26);
    const lineId = "txnitm_" + "e".repeat(26);
    const adjustmentId = "adj_" + "f".repeat(26);
    const request = { appKey: "demo", orderNo: "original-order", paymentId: "original-attempt",
        mode: "sandbox", currency: "EUR", amountMinor: 800, externalRef: transactionId, quote: { connection: demo } };
    const transaction = { id: transactionId, status: "completed", currency_code: "EUR",
        custom_data: { mosaic: { appId: request.appKey, orderId: request.orderNo, attemptId: request.paymentId } },
        details: { totals: { grand_total: "800" }, line_items: [{ id: lineId }] },
        payments: [{ status: "captured", amount: "800", payment_attempt_id: "capture",
            captured_at: "2026-12-20T10:00:00Z" }] };
    const refund = { connection: demo, refundId: "refund-1", externalTransactionId: transactionId,
        amountMinor: 200, currency: "EUR", reason: "Sandbox verification" };
    let adjustment;
    let writes = 0;
    const paddle = new PaddleCatalog(() => account, async (url, options) => {
        const parsed = new URL(url);
        if (parsed.pathname === "/") return Response.json(identity);
        if (parsed.pathname === `/transactions/${transactionId}`) return Response.json({ data: transaction });
        assert.equal(parsed.pathname, "/adjustments");
        if (options.method === "GET") {
            assert.equal(parsed.searchParams.get("transaction_id"), transactionId);
            return Response.json({ data: adjustment ? [{ ...adjustment, status: "approved" }] : [] });
        }
        writes++;
        const body = JSON.parse(options.body);
        assert.equal(body.transaction_id, transactionId);
        assert.equal(body.tax_mode, "internal");
        assert.deepEqual(body.items, [{ item_id: lineId, type: "partial", amount: "200" }]);
        adjustment = { id: adjustmentId, transaction_id: transactionId, action: "refund",
            reason: body.reason, currency_code: "EUR", status: "pending_approval", totals: { total: "200" } };
        return Response.json({ data: adjustment });
    });
    const paid = await paddle.lookupPayment(request);
    assert.equal(paid.status, "succeeded");
    assert.equal(paid.evidence.externalAttemptId, "capture");
    await assert.rejects(paddle.lookupPayment({ ...request, paymentId: "other-attempt" }), { kind: "unavailable" });
    assert.equal(await paddle.lookupRefund(refund), null);
    assert.equal((await paddle.requestRefund(refund)).status, "pending_approval");
    assert.deepEqual(await paddle.lookupRefund(refund), {
        externalTransactionId: transactionId, externalRefundId: adjustmentId,
        amountMinor: 200, currency: "EUR", status: "approved",
    });
    assert.equal(await paddle.lookupRefund({ ...refund, refundId: "other-refund" }), null);
    assert.equal(writes, 1);
});

test("catalog reads use the verified merchant and confine pagination to the connection and resource", async () => {
    const calls = [];
    const catalog = new PaddleCatalog(() => account, async (url, options) => {
        const parsed = new URL(url);
        calls.push(parsed);
        assert.equal(parsed.host, "sandbox-api.paddle.com");
        assert.equal(options.headers.Authorization, "Bearer " + account.apiKey);
        assert.equal(options.method, "GET");
        if (parsed.pathname === "/") return Response.json(identity);
        if (parsed.pathname === "/products") {
            return Response.json({ data: [item], meta: { pagination: { has_more: !parsed.searchParams.has("after"),
                next: `https://unused.invalid/products?after=${productId}` } } });
        }
        if (parsed.pathname === "/prices") assert.equal(parsed.searchParams.get("product_id"), productId);
        return Response.json({ data: parsed.pathname === "/prices" ? [price] :
            parsed.pathname === "/prices/" + priceId ? price : { ...item, status: "archived" } });
    });
    const page = await catalog.listProducts(demo);
    assert.equal(page.items[0].externalProductId, productId);
    assert.equal((await catalog.listProducts(demo, page.nextCursor)).nextCursor, null);
    assert.equal((await catalog.getProduct(demo, productId)).status, "archived");
    assert.equal((await catalog.getPrice(demo, priceId)).amountMinor, 800);
    assert.equal((await catalog.listPrices(demo, productId)).items[0].externalPriceId, priceId);
    await assert.rejects(catalog.listProducts({ ...demo, connectionId: "other-seller" }, page.nextCursor), { kind: "invalid" });
    await assert.rejects(catalog.listPrices(demo, productId, page.nextCursor), { kind: "invalid" });
    assert.equal(calls.filter(call => call.pathname === "/").length, 1);
    assert(!JSON.stringify(page).includes(account.apiKey));
});

test("missing and upstream errors remain distinct and a different seller cannot use the key", async () => {
    const check = response => new PaddleCatalog(() => account, async url =>
        new URL(url).pathname === "/" ? Response.json(identity) : response());
    await assert.rejects(check(() => new Response(null, { status: 404 })).getPrice(demo, priceId), { kind: "missing" });
    await assert.rejects(check(() => { throw new Error(account.apiKey); }).getPrice(demo, priceId), error =>
        error instanceof PaddleProviderError && error.kind === "unavailable" && !error.message.includes(account.apiKey));
    const catalog = new PaddleCatalog(() => ({ ...account, sellerId: "slr_" + "z".repeat(26) }),
        async () => Response.json(identity));
    await assert.rejects(catalog.inspectConnection(demo), { kind: "configuration" });
    await assert.rejects(catalog.inspectConnection({ ...demo, accountId: sellerId }), { kind: "configuration" });
});

test("quote previews a single bound price and verifies buyer tax and total", async () => {
    const catalog = new PaddleCatalog(() => account, async (url, options) => {
        if (new URL(url).pathname === "/") return Response.json(identity);
        assert.equal(new URL(url).pathname, "/transactions/preview");
        assert.equal(options.method, "POST");
        assert.deepEqual(JSON.parse(options.body), { items: [{ price_id: priceId, quantity: 1 }],
            address: { country_code: "FR", postal_code: "75001" } });
        return Response.json({ data: { currency_code: "EUR", details: {
            totals: { subtotal: "800", tax: "160", total: "960", grand_total: "960", discount: "0", credit: "0", currency_code: "EUR" },
            line_items: [{ price_id: priceId, quantity: 1, product: { id: productId } }],
        } } });
    });
    assert.deepEqual(await catalog.quote({ connection: demo, price: { source: "provider", externalPriceId: priceId, externalProductId: productId },
        billing: { email: "buyer@example.com", countryCode: "FR", postalCode: "75001" } }),
        { amountMinor: 960, taxMinor: 160, subtotalMinor: 800, currency: "EUR" });
});

test("web entry only opens the approved transaction on its HTTPS origin", () => {
    const calls = [];
    const action = { type: "paddle", transactionId: "txn_" + "a".repeat(26), clientToken: "test_fixture", mode: "sandbox",
        origin: "https://checkout.example" };
    let refreshes = 0;
    let event;
    const paddle = {
        Environment: { set: mode => calls.push(mode) },
        Initialize: input => { calls.push(input.token); event = input.eventCallback; },
        Checkout: { open: input => calls.push(input.transactionId) },
    };
    assert.throws(() => openPaddleCheckout(paddle, action, "https://unapproved.example", () => {}));
    assert.throws(() => openPaddleCheckout(paddle, { ...action, clientToken: "server_secret" }, action.origin, () => {}));
    assert.deepEqual(calls, []);
    openPaddleCheckout(paddle, action, action.origin, () => refreshes++);
    event({ name: "checkout.completed", data: { transaction_id: "other" } });
    event({ name: "checkout.completed", data: { transaction_id: action.transactionId } });
    assert.deepEqual(calls, ["sandbox", action.clientToken, action.transactionId]);
    assert.equal(refreshes, 1);
});
