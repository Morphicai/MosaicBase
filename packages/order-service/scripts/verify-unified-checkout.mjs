import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { build } from "esbuild";
import { MosaicServiceClient } from "@mosaic-base/server-sdk";
import { CommerceServiceSdk } from "../../commerce-server-sdk/dist/index.js";

// Only the consumer's HTML and JS are fixtures. The shell registry, browser SDK,
// cashier, supplier and all HTTP requests use the isolated deployment.
async function installConsumer(page, portal) {
    const entry = portal + "/custom-business";
    const { outputFiles } = await build({ bundle: true, format: "esm", platform: "browser", write: false,
        stdin: { resolveDir: import.meta.dirname, contents: `
            import { createModuleLoader, readPublicBootstrap, startShell } from "@mosaic-base/shell/bootstrap";
            const bootstrap = await readPublicBootstrap("commerce-checkout-example");
            const shell = await startShell({ bootstrap, loader: createModuleLoader({ target: "browser" }), host: {
                apiBaseUrl: new URL("/api", location.origin).href,
                storageArea: localStorage,
                contractMajors: { "commerce.buyer": 1 },
                capabilityOptions: { "commerce.buyer": { appKey: "demo" } },
                httpPolicies: { "commerce.buyer": { credentials: "same-origin" } },
            } });
            const client = await shell.getSdk("commerce.buyer");
            const input = { productCode: "checkout-pack", requestId: crypto.randomUUID() };
            const link = await client.createCheckout(input);
            const replay = await client.createCheckout(input);
            if (link.sessionId !== replay.sessionId || link.url !== replay.url) throw new Error("Duplicate checkout");
            document.querySelector("a").href = link.url;
            await shell.dispose();
        ` },
    });
    await page.route(entry + ".js", route => route.fulfill({ contentType: "text/javascript", body: outputFiles[0].text }));
    await page.route(entry, route => route.fulfill({ contentType: "text/html",
        body: '<a>Review purchase</a><script type="module" src="./custom-business.js"></script>' }));
    await page.goto(entry);
}

