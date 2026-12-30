const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const esbuild = require(require.resolve("esbuild", { paths: [path.resolve(__dirname, "../.."), path.resolve(__dirname, "../../../..")] }));
const { chromium } = require("playwright");
const { OFFICIAL_MF_CATALOG } = require("@mosaic-base/common/dist/utils/official-mf-catalog");

const REPO_ROOT = path.resolve(__dirname, "../../../..");
const STOREFRONT_SRC = path.resolve(__dirname, "../src");
const DIST_SHOP = path.resolve(__dirname, "../../dist/shop");
const CUSTOM_EXAMPLE = path.resolve(REPO_ROOT, "packages/commerce-web-sdk/examples/custom-checkout-page.ts");

const MIME = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
};

function readBody(req) {
    return new Promise((resolve, reject) => {
        let raw = "";
        req.on("data", chunk => { raw += chunk; });
        req.on("end", () => {
            if (!raw) return resolve({});
            try { resolve(JSON.parse(raw)); } catch (err) { reject(err); }
        });
        req.on("error", reject);
    });
}

function serveFile(res, filePath, transform) {
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404);
        res.end("Not Found");
        return;
    }
    const ext = path.extname(filePath);
    let content = fs.readFileSync(filePath);
    if (transform) content = Buffer.from(transform(content.toString("utf8")), "utf8");
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream", "Cache-Control": "no-store" });
    res.end(content);
}

