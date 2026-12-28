const { test } = require("node:test");
const assert = require("node:assert/strict");
const { CommerceBuyerSdk, matchesPurchaseQuote } = require("../dist/index.js");

const quote = { quoteId: "quote", productCode: "tokens", bindingId: "channel", providerCode: "mock", mode: "mock",
    currency: "USD", amountMinor: 700, subtotalMinor: 700, taxMinor: 0, expiresAt: new Date(Date.now() + 60_000).toISOString(),
    connection: { capability: { capabilityId: "app.commerce-mock.payment", scope: "checkout", contractMajor: 1 } } };
const original = { appKey: "demo", orderNo: "order", status: "pending", product: { ...quote, name: "Token Pack", purchaseType: "one_time" },
    payment: { paymentId: "payment", mode: "mock", status: "pending", externalRef: "vendor" }, quote };
const action = { type: "browser-mf", paymentId: "payment", origin: "https://shop.example", capabilityId: "app.commerce-mock.payment",
    scope: "checkout", contractMajor: 1, context: "ticket", expiresAt: quote.expiresAt };
const success = data => ({ code: 200, data });

test("the displayed terms authorize only the matching unexpired quote", async () => {
    const channel = { bindingId: quote.bindingId, mode: "sandbox", demoBilling: true, price: null,
        displayPrice: { amountMinor: 700, currency: "USD" }, checkoutPrice: { amountMinor: 762, currency: "USD" } };
    const sdk = new CommerceBuyerSdk({
        get: async () => success({ items: [{ ...original.product, channels: [channel] }] }),
        post: async () => success({ ...quote, ...channel.checkoutPrice, mode: channel.mode }),
    }, "demo");
    const [product] = await sdk.listProducts();
    const [option] = product.channels;
    assert.equal(option.demoBilling, true);
    assert.deepEqual(option.checkoutPrice, channel.checkoutPrice);
    const displayed = { ...option.checkoutPrice, productCode: product.productCode, bindingId: option.bindingId, mode: option.mode };
    const fresh = await sdk.quote(product.productCode, { bindingId: option.bindingId, demoBilling: option.demoBilling });
    assert.equal(matchesPurchaseQuote(fresh, displayed), true);
    for (const changed of [{ amountMinor: 763 }, { currency: "EUR" }, { bindingId: "other" }, { priceOptionId: "plan" },
        { productCode: "other" }, { mode: "live" }, { billingInterval: "month" }]) {
        assert.equal(matchesPurchaseQuote({ ...fresh, ...changed }, displayed), false);
    }
    assert.equal(matchesPurchaseQuote(fresh, displayed, Date.parse(fresh.expiresAt)), false);
});

test("a custom storefront supplies quote inputs without changing server pricing", async () => {
    const input = { bindingId: "channel", priceOptionId: "europe", locale: "de-DE", currency: "EUR",
        billing: { email: "buyer@example.com", countryCode: "DE", postalCode: "10115" } };
    const sdk = new CommerceBuyerSdk({ post: async (path, body) => {
        assert.equal(path, "/commerce/v1/apps/demo/products/tokens/quotes");
        assert.deepEqual(body, input);
        return success({ ...quote, ...input, amountMinor: 833, currency: "EUR" });
    } }, "demo");
    const result = await sdk.quote("tokens", input);
    assert.equal(result.amountMinor, 833);
    assert.equal(result.currency, "EUR");
    assert.equal(result.billing, undefined);
});

test("recovers a lost create response with the same request and checks the original payment", async () => {
    const requests = [];
    let posted = 0;
    const sdk = new CommerceBuyerSdk({
        get: async path => { requests.push(path); return success(original); },
        post: async (path, body) => {
            requests.push({ path, body });
            if (path.endsWith("/orders") && posted++ === 0) throw new Error("Interrupted");
            return success(original);
        },
    }, "demo");
    const intent = { quoteId: "quote", requestId: "same-request" };
    await assert.rejects(sdk.createOrder(intent), { code: "transport" });
    assert.equal((await sdk.createOrder(intent)).orderNo, "order");
    const checkout = await sdk.startPayment("order");
    assert.equal(checkout.order.payment.paymentId, "payment");
    assert.equal(checkout.order.payment.externalRef, undefined);
    assert.equal(checkout.canOpen, false);
    assert.deepEqual(requests.map(request => request.body ?? request), [intent, intent, "/commerce/v1/apps/demo/orders/order", {}]);
});

test("runs only a checkout action bound to the current original payment", async () => {
    let current = action;
    const sdk = new CommerceBuyerSdk({ get: async () => success(original), post: async () => success({ ...original, checkout: current }) }, "demo");
    const calls = [];
    const host = { origin: action.origin, browser: async next => calls.push(next.type), redirect: url => calls.push(url.href) };
    await (await sdk.startPayment("order")).open(host, () => {});
    assert.deepEqual(calls, ["browser-mf"]);
    for (const invalid of [{ paymentId: "other" }, { origin: "https://wrong.example" }, { scope: "other" },
        { contractMajor: 2 }, { expiresAt: "2025-01-01T00:00:00Z" }]) {
        current = { ...action, ...invalid };
        await assert.rejects((await sdk.startPayment("order")).open(host, () => {}), { code: "checkout_unavailable" });
    }
    current = { ...action, type: "redirect", origin: "https://vendor.example", url: "https://vendor.example/checkout" };
    await (await sdk.startPayment("order")).open(host, () => {});
    assert.deepEqual(calls, ["browser-mf", "https://vendor.example/checkout"]);
});

