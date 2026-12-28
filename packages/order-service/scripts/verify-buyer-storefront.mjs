import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { execFile as spawn } from "node:child_process";
import { promisify } from "node:util";
import { expect } from "playwright/test";

async function approveStorefront({ platform, http, portal, browser, password, findService, adminOrigin, readerAccount, readerId, adminSession, core }) {
    const setupPath = "/api/workspaces/order-service/v1/storefront-setup";
    const appSettings = async () => (await http(core, "/admin/commerce/v1/app-settings", { token: await adminSession() })).items;
    const storefrontEntry = async () => (await platform("system/services")).find(entry => entry.pathPattern === "/shop/*");
    const before = (await appSettings()).find(app => app.appKey === "demo");
    const role = await platform("role", "POST", { name: "Commerce settings" });
    await platform(`role/${role.id}/perms`, "PUT", { menuCodes: ["order-service:application:write"] });
    await platform("user/role/update", "POST", { userIds: [readerId], roleId: String(role.id), type: "create" });
    const approval = { appKey: "demo", applicationKey: "client-app", realmKey: "default-client", shopPath: "/shop",
        expectedRevision: before.revision, approved: true };
    const admin = await browser.newContext({ locale: "en-US" });
    const reader = await browser.newContext({ locale: "en-US" });
    const post = (context, data, origin = adminOrigin) => context.request.post(adminOrigin + setupPath, {
        headers: { Origin: origin }, data,
    });
    try {
        for (const [context, account] of [[admin, "admin"], [reader, readerAccount]]) {
            assert.equal((await context.request.post(adminOrigin + "/api/session", {
                headers: { Origin: adminOrigin }, data: { account, password },
            })).status(), 200);
        }
        assert.equal((await reader.request.get(adminOrigin + "/api/workspaces/order-service/v1/app-settings")).status(), 200);
        assert.equal((await post(reader, approval)).status(), 403);
        assert.equal((await post(admin, approval, portal)).status(), 403);
        assert.equal((await post(admin, { ...approval, approved: false })).status(), 400, "explicit storefront approval is required");
        assert.equal((await post(admin, { ...approval, shopPath: "/internal" })).status(), 400, "Gateway-reserved paths cannot be storefronts");
        assert.equal((await post(admin, { ...approval, expectedRevision: 0 })).status(), 409, "stale App settings cannot open a storefront");
        assert.equal((await post(admin, { ...approval, realmKey: "unknown-realm" })).status(), 400, "unregistered Realm cannot open a storefront");
        assert.equal(await storefrontEntry(), undefined);
        const page = await admin.newPage();
        await page.goto(adminOrigin + "/commerce/settings");
        await page.getByRole("row").filter({ hasText: "demo" }).getByRole("button", { name: /^(店铺设置|Storefront setup)$/ }).click({ timeout: 90_000 });
        const dialog = page.getByRole("dialog", { name: /^(开通买家店铺|Set up buyer storefront)$/ });
        await dialog.getByText(portal + "/shop → order-service:/storefront").waitFor();
        await http(portal, "/shop/config.json?app=demo", { expected: 404 });
        assert.equal(await storefrontEntry(), undefined);

        const conflict = await platform("system/services", "POST", {
            key: "reserved-shop", name: "Reserved shop", baseUrl: "http://order-service:8104",
            entryType: "zone", pathPattern: "/shop/*", enabled: false,
        });
        const rejected = await post(admin, approval);
        assert.equal(rejected.status(), 409);
        assert.equal((await rejected.json()).msg, "routeConflict");
        assert.equal((await findService(conflict.key)).enabled, false);
        assert.deepEqual((await appSettings()).find(app => app.appKey === "demo"), before);
        await platform("system/services/" + conflict.key, "DELETE", {
            expectedRevision: conflict.configurationRevision, expectedServiceId: conflict.id,
        });

        await dialog.getByRole("button", { name: /^(批准并开通|Approve and enable)$/ }).click();
        const url = portal + "/shop?app=demo";
        await dialog.getByRole("link", { name: url }).waitFor({ timeout: 30_000 });
        const after = (await appSettings()).find(app => app.appKey === "demo");
        assert.deepEqual(after, { ...before, applicationKey: "client-app", shopScope: "shop", shopPath: "/shop", revision: before.revision + 1 });
        const zone = await storefrontEntry();
        assert.deepEqual(zone.gatewayTargets, { page: { serviceKey: "order-service", basePath: "/storefront" } });
        assert.deepEqual(zone.grants, []);
        assert.equal(zone.menuTitle, undefined);
        assert.equal((await post(admin, approval)).status(), 200);
        assert.equal((await findService(zone.key)).configurationRevision, zone.configurationRevision);
        assert.equal((await appSettings()).find(app => app.appKey === "demo").revision, after.revision);

        const second = { ...approval, appKey: "second-shop", expectedRevision: 0 };
        assert.equal((await post(admin, second)).status(), 200);
        const created = (await appSettings()).find(app => app.appKey === second.appKey);
        assert.equal(created.salesEnabled, false);
        assert.equal((await findService(zone.key)).configurationRevision, zone.configurationRevision);
        await page.goto(adminOrigin + "/services");
        const commerce = page.getByTestId("service-row-order-service");
        await commerce.getByRole("button", { name: "Commerce", exact: true }).click();
        const nested = page.getByTestId("service-page-entry-" + zone.key);
        await nested.getByText("/shop/*", { exact: true }).waitFor();
        assert.equal(await page.getByTestId("service-row-" + zone.key).count(), 0);
        await nested.getByRole("button", { name: /^(查看详情|View details|Show details)$/i }).click();
        await page.getByRole("heading", { name: /^(目标服务|Target service)$/ }).waitFor();
        assert.equal(await page.getByTestId("service-status-" + zone.key).count(), 0);
        assert.equal(await page.getByTestId("service-manifest-" + zone.key).count(), 0);
        console.log("PASS: storefront approval, authorization, route reuse and service grouping");
        return zone;
    } finally {
        await Promise.all([admin.close(), reader.close()]);
    }
}