export async function verifyUnifiedCheckout({ core, portal, browser, context, cookie, createBuyer, identity, serviceSdk,
    platform, http, adminApi, adminSession, adminId, path, adminOrigin, password }) {
    // Reuse the deployment's normal introspection limit across all three buyers.
    const nextWindow = Date.now() + 61_000;
    const service = app => new CommerceServiceSdk(new MosaicServiceClient({ gatewayUrl: core, sdk: serviceSdk }), app);
    const headers = { Cookie: "clientAccessToken=" + cookie, Origin: portal };
    const countOrders = async (app = "demo") =>
        (await http(portal, "/api/commerce/v1/apps/" + app + "/orders", { headers })).items.length;
    const confirmPaid = async (app, orderNo, amountMinor, paymentId) => {
        const record = await service(app).getOrder(orderNo);
        assert.equal(record.status, "paid");
        assert.equal(record.amountMinor, amountMinor);
        assert.equal(record.currency, "USD");
        assert.equal(record.payment.status, "succeeded");
        if (paymentId) assert.equal(record.payment.paymentId, paymentId);
        assert.equal(record.payments.filter(row => row.status === "succeeded").length, 1);
        if (app === "demo") {
            assert.equal(record.payments.length, 1);
            const events = (await adminApi("orders/" + orderNo + "/events")).items;
            assert.equal(events.filter(row => row.type === "payment_verified").length, 1);
        }
        return record;
    };
    const admin = await browser.newContext();
    const identityBinding = { applicationKey: "client-app", realmKey: "default-client" };
    try {
        const post = (resource, data) => admin.request.post(adminOrigin + resource, { headers: { Origin: adminOrigin }, data });
        assert.equal((await post("/api/session", { account: "admin", password })).status(), 200);
        const setup = body => post("/api/workspaces/order-service/v1/storefront-setup",
            { appKey: "demo", ...identityBinding, approved: true, ...body });
        const checkout = { expectedRevision: 2, checkoutPath: "/checkout" };
        assert.equal((await setup({ expectedRevision: 1, shopPath: "/shop" })).status(), 200, "Approve storefront");
        assert.equal((await setup({ ...checkout, checkoutReturnPath: "//outside/{orderNo}" })).status(), 400);
        assert.equal((await setup(checkout)).status(), 200, "Approve checkout for an existing storefront");
        assert.equal((await setup(checkout)).status(), 200, "Replay checkout approval");
        assert.equal((await setup({ ...checkout, appKey: "headless", expectedRevision: 0,
            checkoutReturnPath: "/billing/orders/{orderNo}" })).status(), 200, "Reuse checkout without a storefront");
        const entries = (await platform("system/services")).filter(row => row.pathPattern === "/checkout/*");
        assert.equal(entries.length, 1);
        assert.deepEqual(entries[0].gatewayTargets.page, { serviceKey: "order-service", basePath: "/checkout" });
    } finally {
        await admin.close();
    }
    await http(core, "/admin/commerce/v1/app-settings/headless", { method: "PUT", token: await adminSession(),
        body: { expectedRevision: 1, publicOrigin: portal, adminIds: [String(adminId)], serviceKeys: ["commerce-consumer"],
            locales: ["en", "zh-CN"], defaultLocale: "en", currencies: ["USD"], defaultCurrency: "USD",
            salesEnabled: true, ...identityBinding, checkoutPath: "/checkout", checkoutReturnPath: "/billing/orders/{orderNo}" } });
    await http(core, "/admin/commerce/v1/apps/headless/provider-connections", {
        method: "POST", token: await adminSession(), body: { connectionId: "local-mock", providerCode: "mock",
            mode: "mock", accountLabel: "Local Mock", salesEnabled: true },
    });
    await adminApi("products", "POST", { productCode: "checkout-pack", name: "Checkout Pack" });
    for (const [connectionId, amountMinor] of [["dynamic-manual", 600], ["dynamic-automatic", 800]]) {
        await adminApi("products/checkout-pack/channels", "PUT", { connectionId, enabled: true, source: "mosaic", amountMinor, currency: "USD" });
    }
    await adminApi("products/checkout-pack", "PATCH", { status: "active" });
    const deadline = Date.now() + 65_000;
    while (!(await fetch(portal + "/shop/config.json?app=demo")).ok) {
        assert(Date.now() < deadline, "Portal did not activate the storefront");
        await delay(1000);
    }
    console.log("PASS: independent Shop and checkout entries, checkout-only app and two approved Mock channels");
    const page = await context.newPage();
    page.setDefaultTimeout(35_000);
    const button = name => page.getByRole("button", { name, exact: true });
    const confirmation = button("Confirm purchase");
    const selector = page.getByRole("combobox", { name: "Payment option" });
    const checkoutPath = /^\/checkout\/[a-f\d-]{36}$/;
    const waitForCashier = () => page.waitForURL(url => url.origin === portal && checkoutPath.test(url.pathname) && !url.search && !url.hash);
    // The next navigation can evict a response body before Playwright reads it.
    // Capture a copy before returning the unchanged upstream response to the page.
    const observePost = async suffix => {
        let data;
        await page.route(url => url.origin === portal && url.pathname.startsWith("/api/commerce/v1/") &&
            url.pathname.endsWith(suffix), async route => {
            if (route.request().method() !== "POST") return route.continue();
            const response = await route.fetch();
            if (response.ok()) data = (await response.json()).data;
            await route.fulfill({ response });
        });
        return () => {
            assert(data, "Missing Commerce POST " + suffix);
            return data;
        };
    };
    const checkReturn = async orderNo => {
        await page.waitForURL(portal + "/shop/orders/" + orderNo + "?app=demo");
        await page.getByText("Payment confirmed", { exact: true }).waitFor();
    };
    const stranger = await browser.newContext({ locale: "en-US" });
    try {
        await page.goto(portal + "/shop?product=checkout-pack");
        await selector.click();
        await page.getByRole("option", { name: /^Dynamic manual(?: · USD)?$/ }).click();
        await page.getByRole("region", { name: "Confirmed quote" }).getByText("$6.00 USD", { exact: true }).waitFor();
        assert.equal(await countOrders(), 0);
        const created = await observePost(path + "/orders");
        const handoff = await observePost("/pay");
        await confirmation.click();
        await waitForCashier();
        const { orderNo } = created();
        const { checkout, payment } = handoff();
        assert.equal(checkout.type, "redirect");
        assert.equal(checkout.paymentId, payment.paymentId);
        assert(!checkout.context, "Supplier ticket exposed to Shop");
        assert.equal(page.url(), checkout.url);
        const dialog = page.getByRole("dialog", { name: "Simulated checkout" });
        const pay = dialog.getByRole("button", { name: "Pay $6.00", exact: true });
        await pay.waitFor();
        const sessionPath = "/api/commerce/v1" + new URL(page.url()).pathname;
        const read = await http(portal, sessionPath + "/view", { method: "POST", headers, body: {} });
        assert.equal(read.order.orderNo, orderNo);
        assert(!read.action, "Viewing a checkout must not expose a payment action");
        const anonymous = await stranger.newPage();
        const shell = await anonymous.goto(checkout.url);
        assert.equal(shell.headers()["referrer-policy"], "no-referrer");
        assert.equal(shell.headers()["x-frame-options"], "DENY");
        assert.match(shell.headers()["cache-control"], /no-store/);
        const signIn = new URL(await anonymous.getByRole("link", { name: "Sign in" }).getAttribute("href"), portal);
        assert.equal(signIn.origin, portal);
        assert.equal(signIn.pathname, "/auth");
        assert.equal(signIn.searchParams.get("realm"), identityBinding.realmKey);
        assert.equal(signIn.searchParams.get("application"), identityBinding.applicationKey);
        assert.equal(signIn.searchParams.get("redirect"), new URL(checkout.url).pathname + "?resume=1");
        assert(!(await anonymous.locator("body").innerText()).includes(orderNo));
        await createBuyer(stranger);
        await anonymous.reload();
        await anonymous.getByRole("alert").filter({ hasText: /cannot access|unavailable/ }).waitFor();
        assert(!(await anonymous.locator("body").innerText()).includes(orderNo));
        const foreign = await anonymous.evaluate(async path => (await fetch(path, {
            method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
        })).status, sessionPath + "/open");
        assert([403, 404].includes(foreign), "Another signed-in account could open a checkout");
        await http(portal, sessionPath + "/open", { method: "POST", headers: { ...headers, Origin: "https://unapproved.example" },
            body: {}, expected: 403 });
        await page.reload();
        await button("Continue payment").click();
        await pay.click();
        await checkReturn(orderNo);
        await confirmPaid("demo", orderNo, 600, payment.paymentId);
        console.log("PASS: confirmed Shop order, same payment resumed through Browser MF, anonymous and foreign buyers rejected");

        if (Date.now() < nextWindow) await delay(nextWindow - Date.now());
        await installConsumer(page, portal);
        const link = page.getByRole("link", { name: "Review purchase" });
        await link.click();
        await waitForCashier();
        await confirmation.waitFor();
        assert.equal(await selector.getByRole("option").count(), 2);
        for (const [name, amount] of [["Dynamic manual", "$6.00"], ["Dynamic automatic", "$8.00"]]) {
            const option = selector.getByRole("option").filter({ hasText: name });
            await selector.selectOption(await option.getAttribute("value"));
            await page.locator(".shop-total dd").filter({ hasText: amount + " USD" }).waitFor();
        }
        assert.equal(await countOrders(), 1);
        const confirmed = await observePost("/confirm");
        await confirmation.click();
        await page.waitForURL(url => url.origin === portal && url.pathname.startsWith("/shop/orders/"));
        const second = confirmed().order.orderNo;
        assert.notEqual(second, orderNo);
        await checkReturn(second);
        await confirmPaid("demo", second, 800);
        assert.equal(await countOrders(), 2);
        console.log("PASS: custom consumer loaded commerce.buyer MF, replayed the intent and selected a different quote before purchase");

        const business = service("headless");
        const draft = await business.prepareTransaction({ requestId: randomUUID(), userId: identity.userId,
            connectionId: "local-mock", productCode: "custom-pass", name: "Custom pass",
            pricing: { source: "mosaic", amountMinor: 650, currency: "USD" } });
        const session = await business.createCheckout(draft.quoteId);
        assert.equal((await business.createCheckout(draft.quoteId)).sessionId, session.sessionId);
        assert.equal(session.url, portal + "/checkout/" + session.sessionId);
        await page.route(portal + "/billing/orders/*", route => route.fulfill({ contentType: "text/html", body: "Business receipt" }));
        await page.goto(session.url + "?_ptxn=untrusted&returnTo=https://unapproved.example/#untrusted");
        await waitForCashier();
        await confirmation.waitFor();
        assert.equal(await selector.count(), 0);
        assert.equal(await countOrders("headless"), 0);
        await confirmation.click();
        await button("Cancel payment").click();
        const third = confirmed().order.orderNo;
        await button("Retry payment").click();
        await button("Simulate payment").click();
        await page.waitForURL(portal + "/billing/orders/" + third);
        const record = await confirmPaid("headless", third, 650);
        assert.deepEqual(record.payments.map(row => row.status).sort(), ["failed", "succeeded"]);
        assert.equal(await countOrders("headless"), 1);
        console.log("PASS: checkout-only app, service-created draft, explicit confirmation, cancelled attempt, same-order retry and approved return");
    } finally {
        await Promise.all([stranger.close(), context.close()]);
    }
}