test("4.4 & 4.5 static dependency check: storefront UI and custom example never call commerce APIs directly or import providers", () => {
    assert.equal(fs.existsSync(path.join(STOREFRONT_SRC, "checkout-api.js")), false, "legacy checkout-api.js must be removed");

    const srcFiles = fs.readdirSync(STOREFRONT_SRC).filter(name => /\.(jsx?|tsx?)$/.test(name));
    assert.ok(srcFiles.includes("CheckoutPanel.jsx"));
    assert.ok(srcFiles.includes("CheckoutDialog.jsx"));
    assert.ok(srcFiles.includes("main.jsx"));
    assert.ok(srcFiles.includes("checkout.jsx"));

    for (const file of srcFiles) {
        const content = fs.readFileSync(path.join(STOREFRONT_SRC, file), "utf8");
        assert.equal(/\/api\/commerce\//.test(content), false, `${file} must not directly call /api/commerce/`);
        assert.equal(/\/commerce\/v[12]\//.test(content), false, `${file} must not directly call /commerce/v1 or v2`);
        assert.equal(/commerce-provider-/.test(content), false, `${file} must not import any commerce-provider package`);
        assert.equal(/cdn\.paddle\.com/.test(content), false, `${file} must not load paddle.js directly`);
    }

    const exampleSource = fs.readFileSync(CUSTOM_EXAMPLE, "utf8");
    assert.equal(/commerce-provider-/.test(exampleSource), false, "custom example must not import provider packages");
    assert.equal(/storefront-app|CheckoutPanel|CheckoutDialog|from\s+["']react["']/.test(exampleSource), false,
        "custom example must not import default UI panels or React");
    assert.equal(/\/api\/commerce\//.test(exampleSource), false, "custom example must not call commerce APIs directly");
});

function createCheckoutHarnessServer() {
    const future = () => new Date(Date.now() + 300_000).toISOString();
    const state = {
        authenticated: true,
        createCalls: 0,
        quoteCalls: 0,
        confirmCalls: 0,
        payCalls: 0,
        completeCalls: 0,
        cancelCalls: 0,
        refreshCalls: 0,
        getCheckoutIds: [],
        registryRevision: 1,
        registryRequests: 0,
        lastRetryOf: null,
        checkouts: new Map(),
        byRequestKey: new Map(),
        orders: new Map(),
        reset() {
            this.authenticated = true;
            this.createCalls = 0;
            this.quoteCalls = 0;
            this.confirmCalls = 0;
            this.payCalls = 0;
            this.completeCalls = 0;
            this.cancelCalls = 0;
            this.refreshCalls = 0;
            this.getCheckoutIds = [];
            this.lastRetryOf = null;
            this.checkouts.clear();
            this.byRequestKey.clear();
            this.orders.clear();
        },
    };

    const channels = [
        {
            bindingId: "bind-mock",
            label: "Instant Mock",
            mode: "mock",
            price: { amountMinor: 1000, currency: "USD" },
            available: true,
            executionModes: ["same_page"],
        },
        {
            bindingId: "bind-sandbox",
            label: "Sandbox Card",
            mode: "sandbox",
            price: null,
            displayPrice: { amountMinor: 1200, currency: "USD" },
            checkoutPrice: { amountMinor: 1300, currency: "USD" },
            demoBilling: true,
            available: true,
            executionModes: ["same_page", "hosted"],
        },
    ];

    const product = {
        productCode: "pro-pass",
        name: "Pro Pass",
        description: "One-time Pro Pass",
        purchaseType: "one_time",
        billingInterval: null,
        channels: channels.map(({ available: _a, executionModes: _e, ...rest }) => rest),
    };

    function buildSnapshot(rec, origin) {
        const order = rec.orderNo ? state.orders.get(rec.orderNo) : null;
        const expired = Date.parse(rec.expiresAt) <= Date.now();
        const quoteExpired = Boolean(rec.quote && Date.parse(rec.quote.expiresAt) <= Date.now());
        const allowedOperations = [];
        if (!order) {
            allowedOperations.push("refresh");
            if (!expired) {
                allowedOperations.push("quote", "handoff");
                if (rec.quote && !quoteExpired) allowedOperations.push("confirm");
            }
        } else if (order.status === "paid") {
            allowedOperations.push("refresh");
        } else if (expired || quoteExpired) {
            allowedOperations.push("refresh");
        } else if (order.payment?.status === "failed") {
            allowedOperations.push("retry", "pay", "refresh");
        } else {
            allowedOperations.push("pay", "refresh");
            if (order.payment?.status === "pending" && order.payment.mode === "mock") {
                allowedOperations.push("complete", "cancel");
            }
        }
        return {
            checkoutId: rec.checkoutId,
            revision: rec.revision,
            expiresAt: rec.expiresAt,
            allowedOperations,
            appKey: "demo",
            kind: rec.kind,
            phase: rec.phase,
            expired,
            productCode: product.productCode,
            name: product.name,
            channels,
            quote: rec.quote,
            order: order ? {
                orderNo: order.orderNo,
                status: order.status,
                verification: order.verification,
                paidAt: order.paidAt,
                amountMinor: order.amountMinor,
                currency: order.currency,
                payment: order.payment ? { ...order.payment } : null,
            } : null,
            returnUrl: `${origin}/shop/orders/${order ? order.orderNo : ""}`,
            checkoutPath: "/checkout",
            unavailableReason: null,
        };
    }

    let origin = "";
    let customBundle = "";

    const mfDirs = {
        shell: path.join(REPO_ROOT, "packages/shell/dist/mf/browser"),
        auth: path.join(REPO_ROOT, "packages/auth-sdk/dist/mf/browser"),
        commerce: path.join(REPO_ROOT, "packages/commerce-web-sdk/dist/mf/browser"),
    };

    const registry = () => {
        const capabilities = {
            "platform.shell": { key: "platform.shell", target: "browser", entry: `${origin}/mf/shell/mf-manifest.json`, expose: "./runtime", enabled: true, contractMajor: 1, producer: "platform.shell", version: "1.0.0" },
            "platform.http": { key: "platform.http", target: "browser", entry: `${origin}/mf/shell/mf-manifest.json`, expose: "./http", enabled: true, contractMajor: 1, producer: "platform.shell", version: "1.0.0" },
            "platform.locale": { key: "platform.locale", target: "browser", entry: `${origin}/mf/shell/mf-manifest.json`, expose: "./locale", enabled: true, contractMajor: 1, producer: "platform.shell", version: "1.0.0" },
            "platform.navigation": { key: "platform.navigation", target: "browser", entry: `${origin}/mf/shell/mf-manifest.json`, expose: "./navigation", enabled: true, contractMajor: state.registryRevision >= 2 ? 2 : 1, producer: "platform.shell", version: "1.0.0" },
            "platform.storage": { key: "platform.storage", target: "browser", entry: `${origin}/mf/shell/mf-manifest.json`, expose: "./storage", enabled: true, contractMajor: 1, producer: "platform.shell", version: "1.0.0" },
            "auth.client": { key: "auth.client", target: "browser", entry: `${origin}/mf/auth/mf-manifest.json`, expose: "./sdk", enabled: true, contractMajor: 1, producer: "platform.auth", version: "1.0.0" },
            "commerce.buyer": { key: "commerce.buyer", target: "browser", entry: `${origin}/mf/commerce/mf-manifest.json`, expose: "./buyer", enabled: true, contractMajor: 1, producer: "platform.commerce", version: "1.0.0" },
        };
        if (state.registryRevision < 3) return { revision: state.registryRevision, target: "browser", capabilities };
        const selected = {};
        for (const role of ["shell", "auth", "commerce"]) {
            for (const { legacyId, mosaicId } of OFFICIAL_MF_CATALOG[role].abilities) {
                const legacy = capabilities[legacyId];
                selected[mosaicId] = {
                    ...legacy, key: mosaicId, producer: "mosaic." + role,
                    entry: legacy.entry.replace("/mf/", "/mf/mosaic/"),
                };
            }
        }
        // A mixed projection deliberately simulates a mismatched document and release.
        if (state.registryRevision === 4) selected["platform.http"] = capabilities["platform.http"];
        return { revision: state.registryRevision, generation: "mosaic", target: "browser", capabilities: selected };
    };
    const pinRegistry = html => html.replace('{"browserRegistry":null}', () =>
        JSON.stringify(state.registryRevision ? registry() : null));

    const server = http.createServer(async (req, res) => {
        const url = new URL(req.url, origin || "http://127.0.0.1");
        const pathname = url.pathname;

        // MF static assets
        const mfMatch = /^\/mf\/(mosaic\/)?(shell|auth|commerce)\/(.+)$/.exec(pathname);
        if (mfMatch) {
            const base = mfDirs[mfMatch[2]];
            const directory = mfMatch[1] ? path.join(path.dirname(base), "mosaic", "browser") : base;
            return serveFile(res, path.join(directory, mfMatch[3]));
        }
        if (pathname === "/api/public/mf/registry") {
            state.registryRequests += 1;
            res.writeHead(200, { "Content-Type": "application/json" });
            return res.end(JSON.stringify({ code: 200, data: registry() }));
        }

        if (pathname === "/api/public/site-links") {
            if (url.searchParams.get("version") === "2") {
                const mount = JSON.parse(url.searchParams.get("mount"));
                const targets = JSON.parse(url.searchParams.get("targets"));
                const data = targets.map(target => target.kind === "current" && mount?.prefix === "/shop"
                    ? origin + (target.path === "/" ? "/shop" : "/shop" + target.path) : null);
                res.writeHead(200, { "Content-Type": "application/json" });
                return res.end(JSON.stringify({ code: 200, data }));
            }
            const paths = JSON.parse(url.searchParams.get("paths"));
            const primary = url.searchParams.get("primaryRoot");
            res.writeHead(200, { "Content-Type": "application/json" });
            return res.end(JSON.stringify({ code: 200, data: paths.map(p =>
                primary === "/shop" && p.startsWith("/shop") ? p : null) }));
        }
        // Public site chrome & auth session
        if (pathname === "/api/public/site" || pathname === "/api/public/site/menu" || pathname === "/api/public/site-navigation") {
            res.writeHead(200, { "Content-Type": "application/json" });
            return res.end(JSON.stringify({ code: 200, data: pathname.includes("menu") || pathname.includes("navigation") ? [] : {} }));
        }
        if (pathname === "/api/auth/session") {
            res.writeHead(200, { "Content-Type": "application/json" });
            return res.end(JSON.stringify({
                code: 200,
                data: state.authenticated
                    ? { authenticated: true, realmKey: "users", user: { userId: "buyer-1", displayName: "Alice", email: "alice@example.com" } }
                    : { authenticated: false, realmKey: "users", user: null },
            }));
        }

        // Shop config and HTML/assets
        if (pathname === "/shop/config.json") {
            res.writeHead(200, { "Content-Type": "application/json" });
            return res.end(JSON.stringify({
                shops: [{ appKey: "demo" }],
                appKey: "demo",
                realmKey: "users",
                applicationKey: "demo-app",
                shopPath: "/shop", navigation: { primaryRoot: "/shop" },
                returnPaths: ["/"],
                publicOnly: false,
                siteLogin: false,
                primaryShopUrl: `${origin}/shop`,
            }));
        }
        if (pathname.startsWith("/shop/assets/") || pathname.startsWith("/checkout/assets/")) {
            const rel = pathname.replace(/^\/(shop|checkout)\/assets\//, "");
            return serveFile(res, path.join(DIST_SHOP, "assets", rel));
        }
        if (pathname === "/shop" || pathname.startsWith("/shop/orders")) {
            return serveFile(res, path.join(DIST_SHOP, "index.html"), html => pinRegistry(html)
                .replace('{"shopNavigation":null}', JSON.stringify({
                    kind: "mount", origin, prefix: "/shop", zoneKey: "shop", contract: "a".repeat(64),
                }))
                .replace('{"shopLocale":null}', JSON.stringify({ locale: "en-US", fallbackLocale: "en-US", supportedLocales: ["en-US", "zh-CN"], source: "fallback" }))
                .replaceAll("/__MOSAIC_SHOP_MOUNT__/", "/shop/")
                .replace('content="/__MOSAIC_SHOP_MOUNT__"', 'content="/shop"'));
        }
        const checkoutPageMatch = /^\/checkout\/([a-f0-9-]{36})$/i.exec(pathname);
        if (checkoutPageMatch) {
            return serveFile(res, path.join(DIST_SHOP, "checkout.html"), html => pinRegistry(html)
                .replace('{"shopLocale":null}', JSON.stringify({ locale: "en-US", fallbackLocale: "en-US", supportedLocales: ["en-US", "zh-CN"], source: "fallback" }))
                .replace('{"checkoutLogin":null}', JSON.stringify({ checkoutLogin: { realmKey: "users", applicationKey: "demo-app", appKey: "demo" } }))
                .replaceAll("/__MOSAIC_CHECKOUT_MOUNT__/", "/checkout/")
                .replace('content="/__MOSAIC_CHECKOUT_MOUNT__"', 'content="/checkout"'));
        }

        // Custom pure-SDK page (Task 4.5)
        if (pathname === "/custom.mjs") {
            res.writeHead(200, { "Content-Type": "application/javascript" });
            return res.end(customBundle);
        }
        if (pathname === "/custom") {
            res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
            return res.end(`<!doctype html><html><body>
                <div id="custom-root"></div>
                <script type="module">
                    import { CommerceBuyerSdk, mountCustomCheckoutPage } from "/custom.mjs";
                    const httpClient = {
                        async get(p) {
                            const r = await fetch("/api" + p, { credentials: "same-origin" });
                            const d = await r.json();
                            if (!r.ok) throw { status: r.status, data: d };
                            return d;
                        },
                        async post(p, b) {
                            const r = await fetch("/api" + p, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
                            const d = await r.json();
                            if (!r.ok) throw { status: r.status, data: d };
                            return d;
                        },
                    };
                    const sdk = new CommerceBuyerSdk(httpClient, "demo");
                    window.__customPage = await mountCustomCheckoutPage({
                        root: document.getElementById("custom-root"),
                        sdk,
                        productCode: "pro-pass",
                        appKey: "demo",
                        realmKey: "users",
                        userId: "buyer-1",
                        locale: "en-US",
                    });
                </script>
            </body></html>`);
        }

        // Commerce v1 catalog/orders
        if (pathname === "/api/commerce/v1/apps/demo/products") {
            res.writeHead(200, { "Content-Type": "application/json" });
            return res.end(JSON.stringify({ code: 200, data: { items: [product] } }));
        }
        if (pathname === "/api/commerce/v1/apps/demo/product-categories") {
            res.writeHead(200, { "Content-Type": "application/json" });
            return res.end(JSON.stringify({ code: 200, data: { items: [] } }));
        }
        const orderGetMatch = /^\/api\/commerce\/v1\/apps\/demo\/orders\/([^/]+)$/.exec(pathname);
        if (orderGetMatch && req.method === "GET") {
            const ord = state.orders.get(orderGetMatch[1]);
            if (!ord) { res.writeHead(404); return res.end(JSON.stringify({ code: 404 })); }
            res.writeHead(200, { "Content-Type": "application/json" });
            return res.end(JSON.stringify({ code: 200, data: ord }));
        }

        // Commerce v2 Checkout API
        if (pathname.startsWith("/api/commerce/v2/apps/demo/checkouts")) {
            if (!state.authenticated) {
                res.writeHead(401, { "Content-Type": "application/json" });
                return res.end(JSON.stringify({ code: 401, msg: "Unauthorized" }));
            }
            const body = req.method === "POST" ? await readBody(req) : {};
            if (pathname === "/api/commerce/v2/apps/demo/checkouts" && req.method === "POST") {
                const reqKey = body.kind === "product" ? `product:${body.productCode}:${body.requestId}` : `order:${body.orderNo}`;
                let rec = state.byRequestKey.get(reqKey);
                if (!rec) {
                    state.createCalls += 1;
                    const checkoutId = randomUUID();
                    rec = {
                        checkoutId,
                        kind: body.kind,
                        revision: 1,
                        expiresAt: future(),
                        phase: body.kind === "order" ? "payable" : "selecting",
                        quote: null,
                        orderNo: body.kind === "order" ? body.orderNo : null,
                    };
                    state.checkouts.set(checkoutId, rec);
                    state.byRequestKey.set(reqKey, rec);
                }
                res.writeHead(200, { "Content-Type": "application/json" });
                return res.end(JSON.stringify({ code: 200, data: buildSnapshot(rec, origin) }));
            }

            const idMatch = /^\/api\/commerce\/v2\/apps\/demo\/checkouts\/([a-f0-9-]{36})(?:\/([a-z]+))?$/i.exec(pathname);
            if (idMatch) {
                const rec = state.checkouts.get(idMatch[1]);
                if (!rec) {
                    res.writeHead(404, { "Content-Type": "application/json" });
                    return res.end(JSON.stringify({ code: 404 }));
                }
                const action = idMatch[2];
                if (!action && req.method === "GET") {
                    state.getCheckoutIds.push(rec.checkoutId);
                    res.writeHead(200, { "Content-Type": "application/json" });
                    return res.end(JSON.stringify({ code: 200, data: buildSnapshot(rec, origin) }));
                }
                if (action === "quote" && req.method === "POST") {
                    state.quoteCalls += 1;
                    const isSandbox = body.bindingId === "bind-sandbox";
                    rec.quote = {
                        quoteId: `q-${state.quoteCalls}`,
                        bindingId: body.bindingId,
                        mode: isSandbox ? "sandbox" : "mock",
                        subtotalMinor: isSandbox ? 1200 : 1000,
                        taxMinor: isSandbox ? 100 : 88,
                        amountMinor: isSandbox ? 1300 : 1088,
                        currency: "USD",
                        expiresAt: future(),
                    };
                    rec.phase = "quoted";
                    rec.revision += 1;
                    res.writeHead(200, { "Content-Type": "application/json" });
                    return res.end(JSON.stringify({ code: 200, data: buildSnapshot(rec, origin) }));
                }
                if (action === "confirm" && req.method === "POST") {
                    state.confirmCalls += 1;
                    if (!rec.orderNo) {
                        const orderNo = randomUUID();
                        state.orders.set(orderNo, {
                            appKey: "demo",
                            orderNo,
                            buyer: { realmKey: "users", userId: "buyer-1" },
                            product: { ...product, version: 1, appKey: "demo", amountMinor: rec.quote.amountMinor, currency: "USD" },
                            status: "pending",
                            verification: "pending",
                            paidAt: null,
                            kind: "one_time",
                            subscriptionId: null,
                            period: null,
                            amountMinor: rec.quote.amountMinor,
                            currency: rec.quote.currency,
                            payment: null,
                            payments: [],
                            fulfillment: null,
                            createdAt: new Date().toISOString(),
                        });
                        rec.orderNo = orderNo;
                        rec.phase = "payable";
                        rec.revision += 1;
                    }
                    res.writeHead(200, { "Content-Type": "application/json" });
                    return res.end(JSON.stringify({ code: 200, data: buildSnapshot(rec, origin) }));
                }
                if (action === "pay" && req.method === "POST") {
                    state.payCalls += 1;
                    if (body.retryOf) state.lastRetryOf = body.retryOf;
                    const ord = state.orders.get(rec.orderNo);
                    if (!ord.payment || ord.payment.status === "failed") {
                        ord.payment = {
                            paymentId: `pay-${state.payCalls}`,
                            providerCode: "mock",
                            mode: "mock",
                            status: "pending",
                            amountMinor: ord.amountMinor,
                            currency: ord.currency,
                            executionMode: "same_page",
                            externalRef: null,
                            externalAttemptId: null,
                        };
                    }
                    rec.phase = "awaitingBuyer";
                    rec.revision += 1;
                    const snap = buildSnapshot(rec, origin);
                    res.writeHead(200, { "Content-Type": "application/json" });
                    return res.end(JSON.stringify({
                        code: 200,
                        data: {
                            snapshot: snap,
                            action: {
                                type: "mock",
                                execution: "manual",
                                checkoutId: rec.checkoutId,
                                orderNo: ord.orderNo,
                                paymentId: ord.payment.paymentId,
                                origin,
                                expiresAt: future(),
                            },
                        },
                    }));
                }
                if (action === "complete" && req.method === "POST") {
                    state.completeCalls += 1;
                    const ord = state.orders.get(rec.orderNo);
                    ord.payment.status = "succeeded";
                    ord.status = "paid";
                    ord.verification = "confirmed";
                    ord.paidAt = new Date().toISOString();
                    rec.phase = "paid";
                    rec.revision += 1;
                    res.writeHead(200, { "Content-Type": "application/json" });
                    return res.end(JSON.stringify({ code: 200, data: buildSnapshot(rec, origin) }));
                }
                if (action === "cancel" && req.method === "POST") {
                    state.cancelCalls += 1;
                    const ord = state.orders.get(rec.orderNo);
                    ord.payment.status = "failed";
                    rec.phase = "failed";
                    rec.revision += 1;
                    res.writeHead(200, { "Content-Type": "application/json" });
                    return res.end(JSON.stringify({ code: 200, data: buildSnapshot(rec, origin) }));
                }
                if (action === "refresh" && req.method === "POST") {
                    state.refreshCalls += 1;
                    res.writeHead(200, { "Content-Type": "application/json" });
                    return res.end(JSON.stringify({ code: 200, data: buildSnapshot(rec, origin) }));
                }
            }
        }

        res.writeHead(404);
        res.end("Not Found");
    });

    return {
        state,
        seedCheckout() {
            const checkoutId = randomUUID();
            const rec = { checkoutId, kind: "product", revision: 1, expiresAt: future(), phase: "selecting", quote: null, orderNo: null };
            state.checkouts.set(checkoutId, rec);
            return checkoutId;
        },
        async start() {
            const built = await esbuild.build({
                stdin: {
                    contents: `
                        export { CommerceBuyerSdk } from "@mosaic-base/commerce-web-sdk";
                        export { mountCustomCheckoutPage } from ${JSON.stringify(CUSTOM_EXAMPLE)};
                    `,
                    resolveDir: path.join(REPO_ROOT, "packages/commerce-web-sdk"),
                    loader: "ts",
                },
                bundle: true,
                platform: "browser",
                format: "esm",
                write: false,
            });
            customBundle = built.outputFiles[0].text;
            await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
            origin = `http://127.0.0.1:${server.address().port}`;
            return origin;
        },
        close() {
            server.close();
        },
    };
}

test("4.4 official Shop dialog & standalone checkout page: no order before confirm, tax breakdown, Esc/focus/no-cancel, 360px viewport, reload, and sign-in", async () => {
    const harness = createCheckoutHarnessServer();
    const origin = await harness.start();
    const browser = await chromium.launch({ channel: "msedge", headless: true });
    try {
        const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
        const page = await context.newPage();
        const pageErrors = [];
        page.on("pageerror", err => pageErrors.push(err.message));

        // 1. Open Shop, click Buy -> auto-quotes with tax breakdown, ZERO orders before Confirm.
        await page.goto(`${origin}/shop`);
        await page.locator('a[href="/shop/orders"]').waitFor({ timeout: 10_000 });
        const buyBtn = page.getByRole("button", { name: /Buy Pro Pass/i });
        await buyBtn.waitFor({ timeout: 10_000 });
        await buyBtn.click();

        const dialog = page.getByRole("dialog");
        await dialog.waitFor();
        await dialog.getByText("$10.00").waitFor();
        await dialog.getByText("$0.88").waitFor();
        await dialog.getByText("$10.88").waitFor();
        assert.equal(harness.state.confirmCalls, 0, "must not create order before buyer clicks Confirm");
        assert.equal(harness.state.orders.size, 0);

        // 2. Press Escape -> closes dialog, restores focus to Buy button, does NOT call cancel.
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "detached" });
        await page.waitForTimeout(80);
        const focusedAfterEsc1 = await page.evaluate(() => document.activeElement?.getAttribute("aria-label") || "");
        assert.match(focusedAfterEsc1, /Buy Pro Pass/i, "Escape must restore focus to Buy trigger");
        assert.equal(harness.state.cancelCalls, 0);

        // 3. Reopen -> recovers SAME checkoutId (no duplicate create), then Confirm creates order & opens manual mock.
        await buyBtn.click();
        await dialog.getByRole("button", { name: /Confirm purchase/i }).waitFor();
        assert.equal(harness.state.createCalls, 1, "reopening must recover the same checkoutId");
        await dialog.getByRole("button", { name: /Confirm purchase/i }).click();
        await dialog.getByRole("button", { name: /Simulate payment/i }).waitFor();
        assert.equal(harness.state.confirmCalls, 1);
        assert.equal(harness.state.orders.size, 1);
        const [checkoutId] = harness.state.checkouts.keys();

        // 4. Press Escape while manual mock payment is awaiting buyer -> closes without cancelling, focus restored.
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "detached" });
        await page.waitForTimeout(80);
        assert.equal(harness.state.cancelCalls, 0, "closing dialog must never cancel payment");
        const focusedAfterEsc2 = await page.evaluate(() => document.activeElement?.getAttribute("aria-label") || "");
        assert.match(focusedAfterEsc2, /Buy Pro Pass/i);

        // 5. 360px narrow mobile viewport check on Shop dialog + reload recovery.
        await page.setViewportSize({ width: 360, height: 640 });
        await page.reload();
        await page.getByRole("button", { name: /Continue purchase/i }).waitFor();
        await page.getByRole("button", { name: /Continue purchase/i }).click();
        await dialog.waitFor();
        await dialog.locator(".checkout-reference").waitFor();
        const shopNarrow = await page.evaluate(() => {
            const el = document.querySelector("[role='dialog']");
            const rect = el.getBoundingClientRect();
            return { scrollWidth: document.documentElement.scrollWidth, dialogRight: rect.right, dialogLeft: rect.left };
        });
        assert.ok(shopNarrow.scrollWidth <= 360, `Shop narrow scrollWidth=${shopNarrow.scrollWidth}`);
        assert.ok(shopNarrow.dialogLeft >= 0 && shopNarrow.dialogRight <= 360.5);
        assert.equal(harness.state.createCalls, 1, "reload + resume must not create duplicate checkout");

        // 6. Standalone hosted page at 360px for already-confirmed order: hides channel selector & confirm, supports explicit cancel -> retry -> complete.
        const payCallsBeforeHostedGet = harness.state.payCalls;
        await page.goto(`${origin}/checkout/${checkoutId}`);
        await page.getByRole("button", { name: /Continue payment/i }).waitFor();
        assert.equal(harness.state.payCalls, payCallsBeforeHostedGet, "standalone GET must render only and never auto-invoke POST /pay");
        assert.equal(await page.getByRole("button", { name: /Confirm purchase/i }).count(), 0, "confirmed order must not show confirm button");
        assert.equal(await page.getByLabel(/Payment option/i).count(), 0, "confirmed order must not show channel selector");
        const hostedNarrowWidth = await page.evaluate(() => document.documentElement.scrollWidth);
        assert.ok(hostedNarrowWidth <= 360, `Standalone checkout narrow scrollWidth=${hostedNarrowWidth}`);

        // Reload standalone page -> still recovers same checkout without auto-retrying or creating duplicates, and exposes explicit Cancel payment even before opening modal!
        await page.reload();
        await page.getByRole("button", { name: /Continue payment/i }).waitFor();
        await page.getByRole("button", { name: /Cancel payment/i }).waitFor();
        assert.equal(harness.state.payCalls, payCallsBeforeHostedGet, "reload must not auto-invoke POST /pay");
        await page.getByRole("button", { name: /Continue payment/i }).click();
        await page.getByRole("button", { name: /Cancel payment/i }).waitFor();
        await page.getByRole("button", { name: /Cancel payment/i }).click();
        await page.getByRole("button", { name: /Retry payment/i }).waitFor();
        assert.equal(harness.state.cancelCalls, 1);

        await page.getByRole("button", { name: /Retry payment/i }).click();
        await page.getByRole("button", { name: /Simulate payment/i }).waitFor();
        assert.ok(harness.state.lastRetryOf, "retry must pass explicit retryOf paymentId");
        await page.getByRole("button", { name: /Simulate payment/i }).click();
        await page.waitForURL(url => url.pathname.includes("/shop/orders/"), { timeout: 5000 });
        assert.equal(harness.state.completeCalls, 1);

        // 7. Unauthenticated standalone page -> shows Sign in prompt with resume=1 return path.
        harness.state.authenticated = false;
        await page.goto(`${origin}/checkout/${checkoutId}`);
        const signInLink = page.getByRole("link", { name: /^Sign in$/i });
        await signInLink.waitFor();
        const href = await signInLink.getAttribute("href");
        assert.ok(href && href.includes("resume%3D1"), `expected resume=1 in signIn href, got ${href}`);
        assert.deepEqual(pageErrors, []);
    } finally {
        await browser.close();
        harness.close();
    }
});

test("audit regression UI: switching to billing-required channel hides stale quote and renders BillingFields, and expired cached recovery starts fresh", async () => {
    const harness = createCheckoutHarnessServer();
    const origin = await harness.start();
    const browser = await chromium.launch({ channel: "msedge", headless: true });
    try {
        const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
        const page = await context.newPage();
        const pageErrors = [];
        page.on("pageerror", err => pageErrors.push(err.message));

        // Intercept v2 checkouts to inject a 3rd billing-required channel (no price, no demoBilling) and verify billing submission!
        const billingRequests = [];
        await page.route("**/api/commerce/v2/apps/demo/checkouts**", async route => {
            const req = route.request();
            const url = new URL(req.url());
            if (req.method() === "POST" && url.pathname.endsWith("/quote")) {
                const body = JSON.parse(req.postData() || "{}");
                if (body.bindingId === "bind-live-billing") {
                    billingRequests.push(body);
                    if (!body.billing?.email || !body.billing?.countryCode) {
                        return route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ code: 400, msg: "billing required" }) });
                    }
                }
            }
            const resp = await route.fetch();
            const json = await resp.json();
            if (json?.data?.channels) {
                json.data.channels = [
                    ...json.data.channels,
                    {
                        bindingId: "bind-live-billing",
                        label: "Live Card (Billing Required)",
                        mode: "live",
                        price: null,
                        displayPrice: { amountMinor: 1500, currency: "USD" },
                        available: true,
                        executionModes: ["same_page"],
                    },
                ];
            }
            await route.fulfill({ status: resp.status(), contentType: "application/json", body: JSON.stringify(json) });
        });

        await page.goto(`${origin}/shop`);
        await page.getByRole("button", { name: /Buy Pro Pass/i }).click();
        const dialog = page.getByRole("dialog");
        await dialog.getByText("$10.88").waitFor();
        await dialog.getByRole("button", { name: /Confirm purchase/i }).waitFor();

        // Switch to billing-required channel: stale quote & Confirm button MUST disappear, BillingFields MUST render!
        await dialog.getByLabel(/Payment option/i).selectOption("bind-live-billing");
        await dialog.getByLabel(/Email/i).waitFor();
        assert.equal(await dialog.getByRole("button", { name: /Confirm purchase/i }).count(), 0, "must hide Confirm purchase for unquoted billing channel");
        assert.equal(await dialog.getByText("$10.88").count(), 0, "must hide stale quote amount from previous channel");

        await dialog.getByLabel(/Email/i).fill("buyer@example.com");
        await dialog.getByLabel(/Country/i).fill("US");
        await dialog.getByRole("button", { name: /Review quote/i }).click();
        await dialog.getByRole("button", { name: /Confirm purchase/i }).waitFor();
        assert.equal(billingRequests.length, 1);
        assert.equal(billingRequests[0].billing.email, "buyer@example.com");
        assert.equal(billingRequests[0].billing.countryCode, "US");

        // Clicking "Update quote" on billing-required channel re-opens BillingFields instead of sending empty billing!
        await dialog.getByRole("button", { name: /Update quote/i }).click();
        await dialog.getByLabel(/Email/i).waitFor();
        assert.equal(billingRequests.length, 1, "Update quote on billing channel must reopen form instead of calling API without billing");
        assert.deepEqual(pageErrors, []);
    } finally {
        await browser.close();
        harness.close();
    }
});

