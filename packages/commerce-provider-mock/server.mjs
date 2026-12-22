import { createServer } from "node:http";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createDiscoveryHandler } from "@mosaic-base/app-runtime/server";
import { MosaicServerSdk, MosaicServiceClient, verifyGatewayContext } from "@mosaic-base/server-sdk";
import { MockError, requireMockEnabled } from "./runtime.mjs";
import { openMockStore } from "./store.mjs";

const env = process.env;
requireMockEnabled(env);

const secret = name => env[`${name}_FILE`] ? readFileSync(env[`${name}_FILE`], "utf8").trim() : env[name];
const serviceKey = "commerce-mock";
const scope = "commerce-provider-mock";
const serviceIdentitySecret = secret("SERVICE_IDENTITY_SECRET");
const gatewaySecret = secret("GATEWAY_CONTEXT_SECRET");
const origin = new URL(env.COMMERCE_MOCK_BUYER_ORIGIN).origin;
const portalOrigin = new URL(env.COMMERCE_MOCK_PORTAL_ORIGIN || origin).origin;
const signInRequired = "checkout_sign_in_required";
const refundDelay = Number(env.COMMERCE_MOCK_REFUND_DELAY_MS || 0);
if (!serviceIdentitySecret || !gatewaySecret || !Number.isSafeInteger(refundDelay) || refundDelay < 0 || refundDelay > 300_000) {
    throw new Error("Invalid Commerce Mock service configuration");
}
const fixtures = env.COMMERCE_MOCK_FIXTURES === "true";
const sdk = new MosaicServerSdk({ baseUrl: env.MOSAIC_API_URL, serviceKey, serviceIdentitySecret });
const services = new MosaicServiceClient({ gatewayUrl: env.MOSAIC_API_URL, sdk });
const database = resolve(env.COMMERCE_MOCK_DB_PATH ?? "/data/commerce-mock.sqlite");
mkdirSync(dirname(database), { recursive: true });
const store = openMockStore(database, { origin, refundDelay, fixtures, apps: new Set((env.COMMERCE_MOCK_APPS || "demo").split(",")) });
const discover = createDiscoveryHandler({ root: resolve(import.meta.dirname, "dist/mosaic") });

function respond(res, status, body) {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(body));
}

async function json(req) {
    if (req.headers["content-type"]?.split(";")[0] !== "application/json") throw new MockError(415, "Expected JSON");
    const chunks = [];
    let bytes = 0;
    for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > 32_768) throw new MockError(413, "Request too large");
        chunks.push(chunk);
    }
    try {
        const body = JSON.parse(Buffer.concat(chunks));
        if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
        return body;
    } catch {
        throw new MockError(400, "Invalid JSON");
    }
}

function routeContext(req, plane) {
    const context = verifyGatewayContext({ context: req.headers["x-mosaic-gateway-context"],
        signature: req.headers["x-mosaic-gateway-signature"] }, gatewaySecret, { plane, audience: serviceKey });
    if (!context || context.scope !== scope) throw new MockError(403, "Mock requires its approved Gateway scope");
}

async function control(req) {
    routeContext(req, "internal");
    const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? "");
    if (!bearer) throw new MockError(401, "Missing service identity");
    const result = await sdk.verifyServiceToken(bearer[1], serviceKey);
    if (!result.active || result.service?.key !== "order-service" || !result.service.grants?.includes("commerce:provider-control")) {
        throw new MockError(403, "Caller cannot control Mock payments");
    }
}

async function probeCheckout(operation) {
    try {
        const response = await fetch(`${portalOrigin}/api/${scope}/v1/checkout/${operation}`, {
            method: "POST", headers: { origin, "content-type": "application/json" }, body: "{}",
            redirect: "error", signal: AbortSignal.timeout(3_000),
        });
        if (response.status !== 401) {
            await response.body?.cancel();
            return false;
        }
        return (await response.json()).code === signInRequired;
    } catch {
        return false;
    }
}

async function handle(req, res) {
    const { pathname } = new URL(req.url, "http://mock.local");
    const artifact = await discover(pathname, req.method);
    if (artifact) return res.writeHead(artifact.status, artifact.headers).end(artifact.body);
    if (pathname === "/health" && req.method === "GET") return respond(res, 200, { status: "ok" });
    if (req.method !== "POST") throw new MockError(404, "Route not found");

    const operation = /^\/internal\/v1\/([a-z-]+)$/.exec(pathname)?.[1];
    if (operation && Object.hasOwn(store.operations, operation)) {
        await control(req);
        const result = await store.operations[operation](await json(req));
        if (operation !== "connection") return respond(res, 200, result);
        const [detailsReady, confirmReady, eventsReady] = await Promise.all([
            probeCheckout("details"),
            probeCheckout("confirm"),
            services.call({ targetServiceKey: "order-service", scope: "commerce",
                path: "/v1/provider-events/readiness", method: "GET" }).then(response => response.ok, () => false),
        ]);
        return respond(res, 200, { ...result, checkoutReady: detailsReady && confirmReady, eventsReady });
    }
    if (pathname === "/internal/v1/fixture-price" && fixtures) {
        await control(req);
        store.fixturePrice(await json(req));
        return respond(res, 200, { accepted: true });
    }
    if (pathname === "/internal/v1/fixture-renewal" && fixtures) {
        await control(req);
        return respond(res, 200, store.fixtureRenewal(await json(req)));
    }
    const checkout = /^\/public\/v1\/checkout\/(details|confirm)$/.exec(pathname)?.[1];
    if (checkout) {
        routeContext(req, "publicApi");
        if (req.headers.origin !== origin) throw new MockError(403, "Invalid checkout origin");
        const cookie = /(?:^|;\s*)clientAccessToken=([^;]+)/.exec(req.headers.cookie ?? "");
        const buyer = cookie && await sdk.getClientSession(cookie[1]);
        if (!buyer) return respond(res, 401, { code: signInRequired, message: "Sign in to continue" });
        const { ticket } = await json(req);
        if (typeof ticket !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(ticket)) throw new MockError(400, "Invalid checkout ticket");
        return respond(res, 200, store.checkout(ticket, buyer, checkout === "confirm"));
    }
    throw new MockError(404, "Route not found");
}

const server = createServer((req, res) => {
    handle(req, res).catch(error => {
        const status = error instanceof MockError ? error.status : 503;
        respond(res, status, { message: status === 503 ? "Mock provider unavailable" : error.message });
    });
});

let batch;
const timer = setInterval(() => {
    if (batch) return;
    batch = dispatch().catch(() => console.warn("Mock event dispatch will retry")).finally(() => { batch = undefined; });
}, 500);
timer.unref();

async function dispatch() {
    store.approveRefunds();
    for (const { id, body, attempts } of store.pendingEvents()) {
        try {
            const result = await services.call({ targetServiceKey: "order-service", scope: "commerce", path: "/v1/provider-events",
                method: "POST", body: JSON.parse(body), idempotencyKey: id });
            if (result.ok) store.acknowledge(id);
            else store.retry(id, attempts);
        } catch {
            store.retry(id, attempts);
        }
    }
}

async function shutdown() {
    clearInterval(timer);
    server.close(async () => {
        await batch;
        sdk.clearCache();
        store.close();
    });
}

process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
server.listen(Number(env.PORT || 8200), "0.0.0.0");
