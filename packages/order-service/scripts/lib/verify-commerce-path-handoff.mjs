import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

export async function verifyCommercePathHandoff({
    primary, edgePort, callCore, orderAdmin, saveDemoSettings, context, page, pageApi,
    demoBindOne, assertSinglePaidOrder, demoServiceSdk, orders, writeEntry, startSite,
}) {
    const store = `https://store.gamma.test:${edgePort}`;
    const orderApi = "/api/commerce/v1/apps/demo";
    const checkouts = "/api/commerce/v2/apps/demo/checkouts";
    const connections = "apps/demo/provider-connections";
    const oldReturn = "/shop/orders/{orderNo}";
    const namedRoot = "/_apps/order-service/shop";
    const mount = { kind: "page", path: "/", zoneKey: "shop-page", preferred: true };
    const asset = { kind: "asset", path: "/assets", zoneKey: "shop-page-assets" };
    const capabilities = ["site", "assets", "locale"];
    const identity = {
        applicationKey: "client-app", realmKey: "default-client",
        api: {
            zoneKey: "shop-page", scope: "commerce", appKey: "demo",
            resourceKeys: ["mock-one"], checkoutKinds: ["product", "order"],
            allow: [
                "GET /v1/apps/:appKey/products", "GET /v1/apps/:appKey/orders",
                "GET /v1/apps/:appKey/orders/:id", "GET /v1/apps/:appKey/subscriptions",
                "GET /v1/apps/:appKey/subscriptions/:id",
                "POST /v2/apps/:appKey/checkouts", "POST /v2/apps/:appKey/checkouts/:checkoutId/handoff",
            ],
            checkoutDelegation: {
                operations: ["quote", "confirm", "pay", "retry", "refresh", "complete", "cancel"],
                resourceKeys: ["mock-one"],
            },
        },
    };
    const dm = "system/portal-domains/";
    const initial = (await callCore("system/services")).find(item => item.key === "shop-page");
    let entry = await writeEntry("name", { expectedRevision: initial.configurationRevision, expectedServiceId: initial.id });
    await writeEntry("asset");
    await saveDemoSettings({ checkoutReturnPath: oldReturn });
    let domain = await callCore(dm + "publish", {
        expectedVersion: 0, configuration: { origin: store, capabilities, defaultApp: mount, mounts: [asset] },
    });
    const setIdentity = approval => callCore(dm + "identity", {
        origin: store, expectedVersion: domain.version, identity: approval,
    });
    domain = await setIdentity(identity);

    async function updatePath(operation) {
        if (operation === "move") preflight();
        const updated = await writeEntry(operation, {
            expectedRevision: entry.configurationRevision, expectedServiceId: entry.id,
        });
        assert.equal(updated.id, initial.id);
        assert.equal(updated.scope, "shop");
        return updated;
    }
    async function latestDomain() {
        return (await callCore(dm + "history?" + new URLSearchParams({ origin: store })))[0];
    }
    const menu = await callCore("site/menu");
    const menuItem = { label: "Shop A orders", href: "/orders", entry: { zoneKey: "shop-page", id: initial.id } };
    await callCore("site/menu", { expectedRevision: menu.revision, items: [menuItem] }, "PUT");
    const readMenu = () => callCore("public/site/menu").then(data => data.items);
    const buyerApi = async (tab, method, path, body) => {
        const response = await pageApi(tab, method, path, body);
        assert.ok([200, 201].includes(response.status), `${method} ${path}: ${JSON.stringify(response)}`);
        return response.body.data;
    };
    const link = async path => (await callCore("public/site-links?" + new URLSearchParams({
        version: "2", targets: JSON.stringify([{ kind: "entry", name: "shop", path }]),
    })))[0];

    async function beginHosted(tab, productCode, bindingId) {
        const checkout = await buyerApi(tab, "POST", checkouts, { kind: "product", productCode, requestId: randomUUID() });
        let revision = checkout.revision;
        if (bindingId) {
            const quoted = await buyerApi(tab, "POST", `${checkouts}/${checkout.checkoutId}/quote`, {
                expectedRevision: revision, bindingId,
            });
            revision = quoted.revision;
        }
        const handoff = await buyerApi(tab, "POST", `${checkouts}/${checkout.checkoutId}/handoff`, {
            expectedRevision: revision,
        });
        assert.equal(new URL(handoff.url).origin, primary);
        await page.goto(handoff.url);
        await page.getByRole("button", { name: /Confirm purchase|确认购买/i }).click();
        const pay = page.getByRole("button", { name: /Simulate payment|确认模拟支付/i });
        await pay.waitFor();
        const orderNo = (await page.locator(".checkout-reference bdi").textContent()).trim();
        return { checkoutId: checkout.checkoutId, orderNo, pay };
    }

    await page.goto(primary + "/shop");
    const old = await beginHosted(page, "pack", demoBindOne.bindingId);
    const oldDeepLink = "/shop/orders/" + old.orderNo;
    const settings = () => orderAdmin("app-settings").then(({ items }) => items.find(item => item.appKey === "demo"));
    const legacyRecovery = path => path === "/shop" || path?.startsWith("/shop/");
    function blockers() {
        // This is a read-only inventory of the fixture database. All changes go through authenticated APIs.
        const app = orders.prepare("SELECT checkoutReturnPath FROM op_biz_commerce_app WHERE app_key = ?").get("demo");
        const providerRows = orders.prepare(
            "SELECT connection_id, execution_origins FROM op_biz_provider_connection WHERE app_key = ?",
        ).all("demo");
        const pendingSessions = orders.prepare(`
            SELECT c.source, c.handoff FROM op_biz_checkout c
            LEFT JOIN op_biz_order o ON o.order_no = c.orderNo
            WHERE c.appKey = ? AND c.expiresAt > ? AND (o.order_no IS NULL OR o.status = 'pending')
        `).all("demo", new Date().toISOString());
        const pendingPayments = orders.prepare(
            "SELECT checkout_entry FROM op_biz_payment WHERE app_key = ? AND status = 'pending'",
        ).all("demo");
        const pendingReturn = pendingSessions.some(({ source, handoff }) => [source, handoff].some(raw => {
            const stored = JSON.parse(raw);
            return stored?.publicOrigin === primary && legacyRecovery(stored.checkoutReturnPath);
        })) || pendingPayments.some(({ checkout_entry }) => {
            const value = JSON.parse(checkout_entry)?.recoveryUrl;
            if (!value) return false;
            const url = new URL(value);
            return url.origin === primary && legacyRecovery(url.pathname);
        });
        return [
            ...(legacyRecovery(app.checkoutReturnPath) ? ["app-return-template"] : []),
            ...providerRows.filter(row => JSON.parse(row.execution_origins)?.some(item =>
                item.origin === primary && legacyRecovery(item.recoveryPath))).map(row => row.connection_id),
            ...(pendingReturn ? ["pending-hosted-payment"] : []),
        ];
    }
    function preflight() {
        const found = blockers();
        if (found.length) throw Error("CHECKOUT_DEPENDENCIES: " + found.join(", "));
    }
    await assert.rejects(updatePath("move"), /app-return-template.*pending-hosted-payment/);
    const blockedBy = blockers();
    assert.ok(blockedBy.includes("dynamic-manual") && blockedBy.includes("mock-two"));
    const before = await callCore("system/services");
    assert.equal(before.find(item => item.key === "shop-page").pathPattern, "/shop/*");
    assert.equal(await link("/orders/" + old.orderNo), store + "/orders/" + old.orderNo);

    const pending = orders.prepare("SELECT payment_id FROM op_biz_payment WHERE order_no = ? AND status = 'pending'")
        .get(old.orderNo);
    assert.ok(pending?.payment_id);
    await old.pay.click();
    await page.waitForURL(url => url.origin === primary && url.pathname === oldDeepLink);
    const oldPaid = await assertSinglePaidOrder(demoServiceSdk, old.orderNo, 300);
    assert.equal(oldPaid.paymentId, pending.payment_id);
    console.log("PASS 5.3 preflight blocked the unresolved old return and the pending payment settled on its original route");
    await orderAdmin("apps/demo/products", "POST", {
        productCode: "monthly", name: "Handoff Monthly", purchaseType: "subscription", billingInterval: "month",
    });
    const monthly = await orderAdmin("apps/demo/products/monthly/channels", "PUT", {
        connectionId: "mock-one", enabled: true, source: "mosaic", amountMinor: 1200, currency: "USD",
    });
    await orderAdmin("apps/demo/products/monthly", "PATCH", { status: "active" });
    const monthlyPayment = await beginHosted(page, "monthly", monthly.bindingId);
    await monthlyPayment.pay.click();
    await page.waitForURL(url => url.origin === primary && url.pathname === "/shop/orders/" + monthlyPayment.orderNo);
    const monthlyOrder = await demoServiceSdk.getOrder(monthlyPayment.orderNo);
    assert.equal(monthlyOrder.status, "paid");
    assert.ok(monthlyOrder.subscriptionId);

    await saveDemoSettings({ checkoutReturnPath: null });
    for (const connectionId of ["mock-two", "dynamic-manual"]) {
        const connection = await orderAdmin(connections + "/" + connectionId);
        const executionOrigins = connection.executionOrigins.map(origin => {
            if (origin.origin !== primary || !legacyRecovery(origin.recoveryPath)) return origin;
            return { origin: primary };
        });
        await orderAdmin(connections + "/" + connectionId + "/execution-origins", "PUT", { executionOrigins });
    }
    await assert.rejects(updatePath("move"), /PORTAL_MIGRATION_REQUIRES_EXPLICIT_APPROVAL/);
    assert.equal((await latestDomain()).version, domain.version);
    domain = await setIdentity(null);
    entry = await updatePath("move");
    assert.equal(entry.pathPattern, namedRoot + "/*");
    domain = await latestDomain();
    assert.equal(domain.configuration.defaultApp.targetPrefix, namedRoot);
    entry = await updatePath("restore");
    domain = await latestDomain();
    assert.equal(domain.configuration.defaultApp.targetPrefix, "/shop");
    await delay(1200);
    assert.equal((await page.goto(primary + "/shop/config.json")).status(), 200);

    entry = await updatePath("move");
    await assert.rejects(
        writeEntry("restore", { expectedRevision: entry.configurationRevision - 1, expectedServiceId: entry.id }),
        /SERVICE_CONFIGURATION_CONFLICT/,
    );
    domain = await latestDomain();
    domain = await setIdentity(identity);

    const ownerPort = await startSite((req, res) => {
        res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
        res.end("Application B " + req.url);
    });
    const registerB = (key, pathPattern) => callCore("system/services", {
        key, name: key, baseUrl: `http://127.0.0.1:${ownerPort}`, enabled: true,
        trustLevel: "first-party", entryType: "zone", pathPattern, grants: [],
    });
    await registerB("replacement-shop-orders", oldDeepLink);
    await assert.rejects(updatePath("restore"), /PRIMARY_PATH_ALREADY_OWNED: replacement-shop-orders/);
    await registerB("replacement-shop", "/shop/*");
    await assert.rejects(updatePath("restore"), /PRIMARY_PATH_ALREADY_OWNED: replacement-shop(?:-orders)?$/);
    await assert.rejects(saveDemoSettings({ checkoutReturnPath: oldReturn }), /binding|绑定/i);
    assert.equal((await settings()).checkoutReturnPath, null);
    await saveDemoSettings();
    console.log("PASS 5.3 rollback before transfer and owner protection after transfer");

    await delay(1200);
    const b = await page.goto(primary + "/shop");
    assert.equal(b.status(), 200);
    assert.match(await b.text(), /^Application B /);
    const bDeep = await page.goto(primary + oldDeepLink);
    assert.equal(bDeep.status(), 200);
    assert.match(await bDeep.text(), /^Application B /);
    const hidden = namedRoot + "/orders/" + old.orderNo;
    assert.equal((await pageApi(page, "GET", hidden)).status, 404);

    assert.deepEqual(await readMenu(), [{ label: menuItem.label, href: store + "/orders" }]);
    const shop = await context.newPage();
    const assets = new Map();
    shop.on("response", response => {
        const url = new URL(response.url());
        if (url.origin === store && url.pathname.startsWith("/assets/")) {
            assets.set(url.pathname, { status: response.status(), type: response.headers()["content-type"] });
        }
    });
    const orderPath = "/orders/" + old.orderNo;
    assert.equal(await link(orderPath), store + orderPath);
    const config = await shop.goto(store + "/config.json");
    assert.equal(config.status(), 200);
    assert.equal((await pageApi(shop, "GET", hidden)).status, 404);
    const { appKey, shopPath, siteLogin } = await config.json();
    assert.deepEqual({ appKey, shopPath, siteLogin }, { appKey: "demo", shopPath: "/", siteLogin: true });
    await shop.goto(store + orderPath);
    await shop.getByRole("button", { name: /^(Sign in|登录)$/i }).first().click();
    await shop.waitForURL(url =>
        (url.origin === store && url.pathname === orderPath && url.searchParams.get("app") === "demo") ||
        (url.origin === primary && url.pathname === "/auth"),
    );
    const authUrl = new URL(shop.url());
    if (authUrl.origin === primary) {
        const redirect = authUrl.searchParams.get("redirect");
        assert.ok(redirect?.startsWith("/api/site-oidc/interaction/"));
        await shop.goto(primary + redirect);
    }
    assert.equal(new URL(shop.url()).origin, store);
    assert.equal(new URL(shop.url()).pathname, orderPath);
    await shop.getByText(old.orderNo, { exact: true }).first().waitFor();
    const foreignSession = await buyerApi(shop, "GET", "/api/auth/session");
    const primarySession = await buyerApi(page, "GET", "/api/auth/session");
    assert.equal(foreignSession.user.userId, primarySession.user.userId);
    for (const [extension, contentType] of [[/\.js$/, /javascript/], [/\.css$/, /text\/css/]]) {
        assert.ok([...assets].some(([path, result]) =>
            extension.test(path) && result.status === 200 && contentType.test(result.type)));
    }
    const order = await buyerApi(shop, "GET", orderApi + orderPath);
    assert.equal(order.orderNo, old.orderNo);
    assert.equal(order.status, "paid");
    await shop.goto(store + "/subscriptions");
    await shop.getByText("Handoff Monthly", { exact: false }).first().waitFor();
    const subscription = await buyerApi(shop, "GET", orderApi + "/subscriptions/" + monthlyOrder.subscriptionId);
    assert.equal(subscription.subscriptionId, monthlyOrder.subscriptionId);
    assert.equal(subscription.status, "active");

    console.log("PASS 5.3 mapped assets, buyer session, original order and active subscription");
    const newPayment = await beginHosted(shop, "pack");
    await newPayment.pay.click();
    const mappedReturn = "/orders/" + newPayment.orderNo;
    await page.waitForURL(url => url.origin === store && url.pathname === mappedReturn);
    const newPaid = await assertSinglePaidOrder(demoServiceSdk, newPayment.orderNo, 300);
    assert.equal((await buyerApi(page, "GET", orderApi + mappedReturn)).orderNo, newPayment.orderNo);

    domain = await setIdentity(null);
    entry = await updatePath("disable");
    assert.equal(await link(orderPath), null);
    assert.deepEqual(await readMenu(), []);
    await delay(1200);
    assert.equal((await pageApi(shop, "GET", orderPath)).status, 503);
    assert.match(await (await page.goto(primary + "/shop")).text(), /^Application B /);
    entry = await updatePath("enable");
    domain = await callCore(dm + "publish", {
        expectedVersion: domain.version, configuration: {
            origin: store, capabilities, defaultApp: mount, mounts: [
                asset, { kind: "page", path: orderPath, zoneKey: "biz", targetPrefix: "/biz" },
            ],
        },
    });
    assert.equal(await link(orderPath), null);
    assert.equal(await link("/subscriptions"), store + "/subscriptions");
    await delay(1200);
    assert.match(await (await shop.goto(store + orderPath)).text(), /Biz Page/);
    assert.match(await (await page.goto(primary + oldDeepLink)).text(), /^Application B /);

    return {
        blockedBy, entryId: entry.id, signingScope: entry.scope, logicalRoot: namedRoot,
        oldPaid, subscriptionId: subscription.subscriptionId, newPaid, paymentReturn: store + mappedReturn,
        assetResponses: [...assets].filter(([, result]) => result.status === 200).length,
        rolledBackBeforeTransfer: true, rejectedAfterTransfer: true, hiddenPathStatus: 404,
        disabledLink: null, shadowedLink: null,
    };
}