test("4.5 shared 3-entry contract: custom pure-SDK page, Shop dialog, and standalone checkout page match identically", async () => {
    const harness = createCheckoutHarnessServer();
    const origin = await harness.start();
    const browser = await chromium.launch({ channel: "msedge", headless: true });

    async function runEntryContract(entryName, openEntry) {
        harness.state.reset();
        const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", err => errors.push(err.message));
        try {
            const scope = await openEntry(page);
            // All three expose the exact same available channels and authoritative subtotal/tax/total before confirm.
            const select = scope.getByLabel(/Payment option/i);
            await select.waitFor({ timeout: 10_000 });
            const optionTexts = await select.locator("option").allTextContents();
            assert.equal(optionTexts.length, 2, `${entryName}: expected 2 channels`);
            await scope.getByText("$10.00").waitFor();
            await scope.getByText("$0.88").waitFor();
            await scope.getByText("$10.88").waitFor();
            assert.equal(harness.state.confirmCalls, 0, `${entryName}: must not confirm before click`);

            // Switching channel re-quotes to Sandbox ($12.00 + $1.00 = $13.00), then switching back restores Mock ($10.88).
            await select.selectOption("bind-sandbox");
            await scope.getByText("$13.00").waitFor();
            await select.selectOption("bind-mock");
            await scope.getByText("$10.88").waitFor();

            // Confirm -> Pay -> Simulate payment -> settled paid on single order.
            await scope.getByRole("button", { name: /Confirm purchase/i }).click();
            await scope.getByRole("button", { name: /Simulate payment/i }).waitFor();
            assert.equal(harness.state.confirmCalls, 1, `${entryName}: single order creation`);
            assert.equal(harness.state.payCalls, 1, `${entryName}: single payment initiation`);
            const [order] = harness.state.orders.values();
            assert.equal(order.amountMinor, 1088, `${entryName}: authoritative server amount`);

            await scope.getByRole("button", { name: /Simulate payment/i }).click();
            await page.waitForFunction(() => true);
            // Wait until server marks order paid.
            for (let i = 0; i < 40 && order.status !== "paid"; i++) {
                await page.waitForTimeout(25);
            }
            assert.equal(order.status, "paid", `${entryName}: order must settle paid`);
            assert.equal(harness.state.completeCalls, 1, `${entryName}: single completion`);
            assert.equal(harness.state.orders.size, 1, `${entryName}: exactly one order`);
            assert.deepEqual(errors, [], `${entryName}: zero runtime page errors`);
        } finally {
            await context.close();
        }
    }

    try {
        await runEntryContract("custom-pure-sdk", async page => {
            await page.goto(`${origin}/custom`);
            return page.locator("#custom-root");
        });
        await runEntryContract("official-shop-dialog", async page => {
            await page.goto(`${origin}/shop`);
            await page.getByRole("button", { name: /Buy Pro Pass/i }).click();
            return page.getByRole("dialog");
        });
        await runEntryContract("official-standalone-page", async page => {
            const checkoutId = harness.seedCheckout();
            await page.goto(`${origin}/checkout/${checkoutId}`);
            return page.locator("main.checkout-main");
        });
    } finally {
        await browser.close();
        harness.close();
    }
});

