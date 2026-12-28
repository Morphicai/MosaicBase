import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

export async function verifyAppMarkets({ core, portal, browser, createBuyer, platform, http, tokenFor, adminApi,
    adminSession, adminId, compose, password, adminOrigin, readerAccount, readerId, esmappHistory }) {
    const appPath = key => `/admin/commerce/v1/apps/${key}`;
    const control = (key, suffix, method, body) => key === "demo" ? adminApi(suffix, method, body) :
        adminSession().then(token => http(core, appPath(key) + "/" + suffix, { token, method, body }));
    const settings = async (key, body, expected) => http(core, `/admin/commerce/v1/app-settings/${key}`,
        { token: await adminSession(), method: "PUT", body, expected });

    const identity = await platform("auth/control/identity-domains", "POST", { domainKey: "market-domain", name: "Market buyers" });
    await platform("auth/control/applications", "POST", { applicationKey: "market-client", name: "Second shop",
        sessionIssuerRef: "client-session", completionPolicyRef: "client-jit" });
    await platform("auth/control/realms", "POST", { realmKey: "market-buyers", name: "Second shop buyers",
        identityDomainId: String(identity.identityDomainId), applicationKey: "market-client" });
    const passwordConnection = await platform("auth/control/connections/username-password/status", "POST", { enabled: true });
    await platform("auth/control/realms/market-buyers/connections", "POST", {
        connectionId: String(passwordConnection.connectionId), enabled: true, isDefault: true,
    });

    await platform("system/services", "POST", { key: "commerce-shop", name: "Shop",
        baseUrl: "http://order-service:8104", entryType: "zone", pathPattern: "/shop/*", enabled: true, trustLevel: "first-party",
        gatewayTargets: { page: { serviceKey: "order-service", basePath: "/storefront" } } });
    const common = { publicOrigin: portal, adminIds: [String(adminId)], serviceKeys: ["commerce-consumer"],
        locales: ["en", "zh-CN"], defaultLocale: "en", currencies: ["USD", "JPY", "EUR"], defaultCurrency: "USD", salesEnabled: true };
    const demo = { ...common, applicationKey: "client-app", realmKey: "default-client", shopScope: "shop", shopPath: "/shop", expectedRevision: 1 };
    const second = { ...common, applicationKey: "market-client", realmKey: "market-buyers", shopScope: "shop", shopPath: "/shop",
        serviceKeys: ["commerce-consumer"], expectedRevision: 0 };
    await settings("demo", demo);
    await settings("market", { ...second, realmKey: "default-client" }, 400);
    await settings("market", second);
    await settings("collision", { ...second, shopScope: "unapproved" }, 400);
    const listed = await http(core, "/admin/commerce/v1/apps", { token: await adminSession() });
    assert.deepEqual(listed.items, ["demo", "market"]);
    for (const key of ["demo", "market"]) {
        const deadline = Date.now() + 65_000;
        for (;;) {
            const response = await fetch(`${portal}/shop/config.json?app=${key}`);
            if (response.ok) {
                assert.equal((await response.json()).appKey, key);
                break;
            }
            assert(Date.now() < deadline, "Storefront route was not activated");
            await delay(1000);
        }
    }
    console.log("PASS: authorized runtime App registration, verified Realm ownership and two Apps sharing one storefront");

    const capability = { capabilityId: "app.commerce-mock.payment", contractMajor: 1, serviceKey: "commerce-mock", scope: "commerce-provider-mock" };
    await control("market", "provider-connections", "POST", { connectionId: "market-auto", accountId: "mock-automatic", mode: "mock",
        accountLabel: "Market automatic", providerCode: "commerce-mock", salesEnabled: false, capability });
    await control("market", "provider-connections/market-auto", "PATCH", { salesEnabled: true });
    await compose("exec", "-T", "commerce-provider-mock", "node", "--input-type=module", "-e", `
        import { execFileSync } from "node:child_process";
        execFileSync(process.execPath, ["catalog-admin.mjs", "mock-automatic"], { input: process.argv[1] });
    `, JSON.stringify({ products: [{ externalProductId: "market-euro-pack", name: "Market pack", status: "active" }],
        prices: [{ externalPriceId: "market-eur", externalProductId: "market-euro-pack", name: "EUR price", status: "active",
            amountMinor: 800, currency: "EUR", billingInterval: null }] }));
    await compose("restart", "commerce-provider-mock");
    await compose("up", "-d", "--no-build", "--wait", "--wait-timeout", "60", "commerce-provider-mock");

    for (const key of ["demo", "market"]) {
        await control(key, "products", "POST", { productCode: "market-pack", name: key === "demo" ? "Demo pack" : "Second pack",
            fulfillmentKey: "sample-receipt" });
        await control(key, "products/market-pack", "PATCH", {
            translations: { "zh-CN": { name: key === "demo" ? "体验商品" : "独立商品" }, en: { name: key === "demo" ? "Demo pack" : "Second pack" } },
        });
    }
    const local = await control("demo", "products/market-pack/channels", "PUT", { connectionId: "dynamic-automatic", enabled: true,
        priceOptions: [{ priceOptionId: "usd", source: "mosaic", currency: "USD", amountMinor: 700 },
            { priceOptionId: "jpy", source: "mosaic", currency: "JPY", amountMinor: 900 }] });
    const supplier = await control("market", "products/market-pack/channels", "PUT", { connectionId: "market-auto", enabled: true,
        priceOptions: [{ priceOptionId: "euro", source: "provider", externalProductId: "market-euro-pack", externalPriceId: "market-eur" }] });
    for (const key of ["demo", "market"]) await control(key, "products/market-pack", "PATCH", { status: "active" });

    const firstContext = await browser.newContext();
    const secondContext = await browser.newContext();
    const secondBuyer = "market_" + randomUUID().slice(0, 8);
    const [firstCookie, secondCookie] = await Promise.all([
        createBuyer(firstContext), createBuyer(secondContext, secondBuyer, "market-buyers"),
    ]);
    const loginContext = await browser.newContext();
    const loginPage = await loginContext.newPage();
    await loginPage.goto(`${portal}/shop?app=market`);
    const documentStart = await loginPage.evaluate(() => performance.timeOrigin);
    await loginPage.getByRole("button", { name: /^(登录|Sign in)$/i }).click();
    const auth = loginPage.getByRole("dialog", { name: /^(登录|Sign in)$/i });
    const fallback = new URL(await auth.locator('a[href^="/auth?"]').getAttribute("href"), portal);
    assert.equal(fallback.searchParams.get("realm"), "market-buyers");
    assert.equal(fallback.searchParams.get("application"), "market-client");
    const form = auth.locator("form").filter({ has: loginPage.locator('input[type="password"]') }).first();
    await form.locator('input[type="text"], input[autocomplete="username"]').first().fill(secondBuyer);
    await form.locator('input[type="password"]').fill(password);
    await form.locator('button[type="submit"]').first().click();
    await auth.waitFor({ state: "hidden" });
    assert.equal(new URL(loginPage.url()).searchParams.get("app"), "market");
    assert.equal(await loginPage.evaluate(() => performance.timeOrigin), documentStart);
    await loginPage.setViewportSize({ width: 360, height: 800 });
    const account = loginPage.getByRole("button", { name: "Commerce Test Buyer", exact: true });
    await account.waitFor();
    await loginPage.evaluate(() => {
        sessionStorage.setItem("mosaic:auth:return-to", "/shop?app=market");
        sessionStorage.setItem("mosaic:auth:realm", "market-buyers");
        sessionStorage.setItem("mosaic:auth:application", "market-client");
    });
    await loginPage.goto(`${portal}/auth/callback`);
    await loginPage.waitForURL(url => url.pathname === "/shop" && url.searchParams.get("app") === "market");
    await account.waitFor();
    assert.deepEqual(await loginPage.evaluate(() => [sessionStorage.getItem("mosaic:auth:realm"),
        sessionStorage.getItem("mosaic:auth:application")]), [null, null]);
    await loginPage.getByRole("combobox", { name: /^(店铺应用|Shop application)$/ }).waitFor();
    assert(await loginPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await account.click();
    await loginPage.getByRole("menuitem", { name: /^(退出登录|Sign out)$/i }).click();
    await loginPage.getByRole("button", { name: /^(登录|Sign in)$/i }).waitFor();
    await loginContext.close();
    console.log("PASS: market buyer Realm sign-in, scoped callback, mobile layout and account sign-out");
    for (const [context, route, title] of [
        [firstContext, "shop", /^(Demo pack|体验商品)$/], [secondContext, "shop?app=market", /^(Second pack|独立商品)$/],
    ]) {
        const page = await context.newPage();
        await page.goto(`${portal}/${route}`);
        await page.getByRole("heading", { name: title }).waitFor({ timeout: 20_000 });
        await page.close();
    }
    const headers = cookie => ({ Cookie: `clientAccessToken=${cookie}`, Origin: portal });
    const buyer = (key, cookie, route, method, body, expected) => http(portal, `/api/commerce/v1/apps/${key}/${route}`,
        { headers: headers(cookie), method, body, expected });
    const catalog = await buyer("demo", firstCookie, "products?locale=zh-CN");
    assert.equal(catalog.items[0].name, "体验商品");
    assert.deepEqual(catalog.items[0].channels.map(channel => channel.price.currency).sort(), ["JPY", "USD"]);
    assert.equal((await buyer("market", secondCookie, "products?locale=ja")).items[0].name, "Second pack");
    const makeQuote = ({ key, cookie, bindingId, priceOptionId, billing }) => buyer(key, cookie, "products/market-pack/quotes", "POST",
        { bindingId, priceOptionId, locale: "zh-CN", ...(billing && { billing }) });
    const scenarios = [
        { key: "demo", cookie: firstCookie, bindingId: local.bindingId, priceOptionId: "usd", currency: "USD", value: 700 },
        { key: "demo", cookie: firstCookie, bindingId: local.bindingId, priceOptionId: "jpy", currency: "JPY", value: 900 },
        { key: "market", cookie: secondCookie, bindingId: supplier.bindingId, priceOptionId: "euro", currency: "EUR", value: 800,
            billing: { email: "buyer@example.com", countryCode: "FR" } },
    ];
    const evidence = [];
    for (const scenario of scenarios) {
        const { key, cookie, currency, value } = scenario;
        const quote = await makeQuote(scenario);
        assert.equal(quote.currency, currency);
        assert.equal(quote.amountMinor, value);
        const order = await buyer(key, cookie, "orders", "POST", { quoteId: quote.quoteId, requestId: randomUUID() });
        assert.equal(order.product.locale, "zh-CN");
        const payment = await buyer(key, cookie, `orders/${order.orderNo}/pay`, "POST", {});
        assert.equal(payment.status, "paid");
        const refund = await control(key, `orders/${order.orderNo}/refunds`, "POST",
            { requestId: randomUUID(), amountMinor: 200, reason: "Market acceptance" });
        const deadline = Date.now() + 25_000;
        for (;;) {
            const result = await buyer(key, cookie, `orders/${order.orderNo}`);
            if (result.refunds.some(row => row.refundId === refund.refundId && row.status === "approved" && row.currency === currency)) break;
            assert(Date.now() < deadline, "Refund not confirmed in original currency");
            await delay(900);
        }
        const totals = await control(key, `orders?currency=${currency}`);
        assert(totals.totals.some(row => row.currency === currency && row.amountMinor === String(value)));
        evidence.push({ appKey: key, orderNo: order.orderNo, currency, amountMinor: value, refundId: refund.refundId });
    }

    const demoOrder = evidence[0].orderNo;
    await buyer("market", firstCookie, `orders/${demoOrder}`, "GET", undefined, 403);
    await buyer("market", secondCookie, `orders/${demoOrder}`, "GET", undefined, 404);
    const serviceToken = tokenFor("commerce-consumer", "order-service");
    const demoFeed = await http(core, "/internal/commerce/v1/apps/demo/fulfillments", { token: serviceToken });
    await http(core, `/internal/commerce/v1/apps/market/fulfillments?cursor=${encodeURIComponent(demoFeed.nextCursor)}`,
        { token: serviceToken, expected: 400 });
    await http(core, "/internal/commerce/v1/apps/market/fulfillments", {
        token: tokenFor("commerce-ungranted", "order-service"), expected: 403,
    });
    await control("demo", "products/market-pack", "PATCH", { translations: { "zh-CN": { name: "新译名" }, en: { name: "Updated" } } });
    assert.equal((await buyer("demo", firstCookie, `orders/${demoOrder}`)).product.name, "体验商品");
    assert.equal((await buyer("market", secondCookie, "products?locale=zh-CN")).items[0].name, "独立商品");
    await settings("demo", { ...demo, expectedRevision: 2, salesEnabled: false });
    await buyer("demo", firstCookie, "products/market-pack/quotes", "POST", { bindingId: local.bindingId, priceOptionId: "usd" }, 409);
    assert.equal((await buyer("demo", firstCookie, `orders/${demoOrder}`)).status, "paid");
    assert.equal((await buyer("market", secondCookie, "products")).items.length, 1);
    console.log("PASS: localized shared shop, both price sources, App isolation and original-currency refunds");
    // Each batch uses Core's normal per-minute identity introspection budget.
    await delay(61_000);
    await control("market", "products", "POST", { productCode: "supplier-membership", name: "Supplier membership", purchaseType: "subscription" });
    const monthly = await control("market", "products/supplier-membership/channels", "PUT", {
        connectionId: "market-auto", enabled: true, priceOptions: [{ priceOptionId: "monthly", source: "provider",
            externalProductId: "mock-pack", externalPriceId: "mock-monthly-usd" }],
    });
    await control("market", "products/supplier-membership", "PATCH", { status: "active" });
    const offer = await buyer("market", secondCookie, "products/supplier-membership/quotes", "POST", {
        bindingId: monthly.bindingId, priceOptionId: "monthly", billing: { email: "buyer@example.com", countryCode: "FR" },
    });
    assert.equal(offer.billingInterval, "month");
    const initial = await buyer("market", secondCookie, "orders", "POST", { quoteId: offer.quoteId, requestId: randomUUID() });
    const paid = await buyer("market", secondCookie, `orders/${initial.orderNo}/pay`, "POST", {});
    assert.equal(paid.status, "paid");
    const resource = `subscriptions/${paid.subscriptionId}`;
    const subscription = await control("market", resource);
    const advance = outcome => http(core, "/internal/commerce-provider-mock/v1/fixture-renewal", {
        token: tokenFor("order-service", "commerce-mock"), method: "POST", raw: true,
        body: { outcome, binding: { appKey: "market", buyer: subscription.buyer, mode: subscription.mode,
            connectionId: subscription.connectionId, externalSubscriptionId: subscription.externalSubscriptionId } },
    });
    await advance("failed");
    const overdue = await control("market", resource + "/sync", "POST", {});
    const renewalNo = overdue.periods.at(-1).orderNo;
    assert.equal(overdue.status, "past_due");
    await advance("recovered");
    const recovered = await control("market", resource + "/sync", "POST", {});
    assert.equal(recovered.periods.at(-1).orderNo, renewalNo);
    assert.equal((await buyer("market", secondCookie, `orders/${renewalNo}`)).status, "paid");
    if (esmappHistory) {
        await delay(61_000);
        await settings("market", { ...second, adminIds: [String(adminId), String(readerId)], expectedRevision: 1 });
        const role = await platform("role", "POST", { name: "Market Catalog" });
        await platform(`role/${role.id}/perms`, "PUT", { menuCodes: ["order-service:product:read", "order-service:product:write"] });
        await platform("user/role/update", "POST", { userIds: [readerId], roleId: String(role.id), type: "create" });
        const login = await platform("login", "POST", { account: readerAccount, password });
        const { token } = await http(core, "/api/auth/embed/order-service/session", { method: "POST", token: login.accessToken, body: {} });
        await http(core, appPath("demo") + "/products/market-pack", { token, method: "PATCH", body: { name: "Denied" }, expected: 403 });
        await http(core, appPath("demo") + "/shared-metadata-candidates", { token, expected: 403 });
        await http(core, "/admin/commerce/v1/app-settings", { token, expected: 403 });
        const fragment = (pathname, search) => "/admin/commerce/_esmapp/fragment?" + new URLSearchParams({
            protocolMajor: "1", appId: "order-service", instanceId: "commerce-orders", generation: "1", requestId: "1",
            pathname, search, hash: "", mount: "/commerce",
        });
        await http(core, fragment("/order", "?app=market"), { token, expected: 403 });
        await http(core, fragment("/product", "?app=demo"), { token, expected: 403 });
        await http(core, fragment("/product", "?app=market"), { token, expected: 200 });
        await control("market", "product-types/market-voucher", "PUT", { name: "Market voucher", expectedRevision: 0, subscriptions: false, fields: [
            { key: "notice", type: "text", label: "Notice", public: true, required: false, localized: false },
        ] });
        const context = await browser.newContext();
        try {
            assert.equal((await context.request.post(adminOrigin + "/api/session", {
                headers: { Origin: adminOrigin }, data: { account: readerAccount, password },
            })).status(), 200);
            const page = await context.newPage();
            await page.goto(adminOrigin + "/commerce/product?app=market");
            await page.getByRole("row").filter({ hasText: /Second pack|独立商品/ }).waitFor();
            await page.getByRole("tab", { name: /^(分类|Categories)$/ }).click();
            for (const [key, name, type] of [["general-goods", "General goods", "general"], ["market-vouchers", "Market vouchers", "market-voucher"]]) {
                await page.getByRole("button", { name: /^(新建分类|New category)$/ }).click();
                const dialog = page.getByRole("dialog");
                await dialog.getByLabel(/分类标识|Category key/).fill(key);
                await dialog.getByLabel(/分类名称|Category name/).fill(name);
                await dialog.getByLabel(/默认商品类型|Default product type/).selectOption(type);
                await dialog.getByRole("button", { name: /^保\s*存$|^Save$/ }).click();
                await page.getByRole("row").filter({ hasText: name }).waitFor();
            }
            const categories = await control("market", "product-categories");
            assert(categories.items.some(row => row.categoryKey === "market-vouchers" && row.defaultTypeKey === "market-voucher"));
            await page.getByRole("tab", { name: /^(商品|Products)$/ }).click();
            const product = page.getByRole("row").filter({ hasText: /Second pack|独立商品/ });
            await product.getByRole("button", { name: /^(编辑|Edit)$/ }).click();
            const dialog = page.getByRole("dialog");
            await dialog.getByLabel(/(?:译名|Translated name) \(en\)/).fill("Edited Market pack");
            await dialog.getByLabel(/(?:译名|Translated name) \(zh-CN\)/).fill("运营编辑商品");
            await dialog.getByRole("button", { name: /^保\s*存$|^Save$/ }).click();
            await dialog.waitFor({ state: "hidden" });
            const saved = (await control("market", "products")).items.find(item => item.productCode === "market-pack");
            assert.equal(saved.translations["zh-CN"].name, "运营编辑商品");
            assert.equal((await buyer("market", secondCookie, "products?locale=zh-CN&productCode=market-pack")).items[0].name, "独立商品");
            await page.getByRole("row").filter({ hasText: /Second pack|独立商品|Edited Market pack|运营编辑商品/ })
                .getByRole("button", { name: /^(预览|Preview)$/ }).click();
            await dialog.getByRole("button", { name: /^(发布更新|Publish update)$/ }).click();
            await dialog.waitFor({ state: "hidden" });
            assert.equal((await buyer("market", secondCookie, "products?locale=zh-CN&productCode=market-pack")).items[0].name, "运营编辑商品");
            assert.equal((await buyer("market", secondCookie, `orders/${evidence[2].orderNo}`)).product.name, "独立商品");
            await http(core, appPath("market") + "/products", { token, method: "POST", expected: 400, body: {
                productCode: "unavailable-reference", name: "Unavailable reference", categoryKey: "market-vouchers", typeKey: "market-voucher",
                presentation: { shared: { notice: { scope: "shared", group: "missing.acceptance", field: "notice" } }, localized: {} },
            } });
        } finally {
            await context.close();
        }
        console.log("PASS: scoped Market operator and two category defaults in Mosaic Admin");
    }
    await Promise.all([firstContext.close(), secondContext.close()]);
    console.log(JSON.stringify({ appMarkets: evidence, pauseAndIsolation: true, renewalNo, subscriptionId: paid.subscriptionId }, null, 2));
}