export async function verifyBuyerStorefront({ compose, platform, http, core, portal, browser, createBuyer, password,
    root, dir, adminApi, findService, tokenFor, path, adminOrigin, readerAccount, readerId, adminSession }) {
    const pageEntry = await approveStorefront({ platform, http, portal, browser, password, findService, adminOrigin, readerAccount, readerId, adminSession, core });
    const browserRegistry = await http(portal, "/api/public/mf/registry");
    assert.equal(browserRegistry.capabilities["commerce.buyer"].producer, "platform.commerce");
    assert.equal(browserRegistry.capabilities["commerce.buyer"].contractMajor, 1);
    await compose("exec", "-T", "core", "node", "-e",
        "fetch('http://order-service:8104/storefront').then(r=>process.exit(r.status===404?0:1))");

    const productContent = process.env.MOSAIC_COMMERCE_TEST_PRODUCT_CONTENT === "true";
    const metadataRoute = "manage/content/metadata/groups/shared/commerce.copy";
    let metadata;
    if (productContent) {
        metadata = await platform(metadataRoute + "/definition", "PUT", {
            revision: 0, commandId: randomUUID(), content: {
                title: "Commerce copy", public: true, fields: { notice: { type: "text", public: true } },
            },
        });
        metadata = await platform(metadataRoute + "/values", "PUT", {
            revision: metadata.revision, commandId: randomUUID(), content: { shared: { notice: "Book your visit after payment" }, localized: {} },
        });
        metadata = await platform(metadataRoute + "/publish", "POST", {
            revision: metadata.revision, version: metadata.draftVersion, commandId: randomUUID(),
        });
        await adminApi("product-types/dental", "PUT", { name: "Dental voucher", expectedRevision: 0, subscriptions: false,
            fields: [
                { key: "notice", type: "text", label: "Booking", public: true, required: false, localized: false },
                { key: "details", type: "richText", label: "Details", public: true, required: true, localized: true },
            ] });
        await adminApi("product-categories/passes", "PUT", { name: "Passes", sortOrder: 1, expectedRevision: 0, fields: [], defaultTypeKey: "dental" });
        await adminApi("product-categories/memberships", "PUT", { name: "Memberships", sortOrder: 2, expectedRevision: 0,
            fields: [{ key: "renewable", type: "boolean", label: "Renewable", public: true, required: false, localized: false }] });
    }

    const dentalPresentation = {
        shared: { notice: { scope: "shared", group: "commerce.copy", field: "notice" } },
        localized: { en: { details: "<p>One dental cleaning</p>" }, "zh-CN": { details: "<p>洁牙一次</p>" } },
    };
    await adminApi("products", "POST", { productCode: "shop-token-pack", name: productContent ? "Dental Voucher" : "Token Pack", fulfillmentKey: "sample-receipt",
        fulfillmentServiceKey: "commerce-consumer", ...(productContent && {
            categoryKey: "passes", categoryRevision: 1,
            translations: { en: { name: "Dental Voucher" }, "zh-CN": { name: "洁牙卡" } },
            presentation: dentalPresentation,
        }) });
    await adminApi("products/shop-token-pack/channels", "PUT", { connectionId: "dynamic-manual", enabled: true, source: "mosaic",
        amountMinor: 600, currency: "USD" });
    await adminApi("products/shop-token-pack/channels", "PUT", { connectionId: "dynamic-automatic", enabled: true, source: "mosaic",
        amountMinor: 800, currency: "USD" });
    const dentalToken = tokenFor("commerce-consumer", "order-service");
    const dentalInternal = "/internal/commerce/v1/apps/demo";
    const publishTokenPack = async () => {
        const preview = await adminApi("products/shop-token-pack/preview?locale=zh-CN");
        return adminApi("products/shop-token-pack", "PATCH", { status: "active", expectedVersion: preview.version,
            typeRevision: preview.typeRevision, categoryRevision: preview.categoryRevision, expectedSalesPlanRevision: preview.salesPlanRevision });
    };
    if (productContent) {
        await http(core, dentalInternal + "/products/shop-token-pack/extensions", { token: dentalToken, method: "PUT",
            body: { extensions: { "commerce-consumer": { version: 1, data: { visits: 1 }, buyerFields: ["visits"] } } } });
        await publishTokenPack();
    } else await adminApi("products/shop-token-pack", "PATCH", { status: "active" });
    await adminApi("subscription-groups/membership", "PUT", { name: "Membership" });
    const plans = [
        { code: "monthly", name: "Monthly Pack", interval: "month", months: 1, amount: 1200 },
        { code: "quarterly", name: "Quarterly Pack", interval: "quarter", months: 3, amount: 3200 },
        { code: "annual", name: "Annual Pack", interval: "year", months: 12, amount: 12000 },
    ];
    for (const { code, name, interval } of plans) {
        const product = `products/shop-${code}`;
        await adminApi("products", "POST", { productCode: `shop-${code}`, name, purchaseType: "subscription",
            billingInterval: interval, fulfillmentKey: "sample-receipt",
            ...(interval === "month" && { subscriptionGroup: "membership" }) });
        const channel = { connectionId: "dynamic-automatic", enabled: true, source: "provider", externalProductId: "mock-pack" };
        await adminApi(product + "/channels", "PUT", { ...channel, externalPriceId: `mock-${code}-usd` });
        await adminApi(product, "PATCH", { status: "active" });
    }

    const shop = portal + "/shop";
    const deadline = Date.now() + 70_000;
    for (;;) {
        const response = await fetch(shop + "/config.json?app=demo", { signal: AbortSignal.timeout(5000) });
        if (response.ok) {
            const config = await response.json();
            assert.equal(config.appKey, "demo");
            assert.equal(config.applicationKey, "client-app");
            assert.equal(config.realmKey, "default-client");
            assert.equal(config.shopPath, "/shop");
            const second = await fetch(shop + "/config.json?app=second-shop");
            assert.equal(second.status, 200);
            assert.equal((await second.json()).appKey, "second-shop");
            break;
        }
        assert(Date.now() < deadline, "Portal did not activate the approved storefront route");
        await delay(1000);
    }
    const entry = shop + "?product=shop-token-pack&returnTo=%2F";
    const buyerAccount = "buyer_" + randomBytes(5).toString("hex");
    const seed = await browser.newContext();
    await createBuyer(seed, buyerAccount);
    await seed.close();
    const buyer = await browser.newContext({ locale: "en-US", colorScheme: "light", viewport: { width: 1280, height: 850 } });
    const page = await buyer.newPage();
    const cookieHeader = async () => ({ Cookie: "clientAccessToken=" + (await buyer.cookies()).find(cookie => cookie.name === "clientAccessToken").value });
    page.setDefaultTimeout(18_000);
    try {
        // Build an independent SDK consumer and give the isolated browser its example assets.
        const bin = join(root, "node_modules/.bin/esbuild");
        const { stdout: example } = await promisify(spawn)(bin,
            ["packages/commerce-web-sdk/examples/consumer.ts", "--bundle", "--format=esm", "--platform=browser"],
            { cwd: root, maxBuffer: 3 * 1024 * 1024 });
        await page.route("**/sdk-acceptance.js", route => route.fulfill({ contentType: "text/javascript", body: example }));
        await page.route("**/sdk-acceptance", route => route.fulfill({ contentType: "text/html", body:
            '<script type="module">import {readBuyerCatalog} from "./sdk-acceptance.js"; readBuyerCatalog("demo").then(p=>document.body.textContent=p.map(x=>x.name).join(", "));</script>' }));
        await page.goto(portal + "/sdk-acceptance");
        await page.getByText(productContent ? "Annual Pack, Monthly Pack, Quarterly Pack, Dental Voucher" : "Annual Pack, Monthly Pack, Quarterly Pack, Token Pack", { exact: true }).waitFor();

        const sdkManifest = new URL(browserRegistry.capabilities["commerce.buyer"].entry, portal).href;
        await page.route(sdkManifest, route => route.fulfill({ status: 503 }), { times: 1 });
        await page.goto(shop);
        const retry = page.getByRole("alert").getByRole("button", { name: "Try again" });
        await retry.click();
        await page.getByRole("heading", { name: productContent ? "Dental Voucher" : "Token Pack", exact: true }).waitFor();
        if (productContent) {
            await createBuyer(buyer);
            await page.goto(shop);
            await page.getByRole("combobox", { name: "Product category" }).click();
            await page.getByRole("option", { name: "Passes", exact: true }).click();
            await page.getByRole("button", { name: "Buy Dental Voucher", exact: true }).click();
            await page.getByText("One dental cleaning", { exact: true }).waitFor();
            await page.getByText("Book your visit after payment", { exact: true }).waitFor();
            await page.getByRole("combobox", { name: "Payment option" }).click();
            await page.getByRole("option", { name: /^Dynamic manual(?: · USD)?$/ }).click();
            await page.getByRole("region", { name: "Confirmed quote" }).getByText("$6.00 USD", { exact: true }).waitFor();
            const createdOrder = page.waitForResponse(response => response.url() === portal + path + "/orders" &&
                response.request().method() === "POST" && response.ok());
            await page.getByRole("button", { name: "Confirm purchase" }).click();
            const orderNo = (await (await createdOrder).json()).data.orderNo;
            await page.getByRole("dialog", { name: "Simulated checkout" }).getByRole("button", { name: "Pay $6.00" }).click();
            await page.getByText("Payment confirmed", { exact: true }).waitFor();
            assert.equal((await adminApi(`orders/${orderNo}`)).payment.amountMinor, 600);
            console.log("PASS: public shared metadata, category filter and Mock checkout", orderNo);

            const handoff = await http(core, dentalInternal + "/fulfillments", { token: dentalToken });
            assert(handoff.items.some(item => item.orderNo === orderNo));
            await http(core, dentalInternal + "/orders/" + orderNo + "/fulfillment", { token: dentalToken, method: "PUT",
                body: { receipt: "dental-visit-completed" } });
            await adminApi("products/shop-token-pack", "PATCH", { translations: { en: { name: "Revised Dental Voucher" }, "zh-CN": { name: "洁牙卡新版" } },
                presentation: { ...dentalPresentation, localized: { ...dentalPresentation.localized, en: { details: "<p>Updated dental cleaning</p>" } } } });
            const detail = locale => http(portal, path + "/products?productCode=shop-token-pack&locale=" + locale);
            assert.equal((await detail("en")).items[0].name, "Dental Voucher");
            assert.equal((await detail("zh-CN")).items[0].name, "洁牙卡");
            await publishTokenPack();
            assert.equal((await detail("en")).items[0].name, "Revised Dental Voucher");
            assert.equal((await detail("zh-CN")).items[0].name, "洁牙卡新版");
            await page.goto(shop + "?product=shop-token-pack");
            await page.getByText("Updated dental cleaning", { exact: true }).waitFor();
            const historical = await adminApi("orders/" + orderNo);
            assert.equal(historical.product.name, "Dental Voucher");
            assert.equal(historical.product.extensions["commerce-consumer"].data.visits, 1);
            assert(Number.isInteger(historical.product.contentRevision));

            await delay(61_000);
            await platform(metadataRoute + "/withdraw", "POST", { revision: metadata.revision, commandId: randomUUID() });
            const listing = await http(portal, path + "/products?categoryKey=passes");
            assert.deepEqual(listing.items[0].presentation.data, {});
            await adminApi("products/shop-token-pack", "PATCH", { status: "archived" });
            const categoryRoute = "product-categories/passes?expectedRevision=1";
            await assert.rejects(adminApi(categoryRoute, "DELETE"), /409/);
            await adminApi("products/shop-token-pack", "PATCH", { categoryKey: null });
            await adminApi(categoryRoute, "DELETE");
            const refund = await adminApi(`orders/${orderNo}/refunds`, "POST", {
                requestId: randomUUID(), amountMinor: 200, reason: "Partial refund after archival",
            });
            const refundDeadline = Date.now() + 15_000;
            let approved;
            while (Date.now() < refundDeadline && !approved) {
                await delay(1000);
                await adminApi(`orders/${orderNo}/refunds/sync`, "POST");
                const result = await adminApi("orders/" + orderNo);
                approved = result.refunds.find(item => item.refundId === refund.refundId && item.status === "approved");
            }
            assert.equal(approved?.amountMinor, 200);
            assert.equal(approved?.currency, "USD");
            console.log("PASS P4: dental storefront payment, fulfillment, bilingual publication, withdrawal and original-order partial refund", orderNo, refund.refundId);
            return;
        }


        await page.goto(portal);
        await page.locator("[data-site-brand]").first().waitFor();
        const brand = await page.locator("[data-site-brand]").first().innerText();
        await page.screenshot({ path: join(dir, "site-home.png") });
        const menu = await platform("site/menu");
        await platform("site/menu", "PUT", { expectedRevision: menu.revision, items: [
            { label: "External project", href: "https://example.com/project" }, { label: "Mosaic home", href: "/" },
        ] });
        let resumeShop;
        const heldRegistry = new Promise(resolve => { resumeShop = resolve; });
        const registryPath = "**/api/public/mf/registry";
        await page.route(registryPath, async route => {
            await heldRegistry;
            await route.continue();
        }, { times: 1 });
        assert.equal((await page.goto(shop)).status(), 200);
        const header = page.locator(".site-header");
        try {
            await header.getByRole("link", { name: "External project" }).waitFor();
            await page.getByRole("status", { name: "Loading the shop" }).waitFor();
            const loadedHeader = await header.elementHandle();
            resumeShop();
            await page.getByRole("heading", { name: "Token Pack", exact: true }).waitFor();
            assert(await loadedHeader.evaluate(element => element.isConnected), "Shop startup must not replace the shared Header");
        } finally {
            resumeShop();
        }

        const navigation = page.getByRole("navigation", { name: "Site navigation" });
        await navigation.getByRole("link", { name: "External project" }).waitFor();
        assert.deepEqual(await navigation.getByRole("link").evaluateAll(links => links.map(link => link.getAttribute("href"))),
            ["https://example.com/project", "/"]);
        for (const { name, amount } of plans) {
            const card = page.getByRole("article").filter({ has: page.getByRole("heading", { name, exact: true }) });
            const price = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(amount / 100);
            await card.getByText(price, { exact: true }).waitFor();
        }
        await page.locator("[data-site-brand]").filter({ hasText: brand.trim() }).waitFor();
        await page.screenshot({ path: join(dir, "storefront-desktop.png") });
        const buyToken = page.getByRole("button", { name: "Buy Token Pack", exact: true });
        await buyToken.click();
        const purchase = page.getByRole("dialog", { name: "Token Pack", exact: true });
        await purchase.getByRole("button", { name: "Sign in to buy" }).waitFor();
        await page.keyboard.press("Escape");
        await purchase.waitFor({ state: "hidden" });
        assert(await buyToken.evaluate(button => button === document.activeElement));
        await page.goto(entry);
        const start = page.url();
        const documentStart = await page.evaluate(() => performance.timeOrigin);
        const purchaseSignIn = page.getByRole("button", { name: "Sign in to buy" });
        await purchaseSignIn.click();
        const auth = page.getByRole("dialog", { name: "Sign in", exact: true });
        await auth.waitFor();
        const lookup = auth.locator("form").filter({ has: page.locator('input[type="email"]') }).first();
        let releaseDiscovery;
        const held = new Promise(resolve => { releaseDiscovery = resolve; });
        await page.route(/\/api\/auth\/discover(?:\?|$)/, async route => {
            await held;
            await route.fulfill({ json: { code: 200, data: {
                mode: "sso", enforced: true, realmKey: "default-client", connectionKey: "cancelled-auth-dialog", displayName: "Delayed provider",
            } } });
        }, { times: 1 });
        await lookup.locator('input[type="email"]').fill("disabled-redirect@example.invalid");
        const requested = page.waitForRequest(request => new URL(request.url()).pathname === "/api/auth/discover");
        await lookup.locator('button[type="submit"]').click();
        await requested;
        let staleBegins = 0;
        page.on("request", request => {
            if (request.method() === "POST" && (request.postData() ?? "").includes('"cancelled-auth-dialog"')) staleBegins++;
        });
        const staleDiscovery = page.waitForResponse(response => new URL(response.url()).pathname === "/api/auth/discover");
        try {
            await page.keyboard.press("Escape");
            await auth.waitFor({ state: "hidden" });
            await purchase.waitFor();
            assert(await purchaseSignIn.evaluate(button => button === document.activeElement));
        } finally { releaseDiscovery(); }
        assert((await staleDiscovery).ok());
        await purchaseSignIn.click();
        await lookup.locator('input[type="email"]').fill("commerce-acceptance@example.com");
        const discovery = page.waitForResponse(response => new URL(response.url()).pathname === "/api/auth/discover");
        await lookup.locator('button[type="submit"]').click();
        assert((await discovery).ok());
        const login = auth.locator("form").filter({ has: page.locator('input[type="password"]') }).first();
        await login.locator('input[type="text"], input[autocomplete="username"]').first().fill(buyerAccount);
        await login.locator('input[type="password"]').fill(password);
        await login.locator('button[type="submit"]').first().click();
        await auth.waitFor({ state: "hidden" });
        assert.equal(staleBegins, 0);
        assert.equal(page.url(), start);
        assert.equal(await page.evaluate(() => performance.timeOrigin), documentStart);
        await page.waitForURL(url => url.pathname === "/shop" && url.searchParams.get("product") === "shop-token-pack");
        await page.getByRole("combobox", { name: "Payment option" }).click();
        await page.getByRole("option", { name: /^Dynamic manual(?: · USD)?$/ }).click();
        const review = purchase.getByRole("button", { name: "Review quote" });
        const quote = page.getByRole("region", { name: "Confirmed quote" });
        await quote.getByText("$6.00 USD", { exact: true }).waitFor();
        assert.deepEqual(await http(portal, path + "/orders", { headers: await cookieHeader() }), { items: [], nextCursor: null });
        await adminApi("products/shop-token-pack/channels", "PUT", { connectionId: "dynamic-manual", enabled: true, source: "mosaic",
            amountMinor: 700, currency: "USD" });
        await page.getByRole("button", { name: "Confirm purchase" }).click();
        await page.getByRole("alert").getByText("This quote has changed. Review a new quote to continue.", { exact: true }).waitFor();
        await review.click();
        await quote.getByText("$7.00 USD", { exact: true }).waitFor();
        await quote.getByText("Simulated payment", { exact: true }).waitFor();
        await page.screenshot({ path: join(dir, "storefront-quote.png") });

        let committedOrder;
        await page.route(portal + path + "/orders", async route => {
            const reply = await route.fetch();
            assert(reply.ok());
            committedOrder = (await reply.json()).data.orderNo;
            await route.abort("connectionreset");
        }, { times: 1 });
        await page.getByRole("button", { name: "Confirm purchase" }).click();
        await page.getByRole("alert").waitFor();
        assert(committedOrder);
        await page.reload();
        await page.getByRole("button", { name: "Continue purchase" }).click();
        await page.waitForURL(url => url.pathname === "/shop/orders/" + committedOrder);
        const dialog = page.getByRole("dialog", { name: "Simulated checkout" });
        await dialog.getByRole("button", { name: "Pay $7.00" }).waitFor();
        await page.screenshot({ path: join(dir, "storefront-checkout.png") });
        await dialog.getByRole("button", { name: "Back to order" }).click();
        await page.reload();
        const continuePay = page.getByRole("button", { name: "Continue payment" });
        await continuePay.click();
        await dialog.getByRole("button", { name: "Pay $7.00" }).waitFor();
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        await expect(continuePay).toBeFocused();
        await continuePay.click();
        await dialog.getByRole("button", { name: "Pay $7.00" }).click();
        await page.getByText("Payment confirmed", { exact: true }).waitFor();
        await page.getByText("Awaiting business fulfillment", { exact: true }).waitFor();
        assert.equal(await page.getByRole("link", { name: "Return to application" }).getAttribute("href"), "/");
        await page.getByText("Simulated payment", { exact: true }).waitFor();
        const reader = tokenFor("commerce-consumer", "order-service");
        const internalRoot = "/internal/commerce/v1/apps/demo";
        const confirmed = await http(core, internalRoot + "/orders/" + committedOrder, { token: reader });
        const adminOrder = await adminApi("orders/" + committedOrder);
        const buyerOrder = await http(portal, path + "/orders/" + committedOrder, { headers: await cookieHeader() });
        assert.deepEqual(adminOrder, confirmed);
        assert.deepEqual(buyerOrder, confirmed);
        assert.equal(confirmed.payments.length, 1);
        assert.equal(confirmed.payment.amountMinor, 700);
        const handoff = await http(core, internalRoot + "/fulfillments", { token: reader });
        assert.equal(handoff.items.filter(item => item.orderNo === committedOrder).length, 1);
        await page.screenshot({ path: join(dir, "storefront-result.png") });
        console.log("PASS: sign-in return, lost order response, manual checkout resumption and original fulfillment handoff");

        await http(portal, path + "/orders", { expected: 401 });
        const separateBuyer = await browser.newContext();
        try {
            const cookie = await createBuyer(separateBuyer);
            const headers = { Cookie: "clientAccessToken=" + cookie };
            assert.deepEqual(await http(portal, path + "/orders", { headers }), { items: [], nextCursor: null });
            await http(portal, path + "/orders/" + committedOrder, { headers, expected: 404 });
        } finally { await separateBuyer.close(); }
        await page.goto(shop);
        await page.getByRole("link", { name: "My orders", exact: true }).click();
        await page.getByRole("heading", { name: "My orders", exact: true }).waitFor();
        const originalOrder = page.getByRole("link", { name: "Token Pack", exact: true });
        assert.equal(await originalOrder.getAttribute("href"), "/shop/orders/" + committedOrder);
        await originalOrder.click();
        await page.getByText(committedOrder, { exact: true }).waitFor();
        console.log("PASS: My orders lists the buyer's orders and opens the original detail, with anonymous and second-buyer isolation");

        await delay(61_000);
        const paidPlans = [];
        for (const { name, interval, months, amount } of plans) {
            await page.goto(shop);
            await page.getByRole("button", { name: "Buy " + name, exact: true }).click();
            const purchase = page.getByRole("dialog", { name, exact: true });
            await purchase.getByLabel("Billing email").fill("commerce-acceptance@example.com");
            await purchase.getByLabel("Country code").fill("US");
            await purchase.getByRole("button", { name: "Review quote" }).click();
            const total = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(amount / 100);
            const perPeriod = `${total} USD / ${interval}`;
            await quote.getByText(perPeriod, { exact: true }).waitFor();
            await purchase.getByRole("button", { name: "Confirm purchase" }).click();
            const result = page.getByRole("dialog", { name: "Order details", exact: true });
            await result.getByText("Payment confirmed", { exact: true }).waitFor();
            await result.getByText("Sample delivery completed", { exact: true }).waitFor();
            await result.getByText("Paid through", { exact: true }).waitFor();
            await result.getByText(perPeriod, { exact: true }).waitFor();
            await result.getByRole("button", { name: "View order" }).click();
            const orderNo = new URL(page.url()).pathname.split("/").at(-1);
            const order = await adminApi("orders/" + orderNo);
            assert.equal(order.kind, "subscription_initial");
            assert.equal(order.product.billingInterval, interval);
            assert.equal(order.amountMinor, amount);
            assert(order.period?.paidAt);
            const monthNumber = instant => new Date(instant).getUTCFullYear() * 12 + new Date(instant).getUTCMonth();
            assert.equal(monthNumber(order.period.endsAt) - monthNumber(order.period.startsAt), months);
            assert.deepEqual(await http(portal, path + "/orders/" + orderNo, { headers: await cookieHeader() }), order);
            const subscription = await http(core, internalRoot + "/subscriptions/" + order.subscriptionId, { token: reader });
            assert.equal(subscription.periods[0].orderNo, orderNo);
            paidPlans.push({ interval, orderNo, paymentId: order.payment.paymentId, periodId: order.period.periodId, subscriptionId: order.subscriptionId, paidThrough: order.period.endsAt });
        }

        const monthly = paidPlans[0];
        await page.getByRole("link", { name: "My subscriptions", exact: true }).click();
        const monthlyCard = page.getByRole("article").filter({ has: page.getByRole("heading", { name: "Monthly Pack", exact: true }) });
        await monthlyCard.getByRole("button", { name: "Cancel at period end" }).click();
        await monthlyCard.getByRole("button", { name: "Keep subscription" }).click();
        await monthlyCard.getByRole("button", { name: "Cancel at period end" }).click();
        await monthlyCard.getByRole("button", { name: "Confirm cancellation" }).click();
        await monthlyCard.getByText("Cancellation scheduled", { exact: true }).waitFor();
        await page.reload();
        await monthlyCard.getByText("Cancellation scheduled", { exact: true }).waitFor();
        const mine = await http(portal, path + "/subscriptions", { headers: await cookieHeader() });
        const catalogGroup = await http(portal, path + "/products?subscriptionGroup=membership");
        assert.deepEqual(catalogGroup.items.map(item => item.productCode), ["shop-monthly"]);
        assert.deepEqual((await http(portal, path + "/subscription-groups")).items, [{ subscriptionGroup: "membership", name: "Membership" }]);
        assert.deepEqual((await http(core, internalRoot + "/subscription-groups", { token: reader })).items,
            [{ subscriptionGroup: "membership", name: "Membership" }]);
        await http(core, internalRoot + "/subscription-groups", {
            token: tokenFor("commerce-ungranted", "order-service"), expected: 403,
        });
        const scopedProducts = await http(core, internalRoot + "/products?subscriptionGroup=membership", { token: reader });
        assert.deepEqual(scopedProducts.items.map(item => item.productCode), ["shop-monthly"]);
        const filteredMine = await http(portal, path + "/subscriptions?subscriptionGroup=membership", { headers: await cookieHeader() });
        assert.deepEqual(filteredMine.items.map(item => item.subscriptionId), [monthly.subscriptionId]);
        const { buyer: subject } = await adminApi("orders/" + monthly.orderNo);
        const filter = new URLSearchParams({ ...subject, subscriptionGroup: "membership" });
        const businessSubscriptions = await http(core, internalRoot + "/subscriptions?" + filter, { token: reader });
        assert.deepEqual(businessSubscriptions, filteredMine);
        filter.set("userId", "another-buyer");
        assert.deepEqual((await http(core, internalRoot + "/subscriptions?" + filter, { token: reader })).items, []);
        await http(core, internalRoot + "/subscriptions?subscriptionGroup=membership", { token: reader, expected: 400 });
        assert.equal(mine.items.length, 3);
        const canceled = mine.items.find(item => item.subscriptionId === monthly.subscriptionId);
        assert.equal(canceled.paidThrough, monthly.paidThrough);
        assert.equal(canceled.cancelEffectiveAt, monthly.paidThrough);
        assert.equal(canceled.nextChargeAt, null);
        await page.goto(shop + "?product=shop-monthly");
        const blocked = page.getByRole("dialog", { name: "Monthly Pack", exact: true });
        await blocked.getByLabel("Billing email").fill("commerce-acceptance@example.com");
        await blocked.getByLabel("Country code").fill("US");
        await blocked.getByRole("button", { name: "Review quote" }).click();
        await blocked.getByRole("button", { name: "Confirm purchase" }).click();
        await blocked.getByRole("alert").getByText(/already have a subscription or a checkout in this group/).waitFor();

        await page.goto(shop + "/orders/" + paidPlans.at(-1).orderNo);

        const stranger = await browser.newContext();
        try {
            const strangerCookie = await createBuyer(stranger);
            await http(portal, path + "/orders/" + committedOrder, {
                headers: { Cookie: "clientAccessToken=" + strangerCookie }, expected: 404,
            });
            assert.deepEqual((await http(portal, path + "/subscriptions", {
                headers: { Cookie: "clientAccessToken=" + strangerCookie },
            })).items, []);
            await http(portal, path + "/subscriptions/" + monthly.subscriptionId + "/cancel", {
                method: "POST", headers: { Cookie: "clientAccessToken=" + strangerCookie, Origin: portal },
                body: {}, expected: 404,
            });
            const privateLink = await stranger.newPage();
            const orderRead = privateLink.waitForResponse(response =>
                new URL(response.url()).pathname === path + "/orders/" + committedOrder);
            await privateLink.goto(shop + "/orders/" + committedOrder);
            assert.equal((await orderRead).status(), 404);
            await privateLink.getByRole("alert").getByText(/^(This order or product is unavailable\.|该订单或商品不可用。)$/).waitFor();
            assert.equal(await privateLink.getByText("Payment confirmed", { exact: true }).count(), 0);
        } finally { await stranger.close(); }

        await page.setViewportSize({ width: 360, height: 800 });
        const mobileMenu = page.getByRole("button", { name: "Open menu" });
        await mobileMenu.click();
        await page.getByRole("menuitem", { name: "External project" }).waitFor();
        await page.keyboard.press("Escape");
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await page.screenshot({ path: join(dir, "storefront-mobile-light.png") });
        await page.getByRole("button", { name: "Appearance" }).click();
        await page.getByRole("menuitemradio", { name: "Dark", exact: true }).click();
        await page.getByRole("button", { name: /^Language:/ }).click();
        await page.getByRole("menuitemradio", { name: /中文/ }).click();
        await page.getByRole("heading", { name: "订单详情" }).waitFor();
        assert(await page.locator("html").evaluate(element => element.classList.contains("dark")));
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await page.screenshot({ path: join(dir, "storefront-mobile-dark.png") });
        await page.goto(shop);
        await page.getByRole("heading", { name: "商店", exact: true }).waitFor();
        assert(await page.locator("html").evaluate(element => element.classList.contains("dark")));
        await page.screenshot({ path: join(dir, "storefront-mobile-catalog.png") });
        await page.setViewportSize({ width: 1280, height: 850 });
        await page.screenshot({ path: join(dir, "storefront-desktop-dark.png") });
        await page.setViewportSize({ width: 360, height: 800 });
        const longName = "BusinessAccountTokenPack".repeat(4);
        await adminApi("products/shop-token-pack", "PATCH", { name: longName });
        await publishTokenPack();
        await page.reload();
        const longHeading = page.getByRole("heading", { name: longName, exact: true });
        await longHeading.waitFor();
        assert(await longHeading.evaluate(element => element.scrollWidth <= element.clientWidth));
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

        await adminApi("products/shop-token-pack", "PATCH", { status: "inactive" });
        await page.goto(shop + "?product=shop-token-pack");
        await page.getByText("此商品当前不可购买。", { exact: true }).waitFor();
        for (const { code } of plans) await adminApi(`products/shop-${code}`, "PATCH", { status: "inactive" });
        await page.goto(shop);
        await page.getByText("目前没有在售商品。", { exact: true }).waitFor();
        await page.goto(shop + "/orders/" + committedOrder + "?returnTo=https%3A%2F%2Fexample.com");
        await page.getByText("支付已确认", { exact: true }).waitFor();
        assert.equal(await page.getByRole("link", { name: "返回业务页面" }).count(), 0);

        await http(portal, path + "/shop", { expected: 200 });
        const registered = await findService(pageEntry.key);
        await platform("system/services/" + pageEntry.key, "PUT", {
            name: pageEntry.name, baseUrl: pageEntry.baseUrl, entryType: pageEntry.entryType,
            pathPattern: pageEntry.pathPattern, gatewayTargets: pageEntry.gatewayTargets, enabled: false,
            expectedServiceId: registered.id, expectedRevision: registered.configurationRevision });
        await compose("restart", "portal");
        await compose("up", "-d", "--no-build", "--wait", "--wait-timeout", "60", "portal");
        await http(portal, "/shop", { expected: 404 });
        assert.equal((await adminApi("orders/" + committedOrder)).status, "paid");
        assert.equal((await http(portal, path + "/orders/" + committedOrder, { headers: await cookieHeader() })).status, "paid");
        assert.equal((await http(core, internalRoot + "/orders/" + committedOrder, { token: reader })).status, "paid");
        console.log(JSON.stringify({ manualOrder: committedOrder, payment: confirmed.payment.paymentId, paidPlans, screenshots: dir }));
        console.log("PASS: automatic subscription, tenant isolation, theme and locale, and independently disabled Page Zone");
    } finally { await buyer.close(); }
}