test("H7 & H8 regression: expired unpaid order cache does not lock Shop/custom page, and standalone checkout clears view on auth sign-out", async () => {
    const harness = createCheckoutHarnessServer();
    const origin = await harness.start();
    const browser = await chromium.launch({ channel: "msedge", headless: true });
    try {
        const storageKey = "mosaic-commerce:checkout:" + JSON.stringify(["demo", "users", "buyer-1"]);

        // H7a: 15-minute session-expired unpaid (payable) order in real storage key -> Shop must resume it, detect expiry, and rotate to fresh checkout!
        const expiredId = harness.seedCheckout();
        const expiredRec = harness.state.checkouts.get(expiredId);
        expiredRec.phase = "payable";
        expiredRec.orderNo = "ord-expired-1";
        expiredRec.expiresAt = new Date(Date.now() - 60_000).toISOString();
        harness.state.orders.set("ord-expired-1", {
            orderNo: "ord-expired-1",
            status: "pending",
            verification: "pending",
            paidAt: null,
            amountMinor: 1088,
            currency: "USD",
            payment: null,
        });

        const ctx = await browser.newContext();
        const page = await ctx.newPage();
        await page.goto(`${origin}/shop`);
        await page.evaluate(({ key, id }) => {
            sessionStorage.setItem(key, JSON.stringify({ checkoutId: id, productCode: "pro-pass", requestId: "req-expired-1" }));
        }, { key: storageKey, id: expiredId });
        await page.reload();
        await page.getByRole("button", { name: /Buy Pro Pass/i }).click();
        const dialog = page.getByRole("dialog");
        await dialog.getByRole("button", { name: /Confirm purchase/i }).waitFor({ timeout: 10_000 });
        assert.ok(harness.state.getCheckoutIds.includes(expiredId), "Shop must actually resume cached expiredId before rotating");
        assert.ok(harness.state.createCalls >= 1, "Shop must create a fresh checkout when cached unpaid order expired");

        // H7b: 5-minute quote-expired unpaid (payable) order (session NOT expired!) -> custom pure-SDK page must resume it and rotate fresh!
        const quoteExpiredId = harness.seedCheckout();
        const quoteExpiredRec = harness.state.checkouts.get(quoteExpiredId);
        quoteExpiredRec.phase = "payable";
        quoteExpiredRec.orderNo = "ord-quote-expired-1";
        quoteExpiredRec.expiresAt = new Date(Date.now() + 600_000).toISOString();
        quoteExpiredRec.quote = {
            quoteId: "q-exp",
            bindingId: "bind-mock",
            mode: "mock",
            amountMinor: 1088,
            subtotalMinor: 1000,
            taxMinor: 88,
            currency: "USD",
            expiresAt: new Date(Date.now() - 10_000).toISOString(),
        };
        harness.state.orders.set("ord-quote-expired-1", {
            orderNo: "ord-quote-expired-1",
            status: "pending",
            verification: "pending",
            paidAt: null,
            amountMinor: 1088,
            currency: "USD",
            payment: null,
        });
        const createsBeforeCustom = harness.state.createCalls;
        await page.goto(`${origin}/custom`);
        await page.evaluate(({ key, id }) => {
            sessionStorage.setItem(key, JSON.stringify({ checkoutId: id, productCode: "pro-pass", requestId: "req-expired-2" }));
        }, { key: storageKey, id: quoteExpiredId });
        await page.reload();
        await page.locator("#custom-root").getByRole("button", { name: /Confirm purchase/i }).waitFor({ timeout: 10_000 });
        assert.ok(harness.state.getCheckoutIds.includes(quoteExpiredId), "custom page must actually resume quoteExpiredId before rotating");
        assert.ok(harness.state.createCalls > createsBeforeCustom, "custom page must rotate fresh checkout on 5m quote-expired unpaid order");

        // H7c: Expired awaitingBuyer order (in-flight payment) MUST NOT be discarded automatically!
        const inFlightExpiredId = harness.seedCheckout();
        const inFlightRec = harness.state.checkouts.get(inFlightExpiredId);
        inFlightRec.phase = "awaitingBuyer";
        inFlightRec.orderNo = "ord-inflight-exp";
        inFlightRec.expiresAt = new Date(Date.now() - 60_000).toISOString();
        harness.state.orders.set("ord-inflight-exp", {
            orderNo: "ord-inflight-exp",
            status: "pending",
            verification: "pending",
            paidAt: null,
            amountMinor: 1088,
            currency: "USD",
            payment: { paymentId: "pay-inflight-1", mode: "mock", status: "pending", amountMinor: 1088, currency: "USD" },
        });
        const createsBeforeInFlight = harness.state.createCalls;
        await page.goto(`${origin}/shop`);
        await page.evaluate(({ key, id }) => {
            sessionStorage.setItem(key, JSON.stringify({ checkoutId: id, productCode: "pro-pass", requestId: "req-inflight-1" }));
        }, { key: storageKey, id: inFlightExpiredId });
        await page.reload();
        await page.getByRole("button", { name: /Buy Pro Pass/i }).click();
        const inFlightDialog = page.getByRole("dialog");
        await inFlightDialog.getByText(/This quote or checkout has expired/i).waitFor({ timeout: 10_000 });
        assert.ok(harness.state.getCheckoutIds.includes(inFlightExpiredId), "Shop must resume in-flight expired checkout");
        assert.equal(harness.state.createCalls, createsBeforeInFlight, "Shop must NOT discard expired awaitingBuyer payment cache");
        assert.equal(await inFlightDialog.getByRole("button", { name: /Start new purchase/i }).count(), 0);

        // H8: Standalone /checkout/:id subscribes to auth.client and clears previous buyer view AND return footer link on sign-out.
        const liveId = harness.seedCheckout();
        await page.goto(`${origin}/checkout/${liveId}`);
        await page.locator("main.checkout-main").getByRole("button", { name: /Confirm purchase/i }).waitFor({ timeout: 10_000 });
        harness.state.authenticated = false;
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await page.locator("main.checkout-main").getByRole("link", { name: /Sign in/i }).waitFor({ timeout: 10_000 });
        assert.equal(await page.locator("main.checkout-main").getByRole("button", { name: /Confirm purchase/i }).count(), 0);
        assert.equal(await page.locator("main.checkout-main").getByRole("link", { name: /Back to/i }).count(), 0);
        await ctx.close();
    } finally {
        await browser.close();
        harness.close();
    }
});

