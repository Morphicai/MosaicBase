import assert from "node:assert/strict";
import { execFileSync, fork, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";
import { activate, approval, credential as issueMfCredential, integrate } from "../../../scripts/lib/declaration-acceptance.mjs";
import { CommerceServiceSdk } from "../../commerce-server-sdk/dist/index.js";

const require = createRequire(import.meta.url);
const home = resolve(import.meta.dirname, "../../..");
const orderRoot = resolve(import.meta.dirname, "..");
const { createPortal } = require(join(home, "packages/portal/dist/server.js"));
const { MosaicServerSdk, MosaicServiceClient } = require(join(home, "packages/server-sdk/dist/index.js"));

const root = mkdtempSync(join(tmpdir(), "mosaic-v2-acceptance-"));
const clean = Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG"].filter(k => process.env[k]).map(k => [k, process.env[k]]));
const rand = () => randomBytes(16).toString("hex");
const servers = [];
const pathHandoff = process.argv.includes("--path-handoff");

async function serve(server) {
    servers.push(server);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    return server.address().port;
}

async function freePort() {
    const sock = createServer().listen(0, "127.0.0.1");
    await once(sock, "listening");
    const p = sock.address().port;
    await new Promise(resolve => sock.close(resolve));
    return p;
}

function ipcCall(child, payload) {
    return new Promise((resolve, reject) => {
        const id = randomUUID();
        const timeout = setTimeout(() => reject(new Error(`IPC timeout: ${payload.action}`)), 20_000);
        function onMsg(msg) {
            if (msg.id !== id) return;
            clearTimeout(timeout);
            child.off("message", onMsg);
            if (msg.ok) resolve(msg.data);
            else reject(new Error(msg.error));
        }
        child.on("message", onMsg);
        child.send({ id, ...payload });
    });
}

let core, orderProc, mockProc, browser;
let coreLog = "", orderLog = "", mockLog = "";
const evidence = {
    timestamp: new Date().toISOString(),
    environment: "isolated-local-multi-service (Core + multi-domain HTTPS Portal + order-service + commerce-provider-mock + Edge)",
    scenarios: {},
};

try {
    execFileSync("openssl", [
        "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
        "-subj", "/CN=portal.alpha.test",
        "-keyout", join(root, "key"), "-out", join(root, "cert"),
    ], { stdio: "ignore" });

    let portalPort = 0;
    const edgePort = await serve(createHttpsServer({
        key: readFileSync(join(root, "key")),
        cert: readFileSync(join(root, "cert")),
    }, (req, res) => {
        const proxy = httpRequest({
            host: "127.0.0.1",
            port: portalPort,
            path: req.url,
            method: req.method,
            headers: { ...req.headers, "x-forwarded-proto": "https" },
        }, reply => {
            res.writeHead(reply.statusCode, reply.headers);
            reply.pipe(res);
        });
        proxy.on("error", () => res.writeHead(502).end("Bad Gateway"));
        req.pipe(proxy);
    }));

    const primary = `https://portal.alpha.test:${edgePort}`;
    const handoffOrigin = `https://handoff.beta.test:${edgePort}`;
    const approvedOrigin = `https://approved.beta.test:${edgePort}`;
    const routingSecret = rand();

    core = fork(resolve(home, "examples/shell-consumer/scripts/isolated-core.cjs"), [], {
        cwd: resolve(home, "packages/core"),
        env: {
            ...clean,
            MOSAIC_PORTAL_PUBLIC_URL: primary,
            MOSAIC_PORTAL_ROUTING_SECRET: routingSecret,
            MOSAIC_ACCEPTANCE_PHASE: "menu",
            MOSAIC_ACCEPTANCE_COMMERCE_HANDOFF: String(pathHandoff),
            MOSAIC_MF_WORKSPACE_ROOT: home,
            MOSAIC_MF_EXTENSIONS: "true",
            MOSAIC_MF_NODE_EXTENSIONS: "true",
            MOSAIC_MF_STORE: join(root, "mf-artifacts"),
        },
        stdio: ["ignore", "pipe", "pipe", "ipc"],
    });
    for (const s of [core.stdout, core.stderr]) s.on("data", c => { coreLog = (coreLog + c).slice(-24000); });
    const corePort = await new Promise((ok, fail) => {
        const timer = setTimeout(() => fail(new Error("Core startup timeout")), 60_000);
        core.on("message", msg => {
            if (msg.type === "ready") { clearTimeout(timer); ok(msg.port); }
            if (msg.type === "failure") { clearTimeout(timer); fail(new Error("Core fixture failed")); }
        });
    });
    const api = `http://127.0.0.1:${corePort}/api`;
    let adminBearer = "";

    async function callCore(path, body, method = body ? "POST" : "GET") {
        const res = await fetch(`${api}/${path}`, {
            method,
            headers: {
                "content-type": "application/json",
                ...(adminBearer ? { authorization: adminBearer } : {}),
            },
            body: body ? JSON.stringify(body) : undefined,
        });
        const payload = await res.json();
        if (!res.ok || payload.code !== 200) {
            throw new Error(`Core ${method} ${path} -> ${res.status}: ${payload.message || payload.msg || JSON.stringify(payload)}`);
        }
        return payload.data;
    }
    const coreOps = (path, method = "GET", body) => callCore(`system/${path}`, body, method);

    const adminPassword = rand() + "Ab5!";
    await callCore("setup/initialize", { account: "admin", password: adminPassword, siteName: "Unified Checkout Acceptance" });
    const loginData = await callCore("login", { account: "admin", password: adminPassword });
    adminBearer = loginData.accessToken.startsWith("Bearer ") ? loginData.accessToken : `Bearer ${loginData.accessToken}`;
    const adminProfile = await callCore("auth/user/me").catch(() => null);
    const adminUserId = String(adminProfile?.id ?? loginData.user?.id ?? "1");
    const beforeCommerce = await callCore("system/services");
    assert.equal(beforeCommerce.some(item => item.key === "order-service"), false);
    evidence.scenarios.platform_without_commerce = { adminSession: Boolean(adminBearer), commerceInstalled: false };

    const conn = await callCore("auth/control/connections", {
        connectionKey: "site-password",
        driverKey: "local-password",
        publicConfig: {
            version: 1,
            loginIdentifiers: ["username"],
            registrationEnabled: true,
            password: { minimumLength: 8, maximumLength: 128 },
            recoveryEnabled: false,
            requireVerifiedIdentifier: false,
        },
    });
    await callCore("auth/control/realms/default-client/connections", {
        connectionId: String(conn.connectionId),
        enabled: true,
        isDefault: true,
    });

    const defaultSitePort = await serve(createServer((req, res) => {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end("<!doctype html><html><body>Primary Site</body></html>");
    }));
    portalPort = await serve(createPortal({
        apiBaseUrl: api,
        siteUrl: `http://127.0.0.1:${defaultSitePort}`,
        publicUrl: primary,
        multiDomain: true,
        routingSecret,
        trustProxy: true,
        zoneTtlMs: 1000,
    }));
    const zonePort = await serve(createServer((req, res) => {
        const p = req.url.split("?")[0];
        if (p === "/biz/secure") {
            res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
            return res.end(`<!doctype html><html><head><title>Loading</title></head><body><script>
                fetch('/api/auth/session').then(r=>r.json()).then(({data})=>{
                    if (data && data.authenticated) document.title = 'Authenticated';
                    else location.assign('/auth/site/login?' + new URLSearchParams({ returnTo: location.pathname + location.search }));
                });
            </script></body></html>`);
        }
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end("<!doctype html><html><body>Biz Page</body></html>");
    }));
    const zoneBaseUrl = `http://127.0.0.1:${zonePort}`;
    await callCore("system/services", {
        key: "biz", name: "Business Site", baseUrl: zoneBaseUrl, entryType: "zone", pathPattern: "/biz/*",
        scope: "biz", enabled: true, trustLevel: "first-party",
        grants: ["auth:introspect", "order:verify", "commerce:transaction:prepare", "commerce:transaction:price"],
        gatewayTargets: { page: { serviceKey: "biz", basePath: "/biz" } },
    });
    const bizSecret = (await ipcCall(core, { action: "service-identity", serviceKey: "biz" })).secret;
    const bizServerSdk = new MosaicServerSdk({ baseUrl: api, serviceKey: "biz", serviceIdentitySecret: bizSecret });

    const mockPort = await freePort();
    const mockUrl = `http://127.0.0.1:${mockPort}`;
    const orderPort = await freePort();
    const orderBaseUrl = `http://127.0.0.1:${orderPort}`;

    const orderSvcReg = await callCore("system/services", {
        key: "order-service",
        name: "Commerce",
        baseUrl: orderBaseUrl,
        enabled: true,
        trustLevel: "first-party",
        entryType: "embed",
        menuTitle: "Commerce",
        scope: "commerce",
        permCodes: ["order-service:order:read", "order-service:product:read", "order-service:provider:read", "order-service:application:write"],
        grants: ["auth:introspect", "shell-config:read", "commerce:provider-control"],
        gatewayTargets: {
            publicApi: { serviceKey: "order-service", basePath: "/public" },
            admin: { serviceKey: "order-service", basePath: "/admin" },
            internal: { serviceKey: "order-service" },
        },
    });
    await callCore("system/services", {
        key: "shop-page", name: "Shop", baseUrl: orderBaseUrl, enabled: true, trustLevel: "first-party",
        entryType: "zone", scope: "shop", pathPattern: "/shop/*", grants: [],
        gatewayTargets: { page: { serviceKey: "order-service", basePath: "/storefront" } },
    });
    await callCore("system/services", {
        key: "checkout-page", name: "Checkout", baseUrl: orderBaseUrl, enabled: true, trustLevel: "first-party",
        entryType: "zone", scope: "standalone-pay", pathPattern: "/checkout/*", grants: [],
        gatewayTargets: { page: { serviceKey: "order-service", basePath: "/checkout" } },
    });
    await callCore("system/services", {
        key: "second-shop-page", name: "Second Shop", baseUrl: orderBaseUrl, enabled: true, trustLevel: "first-party",
        entryType: "zone", scope: "enterprise-store", pathPattern: "/enterprise/*", grants: [],
        gatewayTargets: { page: { serviceKey: "order-service", basePath: "/storefront" } },
    });
    const orderSecret = (await ipcCall(core, { action: "service-identity", serviceKey: "order-service" })).secret;

    const mockSecretPlaceholder = rand();
    const mockDbPath = join(root, "commerce-mock.sqlite");
    const startMock = (secretValue) => {
        const proc = spawn(process.execPath, [join(home, "packages/commerce-provider-mock/server.mjs")], {
            cwd: join(home, "packages/commerce-provider-mock"),
            env: {
                ...clean,
                PORT: String(mockPort),
                NODE_ENV: "test",
                MOSAIC_COMMERCE_ENV: "development",
                MOSAIC_COMMERCE_MOCK_ENABLED: "true",
                COMMERCE_MOCK_ENABLED: "true",
                COMMERCE_MOCK_BUYER_ORIGIN: primary,
                COMMERCE_MOCK_PORTAL_ORIGIN: `http://127.0.0.1:${corePort}`,
                COMMERCE_MOCK_DB_PATH: mockDbPath,
                COMMERCE_MOCK_APPS: "demo",
                MOSAIC_API_URL: api,
                SERVICE_IDENTITY_SECRET: secretValue,
                GATEWAY_CONTEXT_SECRET: secretValue,
            },
            stdio: ["ignore", "pipe", "pipe"],
        });
        for (const s of [proc.stdout, proc.stderr]) s.on("data", c => { mockLog = (mockLog + c).slice(-12000); });
        return proc;
    };

    mockProc = startMock(mockSecretPlaceholder);
    for (let i = 0; i < 60; i++) {
        if (await fetch(`${mockUrl}/health`).then(r => r.ok, () => false)) break;
        await delay(150);
    }
    await integrate(coreOps, "commerce-mock", mockUrl, ["auth:introspect", "commerce:provider-events"]);
    if (pathHandoff) await ipcCall(core, { action: "commerce-path-acceptance", operation: "observe-provider" });
    await activate(coreOps, "app.commerce-mock.sdk", "1.0.0");
    const mockSecret = (await ipcCall(core, { action: "service-identity", serviceKey: "commerce-mock" })).secret;
    mockProc.kill();
    await once(mockProc, "exit");
    mockProc = startMock(mockSecret);
    for (let i = 0; i < 60; i++) {
        if (await fetch(`${mockUrl}/health`).then(r => r.ok, () => false)) break;
        await delay(150);
    }

    const servicesList = await callCore("system/services");
    const orderSvcRow = servicesList.find(s => s.key === "order-service") ?? orderSvcReg;
    const mfCred = await issueMfCredential(coreOps, "order-service", {
        serviceId: orderSvcRow.id,
        serviceRevision: orderSvcRow.revision ?? 1,
    }, ["app.commerce-mock.payment"]);
    const mfCredFile = join(root, "order-mf-cred");
    writeFileSync(mfCredFile, mfCred.credential, { mode: 0o600 });

    const identity = { applicationKey: "client-app", realmKey: "default-client" };
    const commerceApps = [
        {
            ...identity,
            appKey: "demo",
            publicOrigin: primary,
            adminIds: [adminUserId],
            serviceKeys: ["biz"],
            shopScope: "shop",
            shopPath: "/shop",
            checkoutPath: "/checkout",
            checkoutReturnPath: "/shop/orders/{orderNo}",
            legacyOneTimeEnabled: true,
        },
        {
            ...identity,
            appKey: "enterprise",
            publicOrigin: primary,
            adminIds: [adminUserId],
            serviceKeys: [],
            shopScope: "enterprise-store",
            shopPath: "/enterprise",
        },
        {
            ...identity,
            appKey: "headless",
            publicOrigin: primary,
            adminIds: [adminUserId],
            serviceKeys: ["biz"],
            shopScope: null,
            shopPath: null,
            checkoutPath: null,
            legacyOneTimeEnabled: true,
        },
    ];
    const orderDbPath = join(root, "orders.sqlite");
    symlinkSync(join(orderRoot, "dist"), join(root, "dist"), "dir");
    const handoffFault = join(root, "handoff-receipt-fault.cjs");
    const armedFault = join(root, "handoff-receipt-armed");
    const observedFault = join(root, "handoff-receipt-observed");
    if (pathHandoff) {
        // Fail the Order process's receipt read after the real Core HTTP commit.
        // Keep the production Core URL for all auth and federated asset requests.
        writeFileSync(handoffFault, `
const fs = require("node:fs");
const fetchCore = global.fetch;
global.fetch = async function(input, init) {
    const response = await fetchCore(input, init);
    if (input !== ${JSON.stringify(api + "/system/commerce-storefront-handoff/execute")} ||
        init?.method !== "POST" || !response.ok || !fs.existsSync(${JSON.stringify(armedFault)})) return response;
    fs.unlinkSync(${JSON.stringify(armedFault)});
    await response.arrayBuffer();
    fs.writeFileSync(${JSON.stringify(observedFault)}, "");
    throw Error("Isolated fault: Core committed but Order did not read the response");
};
`, { mode: 0o600 });
    }

    async function startOrder() {
        const preload = pathHandoff ? ["--require", handoffFault] : [];
        orderProc = spawn(process.execPath, [...preload, join(orderRoot, "dist/src/main.js")], {
            cwd: root,
            env: {
                ...clean,
                NODE_ENV: "test",
                DATABASE_PROVIDER: "sqlite",
                SQLITE_DATABASE_PATH: orderDbPath,
                APP_PORT: String(orderPort),
                GATEWAY_CONTEXT_SECRET: orderSecret,
                SERVICE_IDENTITY_SECRET: orderSecret,
                MOSAIC_API_URL: api,
                MOSAIC_SERVICE_KEY: "order-service",
                COMMERCE_APPS: JSON.stringify(commerceApps),
                COMMERCE_MOCK_ENABLED: "true",
                COMMERCE_MOCK_FIXTURE_DIR: join(root, "mock"),
                COMMERCE_MOCK_CHECKOUT: "manual",
                COMMERCE_MF_CREDENTIAL_FILE: mfCredFile,
                COMMERCE_CHECKOUT_PRUNE_INTERVAL_MS: "400",
            },
            stdio: ["ignore", "pipe", "pipe"],
        });
        for (const s of [orderProc.stdout, orderProc.stderr]) s.on("data", c => { orderLog = (orderLog + c).slice(-24000); });
        const readyDeadline = Date.now() + 45_000;
        while (!(await fetch(`${orderBaseUrl}/_ready`).then(r => r.ok, () => false))) {
            assert(orderProc.exitCode === null && Date.now() < readyDeadline, `order-service failed to start: ${orderLog.slice(-800)}`);
            await delay(200);
        }
    }
    async function restartOrder() {
        orderProc.kill("SIGTERM");
        await once(orderProc, "exit");
        await startOrder();
    }
    await startOrder();

    let embedToken;
    async function renewOrderAdmin() {
        embedToken = (await callCore("auth/embed/order-service/session", {})).token;
    }
    await renewOrderAdmin();
    async function orderAdmin(path, method = "GET", body, extraHeaders = {}) {
        const res = await fetch(`http://127.0.0.1:${corePort}/admin/commerce/v1/${path}`, {
            method,
            headers: {
                "content-type": "application/json",
                authorization: `Bearer ${embedToken}`,
                ...extraHeaders,
            },
            body: body ? JSON.stringify(body) : undefined,
        });
        const payload = await res.json();
        if (!res.ok || payload.code !== 200) {
            throw new Error(`OrderAdmin ${method} ${path} -> ${res.status}: ${JSON.stringify(payload)}`);
        }
        return payload.data;
    }

    async function saveDemoSettings(overrides = {}) {
        const list = (await orderAdmin("app-settings")).items;
        const current = list.find(item => item.appKey === "demo");
        return orderAdmin("app-settings/demo", "PUT", {
            expectedRevision: current.revision,
            realmKey: current.realmKey,
            applicationKey: current.applicationKey,
            publicOrigin: current.publicOrigin,
            adminIds: current.adminIds,
            serviceKeys: current.serviceKeys,
            locales: current.locales?.length ? current.locales : ["en-US"],
            defaultLocale: current.defaultLocale || "en-US",
            currencies: current.currencies ?? [],
            defaultCurrency: current.defaultCurrency || "USD",
            shopScope: current.shopScope,
            shopPath: current.shopPath,
            checkoutPath: current.checkoutPath,
            checkoutReturnPath: current.checkoutReturnPath,
            salesEnabled: current.salesEnabled ?? true,
            legacyOneTimeEnabled: current.legacyOneTimeEnabled ?? true,
            ...overrides,
        });
    }
    await saveDemoSettings({ legacyOneTimeEnabled: true });
    const withoutPaddle = await orderAdmin("apps/demo/provider-connections");
    assert.equal(withoutPaddle.items.some(item => item.providerCode === "paddle"), false);
    assert.equal(withoutPaddle.capabilities.some(item => item.providerCode === "paddle"), false);
    evidence.scenarios.commerce_without_paddle = { paddleConnections: 0, paddleAvailable: false };

    await orderAdmin("apps/headless/provider-connections", "POST", {
        connectionId: "mock-headless", providerCode: "mock", mode: "mock", accountLabel: "Headless Mock", salesEnabled: true,
    });
    await orderAdmin("apps/headless/products", "POST", { productCode: "api-pack", name: "API Pack" });
    const headlessBinding = await orderAdmin("apps/headless/products/api-pack/channels", "PUT", {
        connectionId: "mock-headless", enabled: true, source: "mosaic", amountMinor: 400, currency: "USD",
    });
    await orderAdmin("apps/headless/products/api-pack", "PATCH", { status: "active" });

    await orderAdmin("apps/demo/provider-connections", "POST", {
        connectionId: "mock-one", providerCode: "mock", mode: "mock", accountLabel: "Mock One", salesEnabled: true,
    });
    await orderAdmin("apps/demo/provider-connections", "POST", {
        connectionId: "mock-two", providerCode: "mock", mode: "mock", accountLabel: "Mock Two", salesEnabled: true,
    });
    await orderAdmin("apps/demo/products", "POST", { productCode: "pack", name: "Starter Pack" });
    const demoBindOne = await orderAdmin("apps/demo/products/pack/channels", "PUT", {
        connectionId: "mock-one", enabled: true, source: "mosaic", amountMinor: 300, currency: "USD",
    });
    const demoBindTwo = await orderAdmin("apps/demo/products/pack/channels", "PUT", {
        connectionId: "mock-two", enabled: true, source: "mosaic", amountMinor: 500, currency: "USD",
    });
    await orderAdmin("apps/demo/products/pack", "PATCH", { status: "active" });

    await orderAdmin("apps/demo/products", "POST", { productCode: "alt-pack", name: "Alt Pack" });
    await orderAdmin("apps/demo/products/alt-pack/channels", "PUT", {
        connectionId: "mock-one", enabled: true, source: "mosaic", amountMinor: 600, currency: "USD",
    });
    await orderAdmin("apps/demo/products/alt-pack", "PATCH", { status: "active" });

    const mfCapability = { capabilityId: "app.commerce-mock.payment", contractMajor: 1, serviceKey: "commerce-mock", scope: "commerce-provider-mock" };
    await orderAdmin("apps/demo/provider-connections", "POST", {
        connectionId: "dynamic-manual", accountId: "mock-manual", mode: "mock",
        accountLabel: "Dynamic MF Manual", providerCode: "commerce-mock", salesEnabled: false, capability: mfCapability,
    });
    const mfCheck = await orderAdmin("apps/demo/provider-connections/dynamic-manual/check", "POST", {});
    assert.equal(mfCheck.passed, true, `MF connection check failed: ${JSON.stringify(mfCheck)}`);
    await orderAdmin("apps/demo/provider-connections/dynamic-manual", "PATCH", { salesEnabled: true });
    await orderAdmin("apps/demo/provider-connections/dynamic-manual/execution-origins", "PUT", {
        executionOrigins: [{ origin: primary, recoveryPath: "/shop/orders/{orderNo}" }],
    });
    await orderAdmin("apps/demo/products", "POST", { productCode: "mf-pack", name: "MF Provider Pack" });
    await orderAdmin("apps/demo/products/mf-pack/channels", "PUT", {
        connectionId: "dynamic-manual", enabled: true, source: "mosaic", amountMinor: 900, currency: "USD",
    });
    await orderAdmin("apps/demo/products/mf-pack", "PATCH", { status: "active" });

    await orderAdmin("apps/demo/provider-connections/mock-two/execution-origins", "PUT", {
        executionOrigins: [
            { origin: primary, recoveryPath: "/shop/orders/{orderNo}" },
            { origin: approvedOrigin, recoveryPath: "/receipt/{orderNo}" },
        ],
    });

    const dm = "system/portal-domains/";
    const bizMount = { kind: "page", path: "/", zoneKey: "biz" };

    await callCore(dm + "publish", { expectedVersion: 0, configuration: { origin: handoffOrigin, defaultApp: bizMount } });
    await callCore(dm + "identity", {
        origin: handoffOrigin,
        expectedVersion: 1,
        identity: {
            ...identity,
            api: {
                scope: "commerce",
                zoneKey: "biz",
                appKey: "demo",
                resourceKeys: ["mock-one"],
                checkoutKinds: ["product"],
                allow: [
                    "POST /v2/apps/:appKey/checkouts",
                    "POST /v2/apps/:appKey/checkouts/:checkoutId/handoff",
                ],
                checkoutDelegation: {
                    operations: ["quote", "confirm", "pay", "retry", "refresh", "complete", "cancel"],
                    resourceKeys: ["mock-one"],
                },
            },
        },
    });

    await callCore(dm + "publish", { expectedVersion: 0, configuration: { origin: approvedOrigin, defaultApp: bizMount } });
    await callCore(dm + "identity", {
        origin: approvedOrigin,
        expectedVersion: 1,
        identity: {
            ...identity,
            api: {
                scope: "commerce",
                zoneKey: "biz",
                appKey: "demo",
                resourceKeys: ["mock-two"],
                checkoutKinds: ["product", "order"],
                allow: [
                    "POST /v2/apps/:appKey/checkouts",
                    "GET /v2/apps/:appKey/checkouts/:checkoutId",
                    "POST /v2/apps/:appKey/checkouts/:checkoutId/quote",
                    "POST /v2/apps/:appKey/checkouts/:checkoutId/confirm",
                    "POST /v2/apps/:appKey/checkouts/:checkoutId/handoff",
                    "POST /v2/apps/:appKey/checkouts/:checkoutId/pay",
                    "POST /v2/apps/:appKey/checkouts/:checkoutId/refresh",
                    "POST /v2/apps/:appKey/checkouts/:checkoutId/complete",
                    "POST /v2/apps/:appKey/checkouts/:checkoutId/cancel",
                    "POST /v1/apps/:appKey/checkouts",
                    "GET /v1/apps/:appKey/orders/:id",
                ],
                checkoutDelegation: {
                    operations: ["quote", "confirm", "pay", "retry", "refresh", "complete", "cancel"],
                    resourceKeys: ["mock-two"],
                },
            },
        },
    });

    browser = await chromium.launch({
        channel: "msedge",
        headless: true,
        args: ["--host-resolver-rules=MAP *.test 127.0.0.1", "--no-proxy-server"],
    });
    const context = await browser.newContext({ ignoreHTTPSErrors: true, locale: "en-US" });
    const page = await context.newPage();

    for (const [path, appKey, other] of [["/shop", "demo", "enterprise"], ["/enterprise", "enterprise", "demo"]]) {
        const config = await page.goto(primary + path + "/config.json");
        assert.equal(config.status(), 200);
        assert.equal((await config.json()).appKey, appKey);
        assert.equal((await page.goto(primary + path + "/config.json?app=" + other)).status(), 404);
    }
    const scopePath = await page.goto(primary + "/enterprise-store/config.json");
    assert(!(await scopePath.text()).includes('"appKey":"enterprise"'),
        "the signing scope must not itself be a public address");


    const buyerPassword = rand() + "Ab9!";
    await page.goto(`${primary}/biz/page`);
    const regRes = await page.evaluate(async pwd => {
        const r = await fetch("/api/auth/realms/default-client/connections/site-password/register", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ username: "buyer_one", password: pwd }),
        });
        return { status: r.status, body: await r.json() };
    }, buyerPassword);
    assert.equal(regRes.body.code, 200);
    const sessionInfo = await page.evaluate(async () => (await fetch("/api/auth/session")).json());
    const buyer1Id = sessionInfo.data.user.userId;
    assert.ok(buyer1Id);

    async function pageApi(targetPage, method, urlPath, body) {
        return targetPage.evaluate(async ({ m, p, b }) => {
            const res = await fetch(p, {
                method: m,
                credentials: "same-origin",
                headers: b !== undefined ? { "content-type": "application/json" } : {},
                body: b !== undefined ? JSON.stringify(b) : undefined,
            });
            const text = await res.text();
            let parsed = null;
            try { parsed = JSON.parse(text); } catch {}
            return { status: res.status, body: parsed };
        }, { m: method, p: urlPath, b: body });
    }

    async function signInForeign(targetPage, foreignOrigin) {
        await targetPage.goto(`${foreignOrigin}/secure`);
        await targetPage.waitForFunction(
            pOrigin => document.title === "Authenticated" || (location.origin === pOrigin && location.pathname === "/auth"),
            primary,
            { timeout: 15_000 },
        );
        if (new URL(targetPage.url()).origin === primary && new URL(targetPage.url()).pathname === "/auth") {
            const redirectPath = new URL(targetPage.url()).searchParams.get("redirect");
            assert.ok(redirectPath?.startsWith("/api/site-oidc/interaction/"));
            await targetPage.goto(primary + redirectPath);
            await targetPage.waitForFunction(() => document.title === "Authenticated", null, { timeout: 15_000 });
        }
        assert.equal(new URL(targetPage.url()).origin, foreignOrigin);
    }

    const demoServiceSdk = new CommerceServiceSdk(new MosaicServiceClient({ gatewayUrl: api, sdk: bizServerSdk }), "demo");
    const headlessServiceSdk = new CommerceServiceSdk(new MosaicServiceClient({ gatewayUrl: api, sdk: bizServerSdk }), "headless");

    async function assertSinglePaidOrder(sdkClient, orderNo, expectedAmountMinor) {
        const ord = await sdkClient.getOrder(orderNo);
        assert.equal(ord.status, "paid");
        assert.equal(ord.amountMinor, expectedAmountMinor);
        const succeeded = ord.payments.filter(p => p.status === "succeeded");
        assert.equal(succeeded.length, 1);
        return {
            orderNo: ord.orderNo,
            status: ord.status,
            amountMinor: ord.amountMinor,
            currency: ord.currency,
            paymentId: succeeded[0].paymentId,
            paymentCount: ord.payments.length,
            succeededPayments: 1,
        };
    }

    if (pathHandoff) {
        const declaration = await callCore("system/application-declarations", {
            origin: orderBaseUrl, expectedAppKey: "order-service",
        });
        const approved = await callCore("system/application-declarations/order-service/approve", approval(
            declaration, ["auth:introspect", "shell-config:read", "commerce:provider-control"],
        ));
        assert.equal(approved.serviceId, orderSvcReg.id);
        assert.equal(approved.state, "active");
        assert.deepEqual(approved.activePageEntries, []);
        const { verifyCommercePathHandoff } = await import("./lib/verify-commerce-path-handoff.mjs");
        const Database = require("better-sqlite3");
        const orders = new Database(orderDbPath, { readonly: true, fileMustExist: true });
        try {
            evidence.scenarios["5.3_commerce_path_handoff"] = await verifyCommercePathHandoff({
                primary, edgePort, callCore, orderAdmin, saveDemoSettings, context, page, pageApi,
                demoBindOne, assertSinglePaidOrder, demoServiceSdk, orders,
                writeEntry: (operation, options) => ipcCall(core, { action: "commerce-path-acceptance", operation, ...options }),
                startSite: handler => serve(createServer(handler)),
                handoffAdmin: (path, method, body) => orderAdmin(`storefront-handoff/${path}`, method, body, {
                    "x-mosaic-core-authorization": adminBearer,
                }),
                restartOrder, renewOrderAdmin,
                dropNextHandoffReceipt: () => writeFileSync(armedFault, "", { mode: 0o600, flag: "wx" }),
                handoffReceiptDropped: () => existsSync(observedFault),
            });
        } finally {
            orders.close();
        }
    } else {
        await verifyUnifiedCheckout({
            primary, handoffOrigin, approvedOrigin, orderBaseUrl, orderDbPath, orderSvcReg, callCore, orderAdmin,
            saveDemoSettings, context, page, pageApi, signInForeign, demoBindOne, demoBindTwo, headlessBinding,
            assertSinglePaidOrder, demoServiceSdk, headlessServiceSdk, buyer1Id, buyerPassword, dm, identity,
        });
    }

    console.log("PASS isolated Commerce acceptance:");
    console.log(JSON.stringify(evidence, null, 2));
} catch (error) {
    console.error("ACCEPTANCE FAILED:", error);
    if (coreLog) console.error("--- CORE LOG TAIL ---\n", coreLog.slice(-2000));
    if (orderLog) console.error("--- ORDER LOG TAIL ---\n", orderLog.slice(-2000));
    if (mockLog) console.error("--- MOCK LOG TAIL ---\n", mockLog.slice(-2000));
    process.exitCode = 1;
} finally {
    for (const proc of [orderProc, mockProc, core]) {
        try { proc?.kill("SIGKILL"); } catch {}
    }
    for (const s of servers) {
        try { s.closeAllConnections?.(); s.close(); } catch {}
    }
    rmSync(root, { recursive: true, force: true });
    await browser?.close();
}

