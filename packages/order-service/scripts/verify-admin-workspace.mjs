import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

async function createPendingOrder({ compose, http, portal, path, buyerHeaders, readOrder }) {
    const listing = (await http(portal, path + "/products")).items.find(item => item.productCode === "workspace-pack");
    const quote = await http(portal, path + "/products/workspace-pack/quotes", {
        method: "POST", headers: buyerHeaders, body: { bindingId: listing.channels[0].bindingId },
    });
    const order = await http(portal, path + "/orders", {
        method: "POST", headers: buyerHeaders, body: { quoteId: quote.quoteId, requestId: randomUUID() },
    });
    assert.match(order.orderNo, /^[a-f0-9-]{36}$/i);

    // Interrupt only this fixture's first fulfillment, after its payment has been recorded.
    const sqlite = sql => compose("exec", "-T", "order-service", "node", "-e",
        "const db = require('better-sqlite3')(process.env.SQLITE_DATABASE_PATH); db.exec(process.argv[1]); db.close();", sql);
    await sqlite("CREATE TRIGGER workspace_fixture_interrupt BEFORE UPDATE OF status ON op_biz_order_fulfillment" +
        " WHEN NEW.order_no = '" + order.orderNo + "' AND NEW.status = 'processing'" +
        " BEGIN SELECT RAISE(ABORT, 'Workspace acceptance interruption'); END;");
    try {
        const route = path + "/orders/" + order.orderNo;
        const response = await fetch(portal + route + "/pay", { method: "POST", headers: buyerHeaders });
        if (response.ok) {
            const payment = (await response.json()).data;
            assert.equal(payment.checkout?.type, "mock");
            await http(portal, route + "/payments/" + payment.checkout.paymentId + "/checkout", {
                method: "POST", headers: buyerHeaders, body: {}, expected: 500,
            });
        } else {
            assert.equal(response.status, 500);
        }
    } finally {
        await sqlite("DROP TRIGGER workspace_fixture_interrupt;");
    }
    const pending = await readOrder(order.orderNo);
    assert.equal(pending.status, "paid");
    assert.equal(pending.fulfillment.status, "pending");
    assert.equal(pending.fulfillment.attempts, 0);
    return pending;
}