test("Shell resolves only approved Shop links on a mapped path and keeps business query local", async () => {
    const harness = createCheckoutHarnessServer();
    const origin = await harness.start();
    const browser = await chromium.launch({ channel: "msedge", headless: true });
    try {
        const page = await browser.newPage();
        const seen = [];
        await page.route("**/api/public/site/menu?*", route => route.fulfill({ json: {
            code: 200, data: { items: [{ label: "Literal shop URL", href: "/shop" }] },
        } }));
        await page.route("**/api/public/site-navigation?*", route => route.fulfill({ json: {
            code: 200, data: { homeHref: "https://main.example.test/", items: [] },
        } }));
        await page.route("**/shop/config.json*", async route => {
            const response = await route.fetch();
            const config = await response.json();
            await route.fulfill({ json: { ...config, navigation: {
                origin, prefix: "/shop", original: "/_shop",
            } } });
        });
        await page.route("**/api/public/site-links?*", async route => {
            const params = new URL(route.request().url()).searchParams;
            const paths = JSON.parse(params.get("paths"));
            seen.push({ original: params.get("original"), prefix: params.get("prefix"), paths });
            await route.fulfill({ json: { code: 200, data: paths.map(p =>
                p === "/_shop/orders" ? origin + "/shop/orders" : null) } });
        });
        await page.goto(origin + "/shop?app=demo");
        await page.locator('a[href="/shop/orders?app=demo"]').waitFor({ timeout: 10_000 });
        assert.equal(await page.getByRole("link", { name: "Literal shop URL" }).getAttribute("href"), "/shop");
        assert.equal(await page.locator("[data-site-brand]").getAttribute("href"), "https://main.example.test/");
        assert.ok(seen.some(batch => batch.original === "/_shop" && batch.prefix === "/shop" &&
            batch.paths.includes("/_shop/orders")));
        assert.ok(seen.every(batch => batch.paths.every(path => !path.includes("?"))));
        assert.equal(await page.locator('a[href*="/subscriptions"]').count(), 0);

        await page.unroute("**/api/public/site-navigation?*");
        await page.route("**/api/public/site-navigation?*", route => route.fulfill({ status: 503 }));
        await page.reload();
        const brand = page.locator("header .site-brand");
        await brand.waitFor();
        assert.equal(await brand.getAttribute("href"), null);
        assert.equal(await page.locator('footer a[href="/"]').count(), 0);
    } finally {
        await browser.close();
        harness.close();
    }
});

