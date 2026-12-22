import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { CommerceServiceSdk } from "./commerce-server-sdk.cjs";

const require = createRequire("/app/packages/order-service/package.json");
const { MosaicServerSdk, MosaicServiceClient } = require("@mosaic-base/server-sdk");
const { COMMERCE_DEMO_ORIGIN: origin, COMMERCE_DEMO_CORE: core, COMMERCE_DEMO_CONNECTION: connectionId,
    COMMERCE_DEMO_IDENTITY_SECRET: identitySecret } = process.env;
if (!origin || !core || !connectionId || !identitySecret) throw new Error("Incomplete Commerce demo configuration");
const auth = new MosaicServerSdk({
    baseUrl: core + "/api", serviceKey: "commerce-business-demo",
    serviceIdentitySecret: identitySecret,
});
const commerce = new CommerceServiceSdk(new MosaicServiceClient({ gatewayUrl: core, sdk: auth }), "demo");
const catalog = {
    "dental-cleaning": { name: "洁牙卡", amountMinor: 700, kind: "dental", description: "一次洁牙，购买后生成卡券凭证。" },
    "launch-campaign": { name: "活动商品", amountMinor: 900, kind: "campaign", description: "活动权益包，付款后记录活动领取凭证。" },
};
const db = new DatabaseSync(process.env.COMMERCE_DEMO_DATA || "/demo-data/operations.sqlite");
db.exec(`
    CREATE TABLE IF NOT EXISTS orders (order_no TEXT PRIMARY KEY, kind TEXT NOT NULL, receipt TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS refunds (refund_id TEXT PRIMARY KEY, order_no TEXT NOT NULL, amount_minor INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS cursors (stream TEXT PRIMARY KEY, value TEXT NOT NULL);
`);
const cursor = db.prepare("SELECT value FROM cursors WHERE stream = ?");
const saveCursor = db.prepare("INSERT INTO cursors VALUES (?, ?) ON CONFLICT(stream) DO UPDATE SET value=excluded.value");
const voucher = db.prepare("SELECT * FROM orders WHERE order_no = ?");
const issue = db.prepare("INSERT OR IGNORE INTO orders VALUES (?, ?, ?)");
const applyRefund = db.prepare("INSERT OR IGNORE INTO refunds VALUES (?, ?, ?)");
const adjustments = db.prepare("SELECT COALESCE(SUM(amount_minor),0) AS amount FROM refunds WHERE order_no = ?");

let draining = false;
async function drain() {
    if (draining) return;
    draining = true;
    try {
        const tasks = await commerce.listFulfillments(cursor.get("fulfillments")?.value);
        for (const { orderNo } of tasks.items) {
            const order = await commerce.getOrder(orderNo);
            const item = catalog[order.product.productCode];
            if (!item || order.product.fulfillmentServiceKey !== "commerce-business-demo") throw new Error("Unexpected fulfillment assignment");
            issue.run(orderNo, item.kind, `${item.kind}-${orderNo}`);
            await commerce.reportFulfillment(orderNo, voucher.get(orderNo).receipt);
        }
        saveCursor.run("fulfillments", tasks.nextCursor);
        const refunds = await commerce.listRefundChanges(cursor.get("refunds")?.value);
        for (const { refundId, orderNo, amountMinor } of refunds.items) {
            applyRefund.run(refundId, orderNo, amountMinor);
        }
        saveCursor.run("refunds", refunds.nextCursor);
    } finally {
        draining = false;
    }
}
const poll = () => drain().catch(error => console.error("Demo handoff unavailable", error.status ?? error.name));
setInterval(poll, 12_000).unref();

function send(res, status, data) {
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify(data));
}

async function buyer(req) {
    const match = (req.headers.cookie || "").match(/(?:^|;\s*)clientAccessToken=([^;]+)/);
    const identity = match && await auth.getClientSession(decodeURIComponent(match[1]));
    if (identity?.realmKey !== "default-client") throw Object.assign(new Error("请先登录"), { status: 401 });
    return identity;
}

function fail(status, message) {
    throw Object.assign(new Error(message), { status });
}

const index = readFileSync(new URL("./index.html", import.meta.url));
const script = readFileSync(new URL("./browser.js", import.meta.url));
createServer(async (req, res) => {
    try {
        const { pathname } = new URL(req.url, origin);
        if (req.method === "GET" && pathname === "/health") return send(res, 200, { ready: true });
        if (req.method === "GET" && ["/v1/shop", "/v1/shop/"].includes(pathname)) {
            res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
            return res.end(index);
        }
        if (req.method === "GET" && pathname === "/v1/browser.js") {
            res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
            return res.end(script);
        }
        if (req.method === "GET" && pathname === "/v1/catalog") return send(res, 200, { catalog });
        const start = pathname.match(/^\/v1\/drafts\/(dental-cleaning|launch-campaign)\/([a-f0-9-]{36})$/);
        const orderRoute = pathname.match(/^\/v1\/orders\/([a-f0-9-]{36})(\/refund)?$/);
        if (!start && !orderRoute) return send(res, 404, { message: "找不到该页面" });
        if (req.method === "POST" && req.headers.origin !== origin) fail(403, "仅支持同站操作");
        const identity = await buyer(req);
        if (req.method === "POST" && start) {
            const [, productCode, requestId] = start;
            const item = catalog[productCode];
            const draft = await commerce.prepareTransaction({
                requestId, handoff: true, userId: identity.userId, connectionId, productCode, name: item.name,
                pricing: { source: "mosaic", amountMinor: item.amountMinor, currency: "USD" },
                orderExtensions: { [item.kind]: { version: 1, data: { label: item.name }, buyerFields: ["label"] } },
            });
            return send(res, 200, draft);
        }
        if (orderRoute) {
            const [, orderNo, refund] = orderRoute;
            const order = await commerce.getOrder(orderNo);
            if (order.buyer.realmKey !== identity.realmKey || order.buyer.userId !== identity.userId ||
                order.product.fulfillmentServiceKey !== "commerce-business-demo") fail(404, "找不到该订单");
            if (req.method === "POST" && refund) {
                const digest = createHash("sha256").update(`demo-partial:${orderNo}`).digest("hex");
                const requestId = `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
                const result = await commerce.requestRefund(orderNo, { requestId, amountMinor: 200, reason: "Demo partial refund" });
                const resolved = ["requested", "unknown"].includes(result.status) ?
                    await commerce.recoverRefund(orderNo, result.refundId) : result;
                return send(res, 200, resolved);
            }
            if (req.method === "GET" && !refund) {
                const receipt = voucher.get(orderNo)?.receipt;
                return send(res, 200, { receipt: order.fulfillment?.status === "succeeded" ? receipt : undefined,
                    amountApplied: adjustments.get(orderNo).amount });
            }
        }
        return send(res, 405, { message: "不支持该操作" });
    } catch (error) {
        const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 600 ? error.status : 503;
        send(res, status, { message: status >= 500 ? "服务暂不可用，可稍后查看原订单" : error.message });
    }
}).listen(8210, "0.0.0.0");