export async function verifyAdminWorkspace(options) {
    const { adminOrigin, apiRoot, browser, core, createBuyer, http, nextAuthWindow, password,
        platform, portal, product, project, readerAccount, readerId, operatorAccount, operatorId, switchMode } = options;
    const role = async (name, permissions, users) => {
        const entry = await platform("role", "POST", { name });
        await platform("role/" + entry.id + "/perms", "PUT", { menuCodes: permissions });
        await membership(entry.id, users, "create");
        return entry.id;
    };
    const membership = (id, userIds, type) => platform("user/role/update", "POST", {
        userIds, roleId: String(id), type,
    });
    await role("Workspace readers", ["order-service:order:read"], [readerId, operatorId]);
    const writer = await role("Fulfillment writer", ["order-service:order:write"], [operatorId]);
    const settingsAccount = "workspace-settings";
    const settingsOperator = await platform("register", "POST", { account: settingsAccount, password });
    await role("Workspace setup", ["order-service:application:write"], [String(settingsOperator.id)]);
    await platform("auth/control/connections/username-password/configuration", "POST", { publicConfig: {
        version: 1, loginIdentifiers: ["username"], registrationEnabled: true,
        password: { minimumLength: 10, maximumLength: 128 }, recoveryEnabled: false, requireVerifiedIdentifier: false,
    } });
    await platform("auth/control/connections/username-password/status", "POST", { enabled: true });
    await platform("auth/control/realms/default-client/connections/username-password", "POST", { enabled: true });
    const identity = await platform("auth/control/identity-domains", "POST", { domainKey: "market-domain", name: "Market buyers" });
    await platform("auth/control/applications", "POST", { applicationKey: "market-client", name: "Second shop",
        sessionIssuerRef: "client-session", completionPolicyRef: "client-jit" });
    await platform("auth/control/realms", "POST", { realmKey: "market-buyers", name: "Second shop buyers",
        identityDomainId: String(identity.identityDomainId), applicationKey: "market-client" });
    await platform("system/services", "POST", { key: "commerce-shop", name: "Shop",
        baseUrl: "http://order-service:8104", entryType: "zone", pathPattern: "/shop/*", enabled: true, trustLevel: "first-party",
        gatewayTargets: { page: { serviceKey: "order-service", basePath: "/storefront" } } });
    const api = async (resource, method, body, appRoot = apiRoot) => {
        const { token } = await platform("auth/embed/order-service/session", "POST", {});
        return http(core, appRoot + "/" + resource, { method, body, token });
    };
    await api("provider-connections", "POST", {
        connectionId: "local-mock", providerCode: "mock", mode: "mock", accountLabel: "Workspace Mock", salesEnabled: true,
    });
    const { token } = await platform("auth/embed/order-service/session", "POST", {});
    await product(token, "workspace-pack", "Workspace Fixture Pack", 700);
    await api("products", "POST", { productCode: "market-workspace-pack", name: "Market Workspace Pack" },
        apiRoot.replace(/demo$/, "market"));

    const contexts = [];
    const newContext = async () => {
        const context = await browser.newContext();
        contexts.push(context);
        return context;
    };
    const signIn = async account => {
        const context = await newContext();
        assert.equal((await context.request.post(adminOrigin + "/api/session", {
            headers: { Origin: adminOrigin }, data: { account, password },
        })).status(), 200, "Admin session for " + account);
        return context;
    };
    const editRoute = "/api/workspaces/order-service/v1/apps/demo";
    const readOrder = orderNo => api("orders/" + orderNo);
    const clickResponse = async (page, button, method, suffix) => {
        const response = page.waitForResponse(item => item.request().method() === method &&
            new URL(item.url()).pathname.endsWith(suffix));
        await button.click();
        return response;
    };
    try {
        const buyer = await newContext();
        const buyerHeaders = { Cookie: "clientAccessToken=" + await createBuyer(buyer), Origin: portal };
        const pending = await createPendingOrder({ ...options, buyerHeaders, readOrder });
        await buyer.close();
        const orderNo = pending.orderNo;
        const suffix = "/orders/" + orderNo + "/fulfillment/retry";
        const deepLink = adminOrigin + "/embed/order-service/order?app=demo&order=" + orderNo;
        const operator = await signIn(operatorAccount);
        await operator.addInitScript(() => localStorage.setItem("mosaic-admin-theme", "dark"));
        const operatorPage = await operator.newPage();
        await operatorPage.goto(deepLink);
        await operatorPage.frameLocator("iframe").getByRole("button", { name: "重试履约", exact: true }).waitFor();

        await switchMode();
        const workspaceUrl = adminOrigin + "/commerce/order?app=demo&order=" + orderNo;
        const html = await (await operator.request.get(workspaceUrl)).text();
        assert(html.includes("data-commerce-fulfillment-ssr") && html.includes("内置样例"), "Authorized HTML has no Chinese fulfillment summary");
        await operatorPage.goto(deepLink);
        await operatorPage.waitForURL(url => url.pathname === "/commerce/order");
        const retryButton = operatorPage.getByRole("button", { name: "重试履约", exact: true });
        await retryButton.waitFor();
        assert.equal(await operatorPage.locator("iframe").count(), 0);
        await operatorPage.locator("html.dark").waitFor();
        const reader = await signIn(readerAccount);
        const readerPage = await reader.newPage();
        await readerPage.goto(operatorPage.url());
        await readerPage.getByRole("heading", { name: "原单与报价", exact: true }).waitFor();
        assert.equal(await readerPage.getByRole("button", { name: "重试履约", exact: true }).count(), 0);
        assert.equal((await reader.request.post(adminOrigin + editRoute + suffix, { headers: { Origin: adminOrigin } })).status(), 403);
        assert.equal((await operator.request.post(adminOrigin + editRoute + suffix, { headers: { Origin: "https://example.invalid" } })).status(), 403);
        assert.equal((await operator.request.get(adminOrigin + "/api/workspaces/unknown/v1/apps")).status(), 404);
        assert.equal((await operator.request.get(adminOrigin + editRoute.replace(/demo$/, "market") + "/orders/" + orderNo)).status(), 403);
        await reader.close();

        await membership(writer, [operatorId], "cancel");
        assert.equal((await clickResponse(operatorPage, retryButton, "POST", suffix)).status(), 403);
        assert.deepEqual((await readOrder(orderNo)).fulfillment, pending.fulfillment);
        await membership(writer, [operatorId], "create");
        assert.equal((await clickResponse(operatorPage, retryButton, "POST", suffix)).status(), 200);
        const receipt = "mock:" + orderNo;
        await operatorPage.getByText(receipt, { exact: true }).waitFor();
        await operatorPage.reload();
        await operatorPage.getByText(receipt, { exact: true }).waitFor();
        await operatorPage.getByRole("button", { name: "返回订单", exact: true }).click();
        const beforeLocale = operatorPage.url();
        await operatorPage.getByRole("combobox", { name: "界面语言", exact: true }).click();
        await operatorPage.getByRole("option", { name: "English", exact: true }).click();
        await operatorPage.getByRole("button", { name: "Search", exact: true }).waitFor();
        assert.equal(operatorPage.url(), beforeLocale);
        await operatorPage.getByRole("combobox", { name: "Interface language", exact: true }).click();
        await operatorPage.getByRole("option", { name: "简体中文", exact: true }).click();
        await operatorPage.getByRole("button", { name: "查询", exact: true }).waitFor();
        const result = await readOrder(orderNo);
        assert.equal(result.payment.paymentId, pending.payment.paymentId);
        assert.equal(result.fulfillment.status, "succeeded");
        assert.equal(result.fulfillment.attempts, 1);
        const events = (await api("orders/" + orderNo + "/events")).items;
        const successes = events.filter(event => event.type === "fulfillment_succeeded");
        assert.equal(successes.length, 1);
        assert.equal(String(successes[0].actorId), operatorId);
        assert.equal(successes[0].orderNo, orderNo);
        console.log("PASS " + project + ": Chinese dark SSR, language switch, real operator retry, reader and revoked-write rejection, same-origin and App boundaries, and one audited fulfillment for " + orderNo);
        await nextAuthWindow();

        const admin = await signIn("admin");
        const page = await admin.newPage();
        const catalog = page.getByRole("link", { name: "商品管理", exact: true }).first();
        const productRow = name => page.getByRole("row").filter({ hasText: name });
        await page.route("**/api/workspaces/order-service/v1/apps", route => route.fulfill({
            status: 503, json: { code: 503, msg: "Applications temporarily unavailable" },
        }), { times: 1 });
        await page.goto(adminOrigin + "/commerce/product?app=demo");
        const appError = page.getByRole("alert").filter({ hasText: "Applications temporarily unavailable" });
        await appError.getByRole("button", { name: "重试", exact: true }).click();
        await productRow("Workspace Fixture Pack").waitFor();
        await page.route("**/apps/demo/product-categories", route => route.fulfill({
            status: 404, json: { code: 404, msg: "Categories temporarily unavailable" },
        }), { times: 1 });
        await page.goto(adminOrigin + "/commerce/product?app=demo");
        const catalogError = page.getByRole("alert").filter({ hasText: "Categories temporarily unavailable" });
        await catalogError.getByRole("button", { name: "重试", exact: true }).click();
        await catalogError.waitFor({ state: "hidden" });
        const fixture = productRow("Workspace Fixture Pack");
        await fixture.waitFor();
        const channels = fixture.getByRole("button", { name: "渠道", exact: true });
        await channels.click();
        const dialog = page.getByRole("dialog");
        const connection = dialog.getByRole("combobox", { name: "支付连接", exact: true });
        await connection.click();
        const option = page.getByRole("option", { name: /Workspace Mock/ });
        await option.waitFor();
        assert.equal(await option.evaluate(element => Boolean(element.closest("[data-esmapp-overlay-instance]"))), true);
        await option.click();
        const checkChannel = dialog.getByRole("button", { name: "复核已保存渠道", exact: true });
        assert.equal((await clickResponse(page, checkChannel, "GET", "/channels/local-mock/check")).status(), 200);
        await dialog.getByText("可售", { exact: true }).waitFor();
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        await page.waitForFunction(() => document.activeElement?.textContent === "渠道");
        await page.waitForFunction(() => getComputedStyle(document.body).overflow !== "hidden");
        await channels.click();
        await dialog.waitFor();
        const initialBackground = await dialog.evaluate(element => getComputedStyle(element).backgroundColor);
        const themePage = await admin.newPage();
        await themePage.goto(adminOrigin);
        await themePage.getByRole("button", { name: "切换主题", exact: true }).click();
        await page.waitForFunction(previous => {
            const activeDialog = document.querySelector('[role="dialog"][data-state="open"]');
            return activeDialog && getComputedStyle(activeDialog).backgroundColor !== previous;
        }, initialBackground);
        await themePage.close();
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        await page.getByRole("tab", { name: "分类", exact: true }).click();
        await page.getByRole("button", { name: "新建分类", exact: true }).click();
        await dialog.getByLabel("分类标识", { exact: true }).fill("workspace-category");
        await dialog.getByLabel("分类名称", { exact: true }).fill("Workspace category");
        assert.equal((await clickResponse(page, dialog.getByRole("button", { name: "保存", exact: true }), "PUT", "/product-categories/workspace-category")).status(), 200);
        await productRow("Workspace category").waitFor();
        console.log("PASS: App and catalog retry, category write, channel review, nested Select, live overlay theme, focus and scroll cleanup");

        await page.getByRole("link", { name: "支付连接", exact: true }).first().click();
        const mock = productRow("Workspace Mock");
        await mock.getByRole("button", { name: "查看连接", exact: true }).click();
        await page.getByRole("heading", { name: "事件诊断", exact: true }).waitFor();
        const checkConnection = page.getByRole("button", { name: "运行核验", exact: true });
        assert.equal((await clickResponse(page, checkConnection, "POST", "/provider-connections/local-mock/check")).status(), 200);
        await page.getByRole("link", { name: "在 Services 管理发行", exact: true }).click();
        await page.waitForURL(url => url.pathname === "/services");
        console.log("PASS: payment connection diagnostics, readiness check and navigation to Services");
        await nextAuthWindow();

        const settings = await signIn(settingsAccount);
        const settingsPage = await settings.newPage();
        await settingsPage.goto(adminOrigin + "/embed/order-service");
        await settingsPage.waitForURL(url => url.pathname === "/commerce/settings");
        await settingsPage.getByRole("button", { name: "开通应用", exact: true }).waitFor();
        assert.equal(await settingsPage.getByRole("link", { name: "订单管理", exact: true }).count(), 0);
        await settings.close();
        await page.getByRole("link", { name: "应用设置", exact: true }).first().click();
        const market = page.getByRole("row").filter({ has: page.getByRole("cell", { name: "market", exact: true }) });
        await market.getByRole("button", { name: "配置", exact: true }).click();
        await page.getByLabel("Mosaic App", { exact: true }).fill("market-client");
        await page.getByLabel("店铺 Scope", { exact: true }).fill("shop");
        await page.getByLabel("店铺路径", { exact: true }).fill("/shop");
        await page.getByLabel("可售币种", { exact: true }).fill("USD");
        await page.getByRole("checkbox", { name: "允许新交易", exact: true }).uncheck();
        assert.equal((await clickResponse(page, page.getByRole("button", { name: "保存", exact: true }), "PUT", "/app-settings/market")).status(), 200);
        await market.getByRole("cell", { name: "暂停", exact: true }).waitFor();
        await page.reload();
        await market.getByRole("cell", { name: "暂停", exact: true }).waitFor();
        console.log("PASS: settings-only landing and persisted Market sales suspension");
        await catalog.click();
        await fixture.waitFor();
        await page.getByRole("combobox", { name: "Commerce 应用", exact: true }).click();
        await page.getByRole("option", { name: "market", exact: true }).click();
        await page.waitForURL(url => url.searchParams.get("app") === "market");
        await productRow("Market Workspace Pack").waitFor();
        assert.equal(await fixture.count(), 0);
        await page.reload();
        await productRow("Market Workspace Pack").waitFor();
        await page.getByRole("link", { name: "订单管理", exact: true }).first().click();
        await page.waitForURL(url => url.pathname === "/commerce/order" && url.searchParams.get("app") === "market");
        console.log("PASS: visible Demo to Market switch with reload and sidebar scope");
        await nextAuthWindow();

        const fragmentQuery = new URLSearchParams({
            protocolMajor: "1", appId: "order-service", instanceId: "commerce-orders", generation: "1", requestId: "1",
            pathname: "/unknown", search: "?app=demo", hash: "", mount: "/commerce",
        });
        const { token: fragmentToken } = await platform("auth/embed/order-service/session", "POST", {});
        await http(core, "/admin/commerce/_esmapp/fragment?" + fragmentQuery, { token: fragmentToken, expected: 404 });
        const orderDetail = page.getByRole("dialog");
        await page.goto(adminOrigin + "/commerce/order?app=demo&order=" + randomUUID());
        await orderDetail.getByRole("alert").getByText(/Order not found/i).waitFor();
        await page.route("**/orders/" + orderNo + "/workspace", route => route.fulfill({
            status: 404, json: { code: 404, msg: "Order temporarily unavailable" },
        }), { times: 1 });
        await page.goto(adminOrigin + "/commerce/order?app=demo&order=" + orderNo);
        await orderDetail.getByRole("alert").getByText("Order temporarily unavailable").waitFor();
        await orderDetail.getByRole("button", { name: "重试", exact: true }).click();
        await orderDetail.getByText(receipt, { exact: true }).waitFor();
        console.log("PASS: fragment 404 distinguished from business 404; order retry reads the original fulfillment");

        await switchMode("iframe");
        await operatorPage.goto(deepLink);
        await operatorPage.frameLocator("iframe").getByText(receipt, { exact: true }).waitFor();
        console.log("PASS: the same audited fulfillment is visible after switching Commerce back to iframe");
    } finally {
        await Promise.all(contexts.map(context => context.close()));
    }
}