test("Shop and Checkout pin their HTML projection across activation and rollback", async () => {
    const harness = createCheckoutHarnessServer();
    const origin = await harness.start();
    const browser = await chromium.launch({ channel: "msedge", headless: true });
    try {
        const checkoutId = harness.seedCheckout();
        const checkoutPath = "/checkout/" + checkoutId;
        for (const [before, after, path] of [
            [1, 2, "/shop"], [2, 1, "/shop"],
            [2, 3, "/shop"], [2, 3, checkoutPath], [3, 2, "/shop"], [3, 2, checkoutPath],
        ]) {
            harness.state.registryRevision = before;
            const page = await browser.newPage();
            try {
                await page.route("**/api/public/mf/registry*", route => route.abort());
                await page.route("**/assets/*.js", route => {
                    harness.state.registryRevision = after;
                    return route.continue();
                });
                await page.goto(origin + path);
                const revision = await page.locator("#mosaic-browser-registry").textContent();
                assert.equal(JSON.parse(revision).revision, before);
                assert.equal(harness.state.registryRevision, after);
                if (path === "/shop") {
                    await page.locator('a[href="/shop/orders"]').waitFor({ timeout: 10_000 });
                } else {
                    await page.getByLabel(/Payment option/i).waitFor({ timeout: 10_000 });
                }
            } finally {
                await page.close();
            }
        }
        const page = await browser.newPage();
        for (const revision of [0, 4]) {
            harness.state.registryRevision = revision;
            await page.goto(origin + checkoutPath);
            await page.getByRole("button", { name: "Refresh page" }).waitFor({ timeout: 10_000 });
            assert.equal(harness.state.registryRequests, 0);
            assert.equal(harness.state.createCalls, 0);
            assert.equal(harness.state.confirmCalls, 0);
            assert.equal(harness.state.payCalls, 0);
            harness.state.registryRevision = 3;
            await page.getByRole("button", { name: "Refresh page" }).click();
            await page.getByLabel(/Payment option/i).waitFor({ timeout: 10_000 });
        }
        assert.equal(harness.state.createCalls, 0);
        assert.equal(harness.state.confirmCalls, 0);
        assert.equal(harness.state.payCalls, 0);
    } finally {
        await browser.close();
        harness.close();
    }
});