test("retiring a buyer scope suppresses delayed responses and expired sessions are explicit", async () => {
    let finish;
    const pending = new Promise(resolve => { finish = resolve; });
    const sdk = new CommerceBuyerSdk({ get: () => pending, post: async () => success(original) }, "demo");
    const result = sdk.getOrder("order");
    sdk.dispose();
    finish(success(original));
    await assert.rejects(result, { code: "session_changed" });
    const next = new CommerceBuyerSdk({ get: async () => { throw { status: 401 }; }, post: async () => success(original) }, "demo");
    await assert.rejects(next.startPayment("order"), { code: "sign_in" });
});

test("returns confirmed payments read-only and exposes changed quotes distinctly", async () => {
    let posts = 0;
    const sdk = new CommerceBuyerSdk({
        get: async () => success({ ...original, status: "paid" }),
        post: async () => {
            posts++;
            throw { status: 409, data: { data: { reason: "quote_changed" } } };
        },
    }, "demo");
    const session = await sdk.startPayment("order");
    assert.equal(session.order.status, "paid");
    assert.equal(session.canOpen, false);
    assert.equal(posts, 0);
    await assert.rejects(sdk.createOrder({ quoteId: "quote", requestId: "request" }), { code: "quote_changed" });
});

test("discovers subscription groups and scopes catalog and buyer subscription queries", async () => {
    const paths = [];
    const group = "membership";
    const product = { productCode: "monthly", name: "Monthly", purchaseType: "subscription", billingInterval: "month",
        subscriptionGroup: group, channels: [] };
    const sdk = new CommerceBuyerSdk({ get: async path => {
        paths.push(path);
        if (path.endsWith("/subscription-groups")) return success({ items: [{ subscriptionGroup: group }] });
        if (path.includes("/products?")) return success({ items: [product] });
        return success({ items: [{ subscriptionId: "mine", product }] });
    } }, "demo");
    assert.deepEqual(await sdk.listSubscriptionGroups(), [{ subscriptionGroup: group }]);
    assert.equal((await sdk.listProducts(group))[0].subscriptionGroup, group);
    assert.equal((await sdk.listSubscriptions(group))[0].product.subscriptionGroup, group);
    assert.deepEqual(paths, [
        "/commerce/v1/apps/demo/subscription-groups",
        "/commerce/v1/apps/demo/products?subscriptionGroup=membership",
        "/commerce/v1/apps/demo/subscriptions?subscriptionGroup=membership",
    ]);
});

test("confirms an external transaction with a stable request ID", async () => {
    const calls = [];
    const sdk = new CommerceBuyerSdk({
        get: async path => {
            assert.equal(path, "/commerce/v1/apps/demo/transactions/quote");
            return success({ ...quote, name: "External product" });
        },
        post: async (path, body) => {
            calls.push({ path, body });
            return success({ ...original, extensions: { dental: { version: 1, data: { label: "Voucher" } } } });
        },
    }, "demo");
    const first = await sdk.confirmTransaction("quote");
    assert.equal((await sdk.confirmTransaction("quote")).orderNo, first.orderNo);
    assert.equal(first.extensions.dental.data.label, "Voucher");
    assert.deepEqual(calls[0], calls[1]);
    assert.deepEqual(calls[0].body, { quoteId: "quote", requestId: "transaction:quote" });
});

test("checkout intent accepts a bound HTTPS page and rejects stale or malformed checkout links", async () => {
    const input = { productCode: "tokens", requestId: "purchase-flow" };
    const sessionId = "b431a20e-ad61-4249-a020-d0f73c629430";
    const link = { sessionId, expiresAt: quote.expiresAt, url: "https://primary.example/pay/" + sessionId };
    let reply = link;
    const sdk = new CommerceBuyerSdk({ post: async (path, body) => {
        assert.equal(path, "/commerce/v1/apps/demo/checkouts");
        assert.deepEqual(body, input);
        return success(reply);
    } }, "demo");
    assert.deepEqual(await sdk.createCheckout(input), link);
    for (const change of [{ sessionId: "other" }, { expiresAt: new Date(0).toISOString() },
        { url: "https://primary.example/pay/other" }, { url: "http://primary.example/pay/" + sessionId },
        { url: link.url + "?returnTo=https://outside.example" }, { url: "https://a@primary.example/pay/" + sessionId }]) {
        reply = { ...link, ...change };
        await assert.rejects(sdk.createCheckout(input), { code: "checkout_unavailable" });
    }
});