async function verifyUnifiedCheckout({
    primary, handoffOrigin, approvedOrigin, orderBaseUrl, orderDbPath, orderSvcReg, callCore, orderAdmin,
    saveDemoSettings, context, page, pageApi, signInForeign, demoBindOne, demoBindTwo, headlessBinding,
    assertSinglePaidOrder, demoServiceSdk, headlessServiceSdk, buyer1Id, buyerPassword, dm, identity,
}) {
    // 5.1.1 Single-domain headless (zero official pages)
    await page.goto(`${primary}/biz/page`);
    const hCreate = await pageApi(page, "POST", "/api/commerce/v2/apps/headless/checkouts", {
        kind: "product", productCode: "api-pack", requestId: randomUUID(),
    });
    assert.equal(hCreate.status, 200);
    const hHandoff = await pageApi(page, "POST", `/api/commerce/v2/apps/headless/checkouts/${hCreate.body.data.checkoutId}/handoff`, {
        expectedRevision: hCreate.body.data.revision,
    });
    assert.ok(hHandoff.status >= 400, "headless app without checkoutPath must reject handoff");
    const hQuote = await pageApi(page, "POST", `/api/commerce/v2/apps/headless/checkouts/${hCreate.body.data.checkoutId}/quote`, {
        expectedRevision: hCreate.body.data.revision, bindingId: headlessBinding.bindingId,
    });
    const hConfirm = await pageApi(page, "POST", `/api/commerce/v2/apps/headless/checkouts/${hCreate.body.data.checkoutId}/confirm`, {
        expectedRevision: hQuote.body.data.revision, quoteId: hQuote.body.data.quote.quoteId,
    });
    const hPay = await pageApi(page, "POST", `/api/commerce/v2/apps/headless/checkouts/${hCreate.body.data.checkoutId}/pay`, {
        expectedRevision: hConfirm.body.data.revision, preference: "auto",
    });
    assert.equal(hPay.body.data.action.type, "mock");
    const hDone = await pageApi(page, "POST", `/api/commerce/v2/apps/headless/checkouts/${hCreate.body.data.checkoutId}/complete`, {
        expectedRevision: hPay.body.data.snapshot.revision, paymentId: hPay.body.data.action.paymentId,
    });
    assert.equal(hDone.body.data.phase, "paid");
    evidence.scenarios["5.1.1_single_domain_headless"] = await assertSinglePaidOrder(headlessServiceSdk, hDone.body.data.order.orderNo, 400);

    // 5.1.2 Same-origin dual UI (Shop Dialog + Standalone Hosted Page)
    await page.goto(`${primary}/shop`);
    const buyBtn = page.getByRole("button", { name: /Buy Starter Pack|购买 Starter Pack/i });
    await buyBtn.waitFor({ timeout: 15_000 });
    await buyBtn.click();
    const shopDialog = page.getByRole("dialog");
    await shopDialog.getByRole("button", { name: /Confirm purchase|确认购买/i }).waitFor({ timeout: 10_000 });
    await shopDialog.getByRole("button", { name: /Confirm purchase|确认购买/i }).click();
    await shopDialog.getByRole("button", { name: /Simulate payment|确认模拟支付/i }).waitFor({ timeout: 10_000 });
    const shopOrderText = await shopDialog.locator(".checkout-reference bdi").textContent();
    await shopDialog.getByRole("button", { name: /Simulate payment|确认模拟支付/i }).click();
    await shopDialog.getByText(/Payment confirmed|支付已确认/i).waitFor({ timeout: 10_000 });
    evidence.scenarios["5.1.2a_same_origin_shop_dialog"] = await assertSinglePaidOrder(demoServiceSdk, shopOrderText.trim(), 300);

    const sCreate = await pageApi(page, "POST", "/api/commerce/v2/apps/demo/checkouts", {
        kind: "product", productCode: "pack", requestId: randomUUID(),
    });
    const sHandoff = await pageApi(page, "POST", `/api/commerce/v2/apps/demo/checkouts/${sCreate.body.data.checkoutId}/handoff`, {
        expectedRevision: sCreate.body.data.revision,
    });
    assert.equal(sHandoff.status, 200);
    await page.goto(sHandoff.body.data.url);
    await page.getByRole("button", { name: /Confirm purchase|确认购买/i }).waitFor({ timeout: 10_000 });
    await page.getByRole("button", { name: /Confirm purchase|确认购买/i }).click();
    await page.getByRole("button", { name: /Simulate payment|确认模拟支付/i }).waitFor({ timeout: 10_000 });
    const standaloneOrderNo = (await page.locator(".checkout-reference bdi").textContent()).trim();
    await page.getByRole("button", { name: /Simulate payment|确认模拟支付/i }).click();
    await page.waitForURL(url => url.pathname.includes(`/shop/orders/${standaloneOrderNo}`), { timeout: 10_000 });
    evidence.scenarios["5.1.2b_same_origin_standalone_page"] = await assertSinglePaidOrder(demoServiceSdk, standaloneOrderNo, 300);

    // 5.1.3 Multi-domain handoff-only site (restricted receipt, no GET, delegated connection intersection)
    const foreignPage = await context.newPage();
    await signInForeign(foreignPage, handoffOrigin);
    const fCreate = await pageApi(foreignPage, "POST", "/api/commerce/v2/apps/demo/checkouts", {
        kind: "product", productCode: "pack", requestId: randomUUID(),
    });
    assert.equal(fCreate.status, 200);
    assert.equal(fCreate.body.data.restricted, true, "handoff-only site without GET must receive restricted receipt");
    assert.deepEqual(fCreate.body.data.allowedOperations, ["handoff"]);
    assert.equal(fCreate.body.data.channels, undefined);

    const fDeniedGet = await pageApi(foreignPage, "GET", `/api/commerce/v2/apps/demo/checkouts/${fCreate.body.data.checkoutId}`);
    assert.ok([403, 404].includes(fDeniedGet.status), `handoff-only site must be denied GET, got ${fDeniedGet.status}`);
    assert.equal(fDeniedGet.body?.data?.checkoutId, undefined);

    const fHandoff1 = await pageApi(foreignPage, "POST", `/api/commerce/v2/apps/demo/checkouts/${fCreate.body.data.checkoutId}/handoff`, {
        expectedRevision: fCreate.body.data.revision,
    });
    const fHandoff2 = await pageApi(foreignPage, "POST", `/api/commerce/v2/apps/demo/checkouts/${fCreate.body.data.checkoutId}/handoff`, {
        expectedRevision: fCreate.body.data.revision,
    });
    assert.equal(fHandoff1.status, 200);
    assert.equal(fHandoff2.body.data.url, fHandoff1.body.data.url, "lost handoff replay returns identical URL");
    assert.equal(new URL(fHandoff1.body.data.url).origin, primary);

    await page.goto(fHandoff1.body.data.url);
    await page.getByRole("button", { name: /Confirm purchase|确认购买/i }).waitFor({ timeout: 10_000 });
    assert.equal(await page.getByLabel(/Payment option|支付方式/i).count(), 0, "only 1 delegated connection (mock-one) should be exposed");
    await page.getByText("$3.00", { exact: true }).waitFor();
    await page.getByRole("button", { name: /Confirm purchase|确认购买/i }).click();
    await page.getByRole("button", { name: /Simulate payment|确认模拟支付/i }).waitFor({ timeout: 10_000 });
    const handoffOrderNo = (await page.locator(".checkout-reference bdi").textContent()).trim();
    await page.getByRole("button", { name: /Simulate payment|确认模拟支付/i }).click();
    await Promise.race([
        page.waitForURL(url => url.pathname.includes(`/shop/orders/${handoffOrderNo}`), { timeout: 10_000 }),
        page.getByText(/Payment confirmed|支付已确认/i).waitFor({ timeout: 10_000 }),
    ]);
    evidence.scenarios["5.1.3_multi_domain_handoff_only"] = await assertSinglePaidOrder(demoServiceSdk, handoffOrderNo, 300);

    // 5.1.4 Multi-domain approved same-page execution
    const approvedPage = await context.newPage();
    await signInForeign(approvedPage, approvedOrigin);
    const aCreate = await pageApi(approvedPage, "POST", "/api/commerce/v2/apps/demo/checkouts", {
        kind: "product", productCode: "pack", requestId: randomUUID(),
    });
    assert.equal(aCreate.status, 200);
    assert.equal(aCreate.body.data.restricted, undefined);
    assert.equal(aCreate.body.data.channels.length, 1);
    assert.equal(aCreate.body.data.channels[0].bindingId, demoBindTwo.bindingId);
    const aQuote = await pageApi(approvedPage, "POST", `/api/commerce/v2/apps/demo/checkouts/${aCreate.body.data.checkoutId}/quote`, {
        expectedRevision: aCreate.body.data.revision, bindingId: demoBindTwo.bindingId,
    });
    const aConfirm = await pageApi(approvedPage, "POST", `/api/commerce/v2/apps/demo/checkouts/${aCreate.body.data.checkoutId}/confirm`, {
        expectedRevision: aQuote.body.data.revision, quoteId: aQuote.body.data.quote.quoteId,
    });
    const aPay = await pageApi(approvedPage, "POST", `/api/commerce/v2/apps/demo/checkouts/${aCreate.body.data.checkoutId}/pay`, {
        expectedRevision: aConfirm.body.data.revision, preference: "auto",
    });
    assert.equal(aPay.body.data.action.type, "mock");
    assert.equal(aPay.body.data.action.origin, approvedOrigin, "approved foreign origin must execute same-page");
    assert.equal(aPay.body.data.snapshot.order.payment.executionMode, "same_page");
    const aDone = await pageApi(approvedPage, "POST", `/api/commerce/v2/apps/demo/checkouts/${aCreate.body.data.checkoutId}/complete`, {
        expectedRevision: aPay.body.data.snapshot.revision, paymentId: aPay.body.data.action.paymentId,
    });
    assert.equal(aDone.body.data.phase, "paid");
    evidence.scenarios["5.1.4_multi_domain_approved_same_page"] = await assertSinglePaidOrder(demoServiceSdk, aDone.body.data.order.orderNo, 500);

    // 5.1.5 Independent MF Provider (Node MF + Browser MF in real Edge)
    await page.goto(`${primary}/biz/page`);
    const mfCreate = await pageApi(page, "POST", "/api/commerce/v2/apps/demo/checkouts", {
        kind: "product", productCode: "mf-pack", requestId: randomUUID(),
    });
    const mfHandoff = await pageApi(page, "POST", `/api/commerce/v2/apps/demo/checkouts/${mfCreate.body.data.checkoutId}/handoff`, {
        expectedRevision: mfCreate.body.data.revision,
    });
    await page.goto(mfHandoff.body.data.url);
    await page.getByRole("button", { name: /Confirm purchase|确认购买/i }).waitFor({ timeout: 10_000 });
    await page.getByRole("button", { name: /Confirm purchase|确认购买/i }).click();
    const mfOrderNo = (await page.locator(".checkout-reference bdi").textContent()).trim();
    const mfRegionDialog = page.locator(".shop-checkout-region dialog");
    await mfRegionDialog.waitFor({ timeout: 15_000 });
    await mfRegionDialog.getByRole("button").first().click();
    await page.waitForURL(url => url.pathname.includes(`/shop/orders/${mfOrderNo}`), { timeout: 15_000 });
    evidence.scenarios["5.1.5_independent_mf_provider"] = await assertSinglePaidOrder(demoServiceSdk, mfOrderNo, 900);

    // 5.1.6 Business Draft (Server SDK -> v2 draft checkout)
    const draft = await demoServiceSdk.prepareTransaction({
        requestId: randomUUID(),
        userId: buyer1Id,
        connectionId: "mock-one",
        productCode: "custom-service",
        name: "Custom Consultation",
        pricing: { source: "mosaic", amountMinor: 1200, currency: "USD" },
    });
    await page.goto(`${primary}/biz/page`);
    const dCreate = await pageApi(page, "POST", "/api/commerce/v2/apps/demo/checkouts", { kind: "draft", quoteId: draft.quoteId });
    assert.equal(dCreate.status, 200);
    assert.equal(dCreate.body.data.phase, "quoted");
    assert.equal(dCreate.body.data.quote.amountMinor, 1200);
    const dConfirm = await pageApi(page, "POST", `/api/commerce/v2/apps/demo/checkouts/${dCreate.body.data.checkoutId}/confirm`, {
        expectedRevision: dCreate.body.data.revision, quoteId: draft.quoteId,
    });
    const dPay = await pageApi(page, "POST", `/api/commerce/v2/apps/demo/checkouts/${dCreate.body.data.checkoutId}/pay`, {
        expectedRevision: dConfirm.body.data.revision, preference: "auto",
    });
    const dDone = await pageApi(page, "POST", `/api/commerce/v2/apps/demo/checkouts/${dCreate.body.data.checkoutId}/complete`, {
        expectedRevision: dPay.body.data.snapshot.revision, paymentId: dPay.body.data.action.paymentId,
    });
    assert.equal(dDone.body.data.phase, "paid");
    evidence.scenarios["5.1.6_business_draft"] = await assertSinglePaidOrder(demoServiceSdk, dDone.body.data.order.orderNo, 1200);

    // 5.1.7 Cross-version concurrency, replay & wrong authorization
    const raceReqId = randomUUID();
    const preRaceQuote = await pageApi(page, "POST", "/api/commerce/v1/apps/demo/products/pack/quotes", {
        bindingId: demoBindOne.bindingId,
    });
    assert.ok([200, 201].includes(preRaceQuote.status));
    const [v1OrderRace, v2CreateRace] = await Promise.all([
        pageApi(page, "POST", "/api/commerce/v1/apps/demo/orders", { quoteId: preRaceQuote.body.data.quoteId, requestId: raceReqId }),
        pageApi(page, "POST", "/api/commerce/v2/apps/demo/checkouts", { kind: "product", productCode: "pack", requestId: raceReqId }),
    ]);
    assert.ok([200, 201].includes(v1OrderRace.status));
    assert.ok([200, 201].includes(v2CreateRace.status));
    const replaySame = await pageApi(page, "POST", "/api/commerce/v2/apps/demo/checkouts", {
        kind: "product", productCode: "pack", requestId: raceReqId,
    });
    assert.equal(replaySame.status, 200);
    assert.equal(replaySame.body.data.checkoutId, v2CreateRace.body.data.checkoutId);
    const replayDifferent = await pageApi(page, "POST", "/api/commerce/v2/apps/demo/checkouts", {
        kind: "product", productCode: "alt-pack", requestId: raceReqId,
    });
    assert.equal(replayDifferent.status, 409, "reusing requestId with different product must return 409");
    const raceByOrder = await pageApi(page, "POST", "/api/commerce/v2/apps/demo/checkouts", {
        kind: "order", orderNo: v1OrderRace.body.data.orderNo,
    });
    assert.equal(raceByOrder.status, 200);
    assert.equal(
        raceByOrder.body.data.checkoutId,
        v2CreateRace.body.data.checkoutId,
        "raced order must resolve to the same checkoutId as v2 product checkout",
    );
    const racePay = await pageApi(page, "POST", `/api/commerce/v2/apps/demo/checkouts/${raceByOrder.body.data.checkoutId}/pay`, {
        expectedRevision: raceByOrder.body.data.revision, preference: "auto",
    });
    await pageApi(page, "POST", `/api/commerce/v2/apps/demo/checkouts/${raceByOrder.body.data.checkoutId}/complete`, {
        expectedRevision: racePay.body.data.snapshot.revision, paymentId: racePay.body.data.action.paymentId,
    });
    const raceOrderEvidence = await assertSinglePaidOrder(demoServiceSdk, v1OrderRace.body.data.orderNo, 300);

    const forbiddenKind = await pageApi(foreignPage, "POST", "/api/commerce/v2/apps/demo/checkouts", {
        kind: "draft", quoteId: draft.quoteId,
    });
    assert.equal(forbiddenKind.status, 403, "disallowed checkoutKind on mapped site must return 403");

    const anonCtx = await browser.newContext({ ignoreHTTPSErrors: true });
    const anonPage = await anonCtx.newPage();
    await anonPage.goto(`${primary}/biz/page`);
    const unauthRes = await pageApi(anonPage, "POST", "/api/commerce/v2/apps/demo/checkouts", {
        kind: "product", productCode: "pack", requestId: randomUUID(),
    });
    assert.equal(unauthRes.status, 401);

    await anonPage.evaluate(async pwd => {
        await fetch("/api/auth/realms/default-client/connections/site-password/register", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ username: "buyer_two", password: pwd }),
        });
    }, buyerPassword);
    const wrongBuyerGet = await pageApi(anonPage, "GET", `/api/commerce/v2/apps/demo/checkouts/${sCreate.body.data.checkoutId}`);
    assert.ok([403, 404].includes(wrongBuyerGet.status), `wrong buyer got ${wrongBuyerGet.status}`);
    await anonCtx.close();

    await callCore(dm + "identity", { origin: handoffOrigin, expectedVersion: 2, identity });
    const revokedRes = await pageApi(foreignPage, "POST", "/api/commerce/v2/apps/demo/checkouts", {
        kind: "product", productCode: "pack", requestId: randomUUID(),
    });
    assert.ok([403, 404].includes(revokedRes.status), `revoked site grant must be denied, got ${revokedRes.status}`);
    evidence.scenarios["5.1.7_concurrency_replay_authz"] = {
        racedOrder: raceOrderEvidence,
        replayDifferentStatus: replayDifferent.status,
        forbiddenKindStatus: forbiddenKind.status,
        unauthStatus: unauthRes.status,
        wrongBuyerStatus: wrongBuyerGet.status,
        revokedSiteStatus: revokedRes.status,
    };

    // 5.2 Per-app switch, in-flight recovery, fallback, rollback & expiry prune
    await page.goto(`${primary}/biz/page`);
    const preSwitchLinkReqId = randomUUID();
    const preSwitchLink = await pageApi(page, "POST", "/api/commerce/v1/apps/demo/checkouts", {
        productCode: "pack", requestId: preSwitchLinkReqId,
    });
    assert.ok([200, 201].includes(preSwitchLink.status));

    const preSwitchQuote = await pageApi(page, "POST", "/api/commerce/v1/apps/demo/products/pack/quotes", {
        bindingId: demoBindOne.bindingId,
    });
    const preSwitchOrder = await pageApi(page, "POST", "/api/commerce/v1/apps/demo/orders", {
        quoteId: preSwitchQuote.body.data.quoteId, requestId: randomUUID(),
    });
    const preSwitchPay = await pageApi(page, "POST", `/api/commerce/v1/apps/demo/orders/${preSwitchOrder.body.data.orderNo}/pay`, {});
    assert.ok([200, 201].includes(preSwitchPay.status));
    const preSwitchPaymentId = preSwitchPay.body.data.payment.paymentId;

    // Mapped-site legacy v1 hosted checkout with an in-flight v1 pending payment (covers C1 recovery on v2 hosted page).
    const mappedV1Link = await pageApi(approvedPage, "POST", "/api/commerce/v1/apps/demo/checkouts", {
        productCode: "pack", requestId: randomUUID(),
    });
    assert.ok([200, 201].includes(mappedV1Link.status), `mapped v1 checkout create got ${mappedV1Link.status}`);
    const mappedV1SessionId = mappedV1Link.body.data.sessionId;
    const mappedV1Quote = await pageApi(page, "POST", `/api/commerce/v1/checkout/${mappedV1SessionId}/quote`, {
        bindingId: demoBindTwo.bindingId,
    });
    assert.ok([200, 201].includes(mappedV1Quote.status));
    const mappedV1Confirm = await pageApi(page, "POST", `/api/commerce/v1/checkout/${mappedV1SessionId}/confirm`, {
        quoteId: mappedV1Quote.body.data.quote.quoteId,
    });
    assert.ok([200, 201].includes(mappedV1Confirm.status));
    const mappedV1Open = await pageApi(page, "POST", `/api/commerce/v1/checkout/${mappedV1SessionId}/open`, {});
    assert.ok([200, 201].includes(mappedV1Open.status));
    const mappedV1OrderNo = mappedV1Open.body.data.order.orderNo;
    const mappedV1PaymentId = mappedV1Open.body.data.order.payment.paymentId;

    await saveDemoSettings({ legacyOneTimeEnabled: false });

    const blockedLegacyCheckout = await pageApi(page, "POST", "/api/commerce/v1/apps/demo/checkouts", {
        productCode: "pack", requestId: randomUUID(),
    });
    const blockedLegacyQuote = await pageApi(page, "POST", "/api/commerce/v1/apps/demo/products/pack/quotes", {
        bindingId: demoBindOne.bindingId,
    });
    assert.ok(blockedLegacyCheckout.status >= 400, "demo legacy v1 checkout must be blocked after switch");
    assert.ok(blockedLegacyQuote.status >= 400, "demo legacy v1 quote must be blocked after switch");

    const headlessLegacyQuote = await pageApi(page, "POST", "/api/commerce/v1/apps/headless/products/api-pack/quotes", {
        bindingId: headlessBinding.bindingId,
    });
    assert.ok([200, 201].includes(headlessLegacyQuote.status), "per-app switch must not affect other apps (headless)");

    await page.goto(preSwitchLink.body.data.url);
    await page.getByRole("button", { name: /Confirm purchase|确认购买/i }).waitFor({ timeout: 10_000 });
    await page.getByRole("button", { name: /Confirm purchase|确认购买/i }).click();
    await page.getByRole("button", { name: /Simulate payment|确认模拟支付/i }).waitFor({ timeout: 10_000 });
    const recoveredLinkOrderNo = (await page.locator(".checkout-reference bdi").textContent()).trim();
    await page.getByRole("button", { name: /Simulate payment|确认模拟支付/i }).click();
    await page.waitForURL(url => url.pathname.includes(`/shop/orders/${recoveredLinkOrderNo}`), { timeout: 10_000 });
    const recoveredLinkEvidence = await assertSinglePaidOrder(demoServiceSdk, recoveredLinkOrderNo, 300);

    const inFlightCheckout = await pageApi(page, "POST", "/api/commerce/v2/apps/demo/checkouts", {
        kind: "order", orderNo: preSwitchOrder.body.data.orderNo,
    });
    assert.equal(inFlightCheckout.status, 200);
    assert.equal(inFlightCheckout.body.data.order.payment.paymentId, preSwitchPaymentId, "in-flight payment must remain bound to original paymentId");
    const mappedSessionBefore = await pageApi(approvedPage, "GET", "/api/auth/session");
    assert.equal(mappedSessionBefore.status, 200);
    assert(mappedSessionBefore.body?.data?.user?.userId, "the mapped checkout source has an approved active session");
    const declaration = await callCore("system/application-declarations", {
        origin: orderBaseUrl, expectedAppKey: "order-service",
    });
    const approval = {
        expectedRevision: declaration.serviceRevision, expectedServiceId: declaration.serviceId,
        expectedSourceRevision: declaration.sourceRevision, expectedDeploymentAttempt: declaration.deploymentAttempt,
        expectedFingerprint: declaration.candidate.integrationFingerprint,
    };
    await assert.rejects(callCore("system/application-declarations/order-service/approve", {
        ...approval, grants: ["shell-config:read", "commerce:provider-control"],
    }), /409.*PORTAL_MIGRATION_REQUIRES_EXPLICIT_APPROVAL/);
    const approved = await callCore("system/application-declarations/order-service/approve", {
        ...approval, grants: ["auth:introspect", "shell-config:read", "commerce:provider-control"],
    });
    assert.equal(approved.serviceId, orderSvcReg.id);
    assert.equal(approved.serviceRevision, declaration.serviceRevision, "equivalent approval keeps existing site trust active");
    assert.equal(approved.state, "active");
    assert.deepEqual(approved.activePageEntries, []);
    const mappedSessionAfter = await pageApi(approvedPage, "GET", "/api/auth/session");
    assert.equal(mappedSessionAfter.status, 200);
    assert.equal(mappedSessionAfter.body?.data?.user?.userId, mappedSessionBefore.body.data.user.userId);
    const liveHosted = new URL(mappedV1Link.body.data.url);
    assert.equal(liveHosted.pathname.split("/")[1], "checkout");
    const openedCheckout = await page.evaluate(async url => {
        const response = await fetch(url);
        return { status: response.status, html: await response.text() };
    }, liveHosted.href);
    assert.equal(openedCheckout.status, 200, "the in-flight hosted URL must survive V2 declaration approval");
    assert(openedCheckout.html.includes('content="/checkout"'), "use the approved public mount, independent of its signing scope");
    const inFlightPay = await pageApi(page, "POST",
        `/api/commerce/v2/apps/demo/checkouts/${inFlightCheckout.body.data.checkoutId}/pay`, {
            expectedRevision: inFlightCheckout.body.data.revision,
            preference: "auto",
        });
    assert.equal(inFlightPay.status, 200);
    assert.equal(inFlightPay.body.data.snapshot.order.payment.paymentId, preSwitchPaymentId, "continuing reserved payment must reuse original paymentId");
    const inFlightDone = await pageApi(page, "POST",
        `/api/commerce/v2/apps/demo/checkouts/${inFlightCheckout.body.data.checkoutId}/complete`, {
            expectedRevision: inFlightPay.body.data.snapshot.revision,
            paymentId: preSwitchPaymentId,
        });
    assert.equal(inFlightDone.status, 200);
    assert.equal(inFlightDone.body.data.phase, "paid");
    const inFlightEvidence = await assertSinglePaidOrder(demoServiceSdk, preSwitchOrder.body.data.orderNo, 300);

    // Recover the mapped-site legacy v1 in-flight hosted payment on the v2 hosted page (C1).
    await page.goto(mappedV1Link.body.data.url);
    await page.getByRole("button", { name: /Continue payment|继续支付/i }).waitFor({ timeout: 10_000 });
    await page.getByRole("button", { name: /Continue payment|继续支付/i }).click();
    await page.getByRole("button", { name: /Simulate payment|确认模拟支付/i }).waitFor({ timeout: 10_000 });
    await page.getByRole("button", { name: /Simulate payment|确认模拟支付/i }).click();
    await Promise.race([
        page.waitForURL(url => url.pathname.includes(`/shop/orders/${mappedV1OrderNo}`), { timeout: 10_000 }),
        page.getByText(/Payment confirmed|支付已确认/i).waitFor({ timeout: 10_000 }),
    ]);
    const mappedV1Evidence = await assertSinglePaidOrder(demoServiceSdk, mappedV1OrderNo, 500);
    assert.equal(mappedV1Evidence.paymentId, mappedV1PaymentId, "mapped v1 hosted recovery must settle original paymentId");
    await page.goto(`${primary}/biz/page`);

    await orderAdmin("apps/demo/provider-connections/mock-two/execution-origins", "PUT", {
        executionOrigins: [{ origin: primary, recoveryPath: "/shop/orders/{orderNo}" }],
    });
    const degCreate = await pageApi(approvedPage, "POST", "/api/commerce/v2/apps/demo/checkouts", {
        kind: "product", productCode: "pack", requestId: randomUUID(),
    });
    const degQuote = await pageApi(approvedPage, "POST", `/api/commerce/v2/apps/demo/checkouts/${degCreate.body.data.checkoutId}/quote`, {
        expectedRevision: degCreate.body.data.revision, bindingId: demoBindTwo.bindingId,
    });
    const degConfirm = await pageApi(approvedPage, "POST", `/api/commerce/v2/apps/demo/checkouts/${degCreate.body.data.checkoutId}/confirm`, {
        expectedRevision: degQuote.body.data.revision, quoteId: degQuote.body.data.quote.quoteId,
    });
    const degPay = await pageApi(approvedPage, "POST", `/api/commerce/v2/apps/demo/checkouts/${degCreate.body.data.checkoutId}/pay`, {
        expectedRevision: degConfirm.body.data.revision, preference: "auto",
    });
    assert.equal(degPay.status, 200);
    assert.equal(degPay.body.data.action.type, "handoff", "removing second executionOrigin must gracefully degrade to hosted handoff");
    assert.equal(degPay.body.data.action.origin, primary);

    await saveDemoSettings({ legacyOneTimeEnabled: true });
    const afterRollbackQuote = await pageApi(page, "POST", "/api/commerce/v1/apps/demo/products/pack/quotes", {
        bindingId: demoBindOne.bindingId,
    });
    assert.ok([200, 201].includes(afterRollbackQuote.status), "rollback restores legacy v1 one-time");

    const abandonedCreate = await pageApi(page, "POST", "/api/commerce/v2/apps/demo/checkouts", {
        kind: "product", productCode: "pack", requestId: randomUUID(),
    });
    const abandonedQuote = await pageApi(page, "POST", `/api/commerce/v2/apps/demo/checkouts/${abandonedCreate.body.data.checkoutId}/quote`, {
        expectedRevision: abandonedCreate.body.data.revision, bindingId: demoBindOne.bindingId,
    });
    assert.equal(abandonedQuote.status, 200);
    const abandonedHandoff = await pageApi(page, "POST", `/api/commerce/v2/apps/demo/checkouts/${abandonedCreate.body.data.checkoutId}/handoff`, {
        expectedRevision: abandonedQuote.body.data.revision,
    });
    assert.equal(abandonedHandoff.status, 200);

    const Database = require("better-sqlite3");
    const sqlite = new Database(orderDbPath);
    try {
        const pastIso = new Date(0).toISOString();
        sqlite.prepare("UPDATE op_biz_checkout SET expiresAt = ? WHERE sessionId IN (?, ?)").run(
            pastIso, abandonedCreate.body.data.checkoutId, sCreate.body.data.checkoutId,
        );
        let abandonedRow = null;
        const pruneDeadline = Date.now() + 8_000;
        while (Date.now() < pruneDeadline) {
            abandonedRow = sqlite.prepare("SELECT quoteId, handoff, source, requestKey, fingerprint FROM op_biz_checkout WHERE sessionId = ?")
                .get(abandonedCreate.body.data.checkoutId);
            const parsedSource = abandonedRow?.source ? JSON.parse(abandonedRow.source) : null;
            if (abandonedRow && abandonedRow.quoteId === null && abandonedRow.handoff === null && parsedSource?.checkoutPath === null) {
                break;
            }
            await delay(150);
        }
        assert.equal(abandonedRow.quoteId, null, "order-service runtime pruner must clear expired unconfirmed quoteId");
        assert.equal(abandonedRow.handoff, null, "order-service runtime pruner must clear expired unconfirmed handoff");
        assert.equal(JSON.parse(abandonedRow.source).checkoutPath, null, "order-service runtime pruner must clear expired unconfirmed source.checkoutPath");
        assert.ok(abandonedRow.requestKey && abandonedRow.fingerprint, "dedupe keys preserved after expiry prune");
    } finally {
        sqlite.close();
    }

    const abandonedPayAfterExpiry = await pageApi(page, "POST", `/api/commerce/v2/apps/demo/checkouts/${abandonedCreate.body.data.checkoutId}/confirm`, {
        expectedRevision: abandonedQuote.body.data.revision, quoteId: abandonedQuote.body.data.quote.quoteId,
    });
    assert.ok(abandonedPayAfterExpiry.status >= 400, "expired unconfirmed checkout rejects confirm");
    const paidAfterPrune = await pageApi(page, "GET", `/api/commerce/v2/apps/demo/checkouts/${sCreate.body.data.checkoutId}`);
    assert.equal(paidAfterPrune.status, 200);
    assert.equal(paidAfterPrune.body.data.phase, "paid");
    assert.equal(paidAfterPrune.body.data.order.status, "paid");

    evidence.scenarios["5.2_switch_fallback_rollback_prune"] = {
        blockedLegacyStatuses: [blockedLegacyCheckout.status, blockedLegacyQuote.status],
        headlessUnaffectedStatus: headlessLegacyQuote.status,
        recoveredLegacyLinkOrder: recoveredLinkEvidence,
        inFlightLegacyOrder: inFlightEvidence,
        mappedV1HostedLegacyOrder: mappedV1Evidence,
        degradedActionType: degPay.body.data.action.type,
        rollbackLegacyStatus: afterRollbackQuote.status,
        paidOrderIntactAfterPrune: paidAfterPrune.body.data.order.orderNo,
    };
}
