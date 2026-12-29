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
const identity = { data: { api: { environment: "sandbox" }, caller: { auth_type: "api_key", account: { id: sellerId },
    permissions: ["transaction.write", "customer.write", "address.write", "payment_method.read", "adjustment.write"] } } };

test("Paddle verifies a bound capture and recovers the original adjustment without resubmitting", async () => {
    const transactionId = "txn_" + "d".repeat(26);
    const lineId = "txnitm_" + "e".repeat(26);
    const adjustmentId = "adj_" + "f".repeat(26);
    const request = { appKey: "demo", orderNo: "original-order", paymentId: "original-attempt",
        mode: "sandbox", currency: "EUR", amountMinor: 800, externalRef: transactionId, quote: { connection: demo, subtotalMinor: 780, taxMinor: 20,
            pricing: { source: "provider", externalProductId: productId, externalPriceId: priceId } } };
    const transaction = { id: transactionId, status: "completed", currency_code: "EUR", origin: "api", collection_mode: "automatic",
        custom_data: { mosaic: { appId: request.appKey, orderId: request.orderNo, attemptId: request.paymentId,
            connectionId: demo.connectionId } },
        details: { totals: { grand_total: "800", subtotal: "780", tax: "20", credit: "0", discount: "0" }, line_items: [{ id: lineId, price_id: priceId, quantity: 1, product: { id: productId } }] },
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
            parsed.pathname === "/prices/" + priceId ? { ...price, tax_mode: "internal" } : { ...item, status: "archived" } });
    });
    const page = await catalog.listProducts(demo);
    assert.equal(page.items[0].externalProductId, productId);
    assert.equal((await catalog.listProducts(demo, page.nextCursor)).nextCursor, null);
    assert.equal((await catalog.getProduct(demo, productId)).status, "archived");
    const inclusive = await catalog.getPrice(demo, priceId);
    assert.equal(inclusive.amountMinor, 800);
    assert.equal(inclusive.taxInclusive, true);
    const [unclassified] = (await catalog.listPrices(demo, productId)).items;
    assert.equal(unclassified.externalPriceId, priceId);
    assert.equal(unclassified.taxInclusive, undefined);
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
    let totals = { subtotal: "800", tax: "160", total: "960", grand_total: "960" };
    const catalog = new PaddleCatalog(() => account, async (url, options) => {
        if (new URL(url).pathname === "/") return Response.json(identity);
        assert.equal(new URL(url).pathname, "/transactions/preview");
        assert.equal(options.method, "POST");
        assert.deepEqual(JSON.parse(options.body), { items: [{ price_id: priceId, quantity: 1 }],
            address: { country_code: "FR", postal_code: "75001" } });
        return Response.json({ data: { currency_code: "EUR", details: {
            totals: { ...totals, discount: "0", credit: "0", currency_code: "EUR" },
            line_items: [{ price_id: priceId, quantity: 1, product: { id: productId } }],
        } } });
    });
    assert.deepEqual(await catalog.quote({ connection: demo, price: { source: "provider", externalPriceId: priceId, externalProductId: productId },
        billing: { email: "buyer@example.com", countryCode: "FR", postalCode: "75001" } }),
        { amountMinor: 960, taxMinor: 160, subtotalMinor: 800, currency: "EUR" });
    totals = { subtotal: "667", tax: "133", total: "800", grand_total: "800" };
    assert.deepEqual(await catalog.previewPrice({ connection: demo, price: { source: "provider", externalPriceId: priceId,
        externalProductId: productId }, address: { countryCode: "FR", postalCode: "75001" } }),
        { amountMinor: 800, taxMinor: 133, subtotalMinor: 667, currency: "EUR" });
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

