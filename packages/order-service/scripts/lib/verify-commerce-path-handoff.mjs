import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

export async function verifyCommercePathHandoff({
    primary, edgePort, callCore, orderAdmin, saveDemoSettings, context, page, pageApi,
    demoBindOne, assertSinglePaidOrder, demoServiceSdk, orders, writeEntry, startSite,
    handoffAdmin, restartOrder, renewOrderAdmin, dropNextHandoffReceipt, handoffReceiptDropped,
}) {
    const store = `https://store.gamma.test:${edgePort}`;
    const orderApi = "/api/commerce/v1/apps/demo";
    const checkouts = "/api/commerce/v2/apps/demo/checkouts";
    const connections = "apps/demo/provider-connections";
    const oldReturn = "/shop/orders/{orderNo}";
    const namedRoot = "/_apps/order-service/shop";
    const mount = { kind: "page", path: "/", zoneKey: "shop-page", preferred: true };
    let asset;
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
    await saveDemoSettings({ checkoutReturnPath: oldReturn });
    let domain = await callCore(dm + "publish", {
        expectedVersion: 0, configuration: { origin: store, capabilities, defaultApp: mount, mounts: [] },
    });
    const setIdentity = approval => callCore(dm + "identity", {
        origin: store, expectedVersion: domain.version, identity: approval,
    });
    domain = await setIdentity(identity);

    const movePlan = { action: "move", zoneKey: "shop-page", origin: primary, path: "/shop" };
    const restorePlan = restoreOperationId => ({ ...movePlan, action: "restore", restoreOperationId });
    const preview = plan => handoffAdmin("preview", "POST", plan);
    const preparation = (plan, result) => ({
        ...plan, inventoryFingerprint: result.inventory.inventoryFingerprint, coreFingerprint: result.core.coreFingerprint,
    });
    const prepare = (plan, result) => handoffAdmin("prepare", "POST", preparation(plan, result));
    const execute = ({ operationId }) => handoffAdmin("execute", "POST", { operationId });
    const cancel = ({ operationId }) => handoffAdmin("cancel", "POST", { operationId });
    const confirm = ({ operationId }, verificationFingerprint) =>
        handoffAdmin("confirm", "POST", { operationId, verificationFingerprint });
    const activeOperation = () => handoffAdmin("operation", "GET").then(({ operation }) => operation?.completed ? null : operation);
    async function readEntry() {
        const updated = (await callCore("system/services")).find(item => item.key === "shop-page");
        assert.equal(updated.id, initial.id);
        assert.equal(updated.scope, "shop");
        return updated;
    }
    async function updateFixtureEntry(operation) {
        entry = await writeEntry(operation, {
            expectedRevision: entry.configurationRevision, expectedServiceId: entry.id,
        });
        return entry;
    }
    async function prepareReady(plan) {
        const view = await preview(plan);
        assert.equal(view.inventory.complete, true);
        assert.deepEqual(view.inventory.blockers, []);
        assert.deepEqual(view.core.blockers, []);
        return prepare(plan, view);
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
    const inventory = () => orderAdmin("storefront-handoff?" + new URLSearchParams({ origin: primary, path: "/shop" }));
    const blockedBy = await inventory();
    assert.equal(blockedBy.complete, true);
    assert.ok(blockedBy.counts.connectionRecoveryPaths >= 2);
    assert.ok(blockedBy.blockers.includes("returnTemplates") && blockedBy.blockers.includes("pendingCheckouts"));
    const approvedAdminIds = (await settings()).adminIds;
    await saveDemoSettings({ adminIds: ["0"] });
    const incomplete = {
        origin: primary, path: "/shop", complete: false, blockers: ["COMMERCE_HANDOFF_INVENTORY_INCOMPLETE"],
    };
    assert.deepEqual(await inventory(), incomplete);
    assert.deepEqual(await preview(movePlan), { inventory: incomplete, core: null });
    await saveDemoSettings({ adminIds: approvedAdminIds });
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
    const identityBlocked = await preview(movePlan);
    assert.match(JSON.stringify(identityBlocked.core.blockers), /PORTAL_MIGRATION_REQUIRES_EXPLICIT_APPROVAL/);
    assert.equal((await latestDomain()).version, domain.version);
    domain = await setIdentity(null);

    // Leave the existing introspection quota in place. This isolated deployment
    // shares a single loopback bucket across the operator and buyer requests.
    await delay(60_000);
    await renewOrderAdmin();
    const staleInventory = await preview(movePlan);
    assert.deepEqual(staleInventory.inventory.blockers, []);
    await page.goto(primary + "/shop");
    const late = await beginHosted(page, "pack", demoBindOne.bindingId);
    assert.ok(orders.prepare("SELECT payment_id FROM op_biz_payment WHERE order_no = ? AND status = 'pending'")
        .get(late.orderNo)?.payment_id, "a payment was reserved after preview");
    await assert.rejects(prepare(movePlan, staleInventory), /409/);
    assert.equal(await activeOperation(), null);
    await late.pay.click();
    await page.waitForURL(url => url.origin === primary && url.pathname === "/shop/orders/" + late.orderNo);
    await assertSinglePaidOrder(demoServiceSdk, late.orderNo, 300);
    assert.equal((await readEntry()).pathPattern, "/shop/*");

    const staleDomain = await prepareReady(movePlan);
    domain = await callCore(dm + "publish", {
        expectedVersion: domain.version,
        configuration: {
            origin: store, capabilities, defaultApp: mount, mounts: [
                { kind: "page", path: "/orders/" + old.orderNo, zoneKey: "biz", targetPrefix: "/biz" },
            ],
        },
    });
    await assert.rejects(execute(staleDomain), /409/);
    assert.equal((await activeOperation()).operationId, staleDomain.operationId);
    await cancel(staleDomain);
    assert.equal(await activeOperation(), null);
    assert.equal((await execute(staleDomain)).completed, "cancelled");
    assert.equal((await readEntry()).pathPattern, "/shop/*");
    const destinationShadow = await preview(movePlan);
    assert.match(JSON.stringify(destinationShadow.core.blockers), /COMMERCE_HANDOFF_DOMAIN_PATH_OWNED/);
    domain = await callCore(dm + "publish", {
        expectedVersion: domain.version, configuration: { origin: store, capabilities, defaultApp: mount, mounts: [] },
    });

    const firstMovePreview = await preview(movePlan);
    assert.deepEqual(firstMovePreview.core.assetMountsToAdd.map(item => item.path), ["/assets"]);
    const firstMove = await prepare(movePlan, firstMovePreview);
    await assert.rejects(callCore("system/commerce-storefront-handoff/execute", {
        ...movePlan, operationId: firstMove.operationId, coreFingerprint: firstMovePreview.core.coreFingerprint,
    }), /401|403/, "a Core administrator alone cannot execute the write");
    dropNextHandoffReceipt();
    await assert.rejects(execute(firstMove), /503/);
    assert.equal(handoffReceiptDropped(), true);
    entry = await readEntry();
    assert.equal(entry.pathPattern, namedRoot + "/*", "Core committed before its reply was lost");
    domain = await latestDomain();
    assert.equal(domain.configuration.defaultApp.targetPrefix, namedRoot);
    const assetMount = domain.configuration.mounts.find(item => item.kind === "asset" && item.path === "/assets");
    assert.ok(assetMount, "the production migration bound the explicit asset mount");
    asset = { kind: "asset", path: assetMount.path, zoneKey: assetMount.zoneKey };
    assert.equal((await activeOperation()).operationId, firstMove.operationId);

    await restartOrder();
    assert.equal((await activeOperation()).operationId, firstMove.operationId);
    await assert.rejects(saveDemoSettings({ checkoutReturnPath: null }), /COMMERCE_STOREFRONT_HANDOFF_ACTIVE/);
    assert.equal((await assertSinglePaidOrder(demoServiceSdk, old.orderNo, 300)).paymentId, oldPaid.paymentId);
    const blockedReceipt = (await execute(firstMove)).coreReceipt;
    assert.equal(blockedReceipt.status, "committed");
    assert.equal(blockedReceipt.current, false, "withdrawing site identity keeps purchasing fenced");
    assert.equal((await activeOperation()).operationId, firstMove.operationId);
    assert.equal((await readEntry()).configurationRevision, entry.configurationRevision, "receipt replay must not repeat the route mutation");

    domain = await setIdentity(identity);
    const approvedReceipt = (await execute(firstMove)).coreReceipt;
    assert.match(approvedReceipt.verificationFingerprint, /^[a-f0-9]{64}$/);
    await assert.rejects(confirm(firstMove, "0".repeat(64)), /409/);
    assert.equal((await activeOperation()).operationId, firstMove.operationId);
    await confirm(firstMove, approvedReceipt.verificationFingerprint);
    assert.equal(await activeOperation(), null);
    console.log("PASS 4.2 write fence survives a lost Core response and an Order Service restart");

    domain = await setIdentity(null);
    const restore = await prepareReady(restorePlan(firstMove.operationId));
    await execute(restore);
    assert.equal(await activeOperation(), null);
    entry = await readEntry();
    domain = await latestDomain();
    assert.equal(domain.configuration.defaultApp.targetPrefix, "/shop");
    await delay(1200);
    assert.equal((await page.goto(primary + "/shop/config.json")).status(), 200);

    // Start a fresh bucket for the final transfer and browser verification.
    await delay(60_000);
    await renewOrderAdmin();
    const finalMove = await prepareReady(movePlan);
    const finalReceipt = (await execute(finalMove)).coreReceipt;
    assert.equal(finalReceipt.status, "committed");
    assert.equal((await activeOperation()).operationId, finalMove.operationId);
    entry = await readEntry();
    domain = await latestDomain();
    domain = await setIdentity(identity);
    const finalApproval = (await execute(finalMove)).coreReceipt;
    await confirm(finalMove, finalApproval.verificationFingerprint);
    assert.equal(await activeOperation(), null);

    domain = await setIdentity(null);
    const beforeOwnerChange = await preview(restorePlan(finalMove.operationId));
    assert.deepEqual(beforeOwnerChange.core.blockers, []);

    const ownerPort = await startSite((req, res) => {
        res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
        res.end("Application B " + req.url);
    });
    const registerB = (key, pathPattern) => callCore("system/services", {
        key, name: key, baseUrl: `http://127.0.0.1:${ownerPort}`, enabled: true,
        trustLevel: "first-party", entryType: "zone", pathPattern, grants: [],
    });
    await registerB("replacement-shop-orders", oldDeepLink);
    const rollback = restorePlan(finalMove.operationId);
    await assert.rejects(prepare(rollback, beforeOwnerChange), /409/);
    assert.equal(await activeOperation(), null);
    const shadowed = await preview(rollback);
    assert.match(JSON.stringify(shadowed.core.blockers), /PRIMARY_PATH_ALREADY_OWNED.*replacement-shop-orders/);
    await registerB("replacement-shop", "/shop/*");
    const reassigned = await preview(rollback);
    assert.match(JSON.stringify(reassigned.core.blockers), /PRIMARY_PATH_ALREADY_OWNED.*replacement-shop/);
    await assert.rejects(prepare(rollback, reassigned), /409/);
    assert.equal(await activeOperation(), null);
    domain = await setIdentity(identity);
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
    entry = await updateFixtureEntry("disable");
    assert.equal(await link(orderPath), null);
    assert.deepEqual(await readMenu(), []);
    await delay(1200);
    assert.equal((await pageApi(shop, "GET", orderPath)).status, 503);
    assert.match(await (await page.goto(primary + "/shop")).text(), /^Application B /);
    entry = await updateFixtureEntry("enable");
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
        interruptedCoreReplyRecovered: true, orderRestartedWhileFenced: true,
        staleInventoryRejected: true, staleDomainRejected: true, cancelledPlanRejected: true,
        destinationShadowRejected: true, explicitAssetAdded: true,
        rolledBackBeforeTransfer: true, rejectedAfterTransfer: true, hiddenPathStatus: 404,
        disabledLink: null, shadowedLink: null,
    };
}
