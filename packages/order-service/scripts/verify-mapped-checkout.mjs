import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { symlinkSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const require = createRequire(import.meta.url);
const orderRoot = resolve(import.meta.dirname, "..");

// Only seed the local product. Activation through the Admin BFF is covered by verify-unified-checkout.
function seed(database) {
    const db = new (require("better-sqlite3"))(database, { fileMustExist: true });
    try {
        db.prepare(`INSERT INTO op_biz_product (app_key,product_code,name,version,fulfillment_key,status,purchase_type)
            VALUES ('demo','pack','Cross-site pack',1,'sample-receipt','active','one_time')`).run();
        for (const [id, amountMinor] of [["mock-one", 300], ["mock-two", 500], ["mock-other", 700]]) {
            db.prepare(`INSERT INTO op_biz_provider_connection
                (connection_id,app_key,provider_code,mode,account_label,sales_enabled,sales_revision)
                VALUES (?,'demo','mock','mock',?,1,1)`).run(id, id);
            db.prepare(`INSERT INTO op_biz_channel_binding
                (binding_id,app_key,product_code,connection_id,version,enabled,pricing,reviewed_by,reviewed_at)
                VALUES (?,'demo','pack',?,1,1,?,'fixture',?)`).run(randomUUID(), id,
                JSON.stringify({ source: "mosaic", amountMinor, currency: "USD" }), new Date().toISOString());
        }
    } finally {
        db.close();
    }
}

export async function verifyMappedCheckout({ primary, origin, context, call, core, root, clean, api }) {
    const serviceKey = "order-service";
    const socket = createServer().listen(0, "127.0.0.1");
    await once(socket, "listening");
    const port = socket.address().port;
    await new Promise(resolve => socket.close(resolve));
    const baseUrl = "http://127.0.0.1:" + port;
    const secret = await new Promise(resolve => {
        const id = randomUUID();
        function receive(message) {
            if (message.id !== id) return;
            core.off("message", receive);
            resolve(message.data.secret);
        }
        core.on("message", receive);
        core.send({ id, action: "service-identity", serviceKey });
    });
    const identity = { applicationKey: "client-app", realmKey: "default-client" };
    const app = { ...identity, appKey: "demo", publicOrigin: primary, adminIds: [], serviceKeys: [],
        checkoutPath: "/checkout", checkoutReturnPath: "/receipt/{orderNo}" };
    const database = join(root, "orders.sqlite");
    symlinkSync(join(orderRoot, "dist"), join(root, "dist"), "dir");
    const order = spawn(process.execPath, [join(orderRoot, "dist/src/main.js")], { cwd: root, stdio: "ignore",
        env: { ...clean, NODE_ENV: "test", DATABASE_PROVIDER: "sqlite", SQLITE_DATABASE_PATH: database,
            APP_PORT: String(port), GATEWAY_CONTEXT_SECRET: secret, SERVICE_IDENTITY_SECRET: secret,
            MOSAIC_API_URL: api, MOSAIC_SERVICE_KEY: serviceKey, COMMERCE_APPS: JSON.stringify([app]),
            COMMERCE_MOCK_ENABLED: "true", COMMERCE_MOCK_FIXTURE_DIR: join(root, "mock"), COMMERCE_MOCK_CHECKOUT: "manual" } });
    const page = await context.newPage();
    page.on("response", response => {
        const path = new URL(response.url()).pathname;
        if (response.request().isNavigationRequest() || path.startsWith("/api/") || response.status() >= 400)
            console.log(response.request().method(), path.replace(/[\w-]{24,}/g, "*"), response.status());
    });
    try {
        const deadline = Date.now() + 45_000;
        while (!await fetch(baseUrl + "/_ready").then(response => response.ok, () => false)) {
            assert(order.exitCode === null && Date.now() < deadline, "Build order-service and its storefront before running checkout");
            await delay(200);
        }
        seed(database);
        const service = { baseUrl, enabled: true, trustLevel: "first-party" };
        await call("system/services", { ...service, key: serviceKey, name: "Commerce", entryType: "none",
            scope: "commerce", grants: ["auth:introspect"], gatewayTargets: { publicApi: { serviceKey, basePath: "/public" }, internal: { serviceKey } } });
        await call("system/services", { ...service, key: "checkout-page", name: "Checkout", entryType: "zone",
            scope: "checkout", pathPattern: "/checkout/*", grants: [], gatewayTargets: { page: { serviceKey, basePath: "/checkout" } } });
        await call("system/portal-domains/publish", { expectedVersion: 0, configuration: {
            origin, defaultApp: { kind: "page", path: "/", zoneKey: "tickets" },
        } });
        const grant = { scope: "commerce", zoneKey: "tickets", appKey: app.appKey,
            resourceKeys: ["mock-one", "mock-two"], allow: ["POST /v1/apps/:appKey/checkouts", "GET /v1/apps/:appKey/orders/:id"] };
        await call("system/portal-domains/identity", { origin, expectedVersion: 1, identity: { ...identity, api: grant } });
        await page.goto(origin + "/secure");
        await page.waitForFunction(() => document.title === "Authenticated");
        const link = await page.evaluate(async () => {
            const response = await fetch("/api/commerce/v1/apps/demo/checkouts", {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ productCode: "pack", requestId: crypto.randomUUID() }),
            });
            return response.json();
        });
        assert.equal(link.code, 200);
        assert.equal(new URL(link.data.url).origin, primary);
        const ready = Date.now() + 15_000;
        // The test domains resolve through the browser's host resolver only.
        while (true) {
            const response = await page.goto(primary + app.checkoutPath);
            if (response.ok() && await page.locator('meta[name="mosaic-checkout-path"]').count()) break;
            assert(Date.now() < ready, "Checkout route did not propagate");
            await delay(1500);
        }
        await page.goto(link.data.url);
        const options = page.getByRole("combobox");
        await options.waitFor();
        assert.equal(await options.locator("option").count(), 2);
        await options.selectOption({ index: 1 });
        await page.getByRole("button", { name: /Confirm purchase|确认购买/ }).click();
        await page.getByRole("button", { name: /Simulate payment|模拟支付/ }).click();
        await page.waitForURL(url => url.origin === origin && url.pathname.startsWith("/receipt/"));
        const result = await page.evaluate(async () => {
            const id = location.pathname.split("/").at(-1);
            const response = await fetch("/api/commerce/v1/apps/demo/orders/" + id);
            const { data } = await response.json();
            return { status: data.status, count: data.payments.length, matched: data.orderNo === id, amount: data.amountMinor };
        });
        const { amount, ...receipt } = result;
        assert.deepEqual(receipt, { status: "paid", count: 1, matched: true });
        assert([300, 500].includes(amount));
        console.log("PASS: HTTPS custom site, OIDC, two approved channels, primary checkout and verified order on the original site");
    } finally {
        await page.close();
        order.kill();
        if (order.exitCode === null && order.signalCode === null) await once(order, "exit");
    }
}