test("Paddle recovers a billed transaction after a lost response and verifies the final capture", async () => {
    const transactionId = "txn_" + "d".repeat(26);
    const customerId = "ctm_" + "c".repeat(26);
    const addressId = "add_" + "e".repeat(26);
    const billing = { email: "sandbox-buyer@example.com", countryCode: "FR" };
    const pricing = { source: "provider", externalProductId: productId, externalPriceId: priceId };
    const request = { appKey: "demo", orderNo: "sandbox-order", paymentId: "sandbox-payment", mode: "sandbox",
        buyer: { realmKey: "sandbox", userId: "buyer" }, amountMinor: 816, currency: "EUR", billing,
        quote: { connection: demo, pricing, subtotalMinor: 800, taxMinor: 16 } };
    const line = { id: "txnitm_" + "e".repeat(26), price_id: priceId, quantity: 1, product: { id: productId } };
    const totals = { subtotal: "800", tax: "16", total: "816", grand_total: "816", discount: "0", credit: "0", currency_code: "EUR" };
    let transaction;
    let storedMethods = [];
    let writes = 0;
    let otherMatch;
    const paddle = new PaddleCatalog(() => account, async (input, options) => {
        const url = new URL(input);
        const path = url.pathname;
        const body = options.body && JSON.parse(options.body);
        if (path === "/") return Response.json(identity);
        if (path === "/settings/checkout-features") return Response.json({ data: { saved_payment_methods_enabled: false } });
        if (path === "/customers" && options.method === "GET") {
            assert.equal(url.searchParams.get("email"), billing.email);
            return Response.json({ data: [] });
        }
        if (path === "/customers") return Response.json({ data: { id: customerId, email: body.email, status: "active", custom_data: body.custom_data } });
        if (path === `/customers/${customerId}/addresses`) {
            return Response.json({ data: { id: addressId, customer_id: customerId, country_code: body.country_code } });
        }
        if (path === `/customers/${customerId}/payment-methods`) return Response.json({ data: storedMethods });
        if (path === "/transactions/preview") {
            return Response.json({ data: { currency_code: "EUR", details: { totals, line_items: [line] } } });
        }
        if (path === "/transactions" && options.method === "POST") {
            writes++;
            assert.equal(body.status, "billed");
            assert.equal(body.customer_id, customerId);
            assert.equal(body.address_id, addressId);
            assert.deepEqual(body.items, [{ price_id: priceId, quantity: 1 }]);
            transaction = { id: transactionId, origin: "api", collection_mode: body.collection_mode, status: body.status,
                customer_id: customerId, address_id: addressId, custom_data: body.custom_data, currency_code: "EUR",
                details: { totals, line_items: [line] }, payments: [] };
            throw new Error("response lost after creation");
        }
        if (path === "/transactions") {
            assert.equal(url.searchParams.get("origin"), "api");
            assert.ok(url.searchParams.get("created_at[GTE]"));
            return Response.json({ data: otherMatch ? [transaction, otherMatch] : [transaction] });
        }
        assert.equal(path, `/transactions/${transactionId}`);
        return Response.json({ data: transaction });
    });
    storedMethods = [{}];
    await assert.rejects(paddle.preparePayment(request, "https://shop.example.com/shop"), /without saved payment methods/);
    storedMethods = [];
    const { identity: checkoutIdentity, submit } = await paddle.preparePayment(request, "https://shop.example.com/shop");
    await assert.rejects(submit(), /could not be reached/);
    const recovering = { ...request, providerCreationStartedAt: new Date().toISOString(), providerCheckoutIdentity: checkoutIdentity };
    assert.equal((await paddle.lookupPayment(recovering)).externalRef, transactionId);
    assert.equal(writes, 1);
    otherMatch = { ...transaction, id: "txn_" + "f".repeat(26) };
    await assert.rejects(paddle.lookupPayment(recovering), /Multiple Paddle transactions/);
    otherMatch = undefined;
    transaction.status = "paid";
    transaction.payments = [{ status: "captured", amount: "816", payment_attempt_id: "capture", captured_at: new Date().toISOString() }];
    assert.equal((await paddle.lookupPayment(recovering)).status, "pending");
    transaction.status = "completed";
    const paid = await paddle.lookupPayment(recovering);
    assert.equal(paid.status, "succeeded");
    transaction.payments[0].amount = "820";
    const disputed = await paddle.lookupPayment(recovering);
    assert.equal(disputed.verification, "review");
    assert.equal(disputed.evidence.amountMinor, 820);
    assert.equal(disputed.status, "pending");
});

test("listRefunds paginates dashboard-initiated and Mosaic refunds and blocks cursor cycles", async () => {
    const transactionId = "txn_" + "8".repeat(26);
    const adj1 = "adj_" + "1".repeat(26);
    const adj2 = "adj_" + "2".repeat(26);
    let cyclic = false;
    const paddle = new PaddleCatalog(() => account, async rawUrl => {
        const url = new URL(rawUrl);
        if (url.pathname === "/") return Response.json({ data: { api: { environment: "sandbox" }, caller: { auth_type: "api_key", account: { id: account.sellerId } } } });
        assert.equal(url.pathname, "/adjustments");
        assert.equal(url.searchParams.get("transaction_id"), transactionId);
        assert.equal(url.searchParams.get("action"), "refund");
        if (!url.searchParams.get("after")) {
            return Response.json({
                data: [{
                    id: adj1, action: "refund", transaction_id: transactionId, status: "approved",
                    reason: "Customer requested in Paddle Dashboard", currency_code: "USD", totals: { total: "250" },
                }],
                meta: { pagination: { has_more: true, next: `https://sandbox-api.paddle.com/adjustments?after=${adj1}` } },
            });
        }
        if (cyclic) {
            return Response.json({
                data: [],
                meta: { pagination: { has_more: true, next: `https://sandbox-api.paddle.com/adjustments?after=${adj1}` } },
            });
        }
        return Response.json({
            data: [{
                id: adj2, action: "refund", transaction_id: transactionId, status: "pending_approval",
                reason: "[Mosaic refund 00000000-0000-4000-8000-000000000001] Admin partial", currency_code: "USD", totals: { total: "150" },
            }],
            meta: { pagination: { has_more: false, next: null } },
        });
    });
    const items = await paddle.listRefunds(demo, transactionId);
    assert.deepEqual(items, [
        { externalTransactionId: transactionId, externalRefundId: adj1, amountMinor: 250, currency: "USD", status: "approved" },
        { externalTransactionId: transactionId, externalRefundId: adj2, amountMinor: 150, currency: "USD", status: "pending_approval", refundId: "00000000-0000-4000-8000-000000000001" },
    ]);
    cyclic = true;
    await assert.rejects(paddle.listRefunds(demo, transactionId), /Invalid Paddle adjustment cursor/);
});
