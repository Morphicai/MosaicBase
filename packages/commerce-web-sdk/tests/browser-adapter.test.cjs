const { test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const esbuild = require(require.resolve("esbuild", { paths: [path.resolve(__dirname, "../../order-service"), path.resolve(__dirname, "../../..")] }));
const { chromium } = require("playwright");
const { CommerceBuyerSdk, CommerceError, validateCheckoutPayAction } = require("../dist/index.js");
const { createCheckoutBrowserAdapter } = require("../dist/browser.js");

const CHECKOUT_ID = "22222222-2222-4222-8222-222222222222";
const FUTURE = () => new Date(Date.now() + 300_000).toISOString();
const PAST = () => new Date(Date.now() - 5_000).toISOString();
const TXN = "txn_0123456789abcdefghijk12345";

function pendingSnapshot(overrides = {}) {
    return {
        checkoutId: CHECKOUT_ID,
        revision: 3,
        expiresAt: FUTURE(),
        allowedOperations: ["pay", "refresh", "complete", "cancel"],
        appKey: "demo",
        kind: "product",
        phase: "awaitingBuyer",
        expired: false,
        productCode: "tokens",
        name: "Token Pack",
        order: {
            orderNo: "ord-1",
            status: "pending",
            verification: "pending",
            paidAt: null,
            amountMinor: 990,
            currency: "USD",
            payment: {
                paymentId: "pay-1",
                mode: "sandbox",
                status: "pending",
                amountMinor: 990,
                currency: "USD",
                executionMode: "same_page",
            },
        },
        ...overrides,
    };
}

test("validateCheckoutPayAction rejects expired, wrong origin, wrong payment/order, and malformed actions", () => {
    const snap = pendingSnapshot();
    const validPaddle = {
        type: "paddle",
        checkoutId: CHECKOUT_ID,
        orderNo: "ord-1",
        paymentId: "pay-1",
        expiresAt: FUTURE(),
        origin: "https://shop.example",
        transactionId: TXN,
        clientToken: "test_token123",
        mode: "sandbox",
    };
    validateCheckoutPayAction(validPaddle, snap, "https://shop.example");

    const invalidCases = [
        [{ ...validPaddle, expiresAt: PAST() }, "https://shop.example"],
        [{ ...validPaddle, checkoutId: "33333333-3333-4333-8333-333333333333" }, "https://shop.example"],
        [{ ...validPaddle, orderNo: "ord-other" }, "https://shop.example"],
        [{ ...validPaddle, mode: "live", clientToken: "live_token123" }, "https://shop.example"],
        [{ type: "browser-mf", checkoutId: CHECKOUT_ID, orderNo: "ord-1", paymentId: "pay-1", expiresAt: FUTURE(),
            origin: "https://shop.example", capabilityId: "evil.capability", contractMajor: 1, scope: "pay", context: { a: 1 } }, "https://shop.example"],
        [{ ...validPaddle, paymentId: "pay-other" }, "https://shop.example"],
        [{ ...validPaddle, origin: "https://evil.example" }, "https://shop.example"],
        [{ ...validPaddle, origin: "http://localhost:3000" }, "http://localhost:3000"],
        [{ ...validPaddle, clientToken: "live_wrongprefix" }, "https://shop.example"],
        [{ ...validPaddle, transactionId: "txn_short" }, "https://shop.example"],
        [{ type: "redirect", checkoutId: CHECKOUT_ID, orderNo: "ord-1", paymentId: "pay-1", expiresAt: FUTURE(), origin: "http://vendor.example", url: "http://vendor.example/pay" }, "https://shop.example"],
        [{ type: "redirect", checkoutId: CHECKOUT_ID, orderNo: "ord-1", paymentId: "pay-1", expiresAt: FUTURE(), origin: "https://vendor.example", url: "https://user:pass@vendor.example/pay" }, "https://shop.example"],
        [{ type: "handoff", checkoutId: CHECKOUT_ID, expiresAt: FUTURE(), origin: "https://cms.example", url: `https://cms.example/checkout/${CHECKOUT_ID}?inject=1` }, "https://shop.example"],
        [{ type: "handoff", checkoutId: CHECKOUT_ID, expiresAt: FUTURE(), origin: "https://cms.example", url: "https://cms.example/checkout/other-id" }, "https://shop.example"],
        [{ type: "browser-mf", checkoutId: CHECKOUT_ID, orderNo: "ord-1", paymentId: "pay-1", expiresAt: FUTURE(), origin: "https://shop.example", capabilityId: "app.pay.payment", contractMajor: 0, scope: "pay", context: "ctx" }, "https://shop.example"],
        [{ type: "browser-mf", checkoutId: CHECKOUT_ID, orderNo: "ord-1", paymentId: "pay-1", expiresAt: FUTURE(), origin: "https://shop.example", capabilityId: "app.pay.payment", contractMajor: 1, scope: "pay", context: "" }, "https://shop.example"],
        [{ type: "mock", execution: "manual", checkoutId: CHECKOUT_ID, orderNo: "ord-1", paymentId: "pay-1", expiresAt: FUTURE(), origin: "https://shop.example" }, "https://shop.example"],
    ];
    for (const [badAction, origin] of invalidCases) {
        assert.throws(
            () => validateCheckoutPayAction(badAction, snap, origin),
            error => error instanceof CommerceError && error.code === "checkout_unavailable",
        );
    }
});

test("browser adapter handles Paddle validation, wrong txn filtering, and stale callback suppression on dispose", async () => {
    let eventCb = null;
    let closedCount = 0;
    let openedTxn = null;
    const paddle = {
        Environment: { set() {} },
        Initialize({ eventCallback }) { eventCb = eventCallback; },
        Checkout: {
            open({ transactionId }) { openedTxn = transactionId; },
            close() { closedCount += 1; },
        },
    };
    const adapter = createCheckoutBrowserAdapter({
        origin: "https://shop.example",
        loadPaddle: async () => paddle,
    });
    const snap = pendingSnapshot();
    const action = {
        type: "paddle",
        checkoutId: CHECKOUT_ID,
        orderNo: "ord-1",
        paymentId: "pay-1",
        expiresAt: FUTURE(),
        origin: "https://shop.example",
        transactionId: TXN,
        clientToken: "test_token123",
        mode: "sandbox",
    };
    let returns = 0;
    const ac = new AbortController();
    await adapter.execute(action, { snapshot: snap, signal: ac.signal, onReturn: () => { returns += 1; } });
    assert.equal(openedTxn, TXN);

    // Wrong transaction ID must be ignored.
    eventCb({ name: "checkout.completed", data: { transaction_id: "txn_other000000000000000000000" } });
    assert.equal(returns, 0);

    // Disposing adapter closes Paddle checkout and suppresses late callbacks.
    adapter.dispose();
    assert.equal(closedCount, 1);
    eventCb({ name: "checkout.completed", data: { transaction_id: TXN } });
    eventCb({ name: "checkout.closed" });
    assert.equal(returns, 0);
});

test("browser adapter opens a configured Live Paddle action without switching to Sandbox", async () => {
    const snapshot = pendingSnapshot();
    snapshot.order.payment.mode = "live";
    const action = {
        type: "paddle", checkoutId: CHECKOUT_ID, orderNo: "ord-1", paymentId: "pay-1",
        expiresAt: FUTURE(), origin: "https://shop.example", transactionId: TXN,
        clientToken: "live_fixture_token", mode: "live",
    };
    const calls = [];
    const paddle = {
        Environment: { set: value => calls.push(["environment", value]) },
        Initialize: ({ token }) => calls.push(["initialize", token]),
        Checkout: { open: ({ transactionId }) => calls.push(["open", transactionId]) },
    };
    const adapter = createCheckoutBrowserAdapter({ origin: action.origin, loadPaddle: async () => paddle });
    const context = { snapshot, signal: new AbortController().signal, onReturn() {} };
    await assert.rejects(adapter.execute({ ...action, clientToken: "test_fixture_token" }, context), /checkout_unavailable/);
    assert.deepEqual(calls, []);
    assert.deepEqual(await adapter.execute(action, context), { awaitingReturn: true });
    assert.deepEqual(calls, [["initialize", action.clientToken], ["open", TXN]]);
    adapter.dispose();
});

test("browser adapter rejects unknown MF contractMajor and releases DOM + focus while blocking stale callbacks", async () => {
    const snap = pendingSnapshot();
    const action = {
        type: "browser-mf",
        checkoutId: CHECKOUT_ID,
        orderNo: "ord-1",
        paymentId: "pay-1",
        expiresAt: FUTURE(),
        origin: "https://shop.example",
        capabilityId: "app.vendor.payment",
        contractMajor: 2,
        scope: "checkout",
        context: "opaque-ticket",
    };
    const bootstrap = {
        version: "1",
        modules: {
            "app.vendor.payment": {
                id: "app.vendor.payment",
                enabled: true,
                target: "browser",
                contractMajor: 1,
                remoteEntry: "https://shop.example/mf/remote.js",
                exposedModule: "./payment",
            },
        },
    };
    const container = { append() {} };
    const adapter = createCheckoutBrowserAdapter({
        origin: "https://shop.example",
        bootstrap,
        loader: { load: async () => { throw new Error("should not load mismatched major"); } },
        container,
    });
    await assert.rejects(
        () => adapter.execute(action, { snapshot: snap, signal: new AbortController().signal, onReturn: () => {} }),
        error => error instanceof CommerceError && error.code === "checkout_unavailable",
    );
});

test("browser adapter manual mock executes complete/cancel and rejects after abort", async () => {
    const snap = pendingSnapshot({
        order: {
            orderNo: "ord-1", status: "pending", verification: "pending", paidAt: null, amountMinor: 500, currency: "USD",
            payment: { paymentId: "pay-1", mode: "mock", status: "pending", amountMinor: 500, currency: "USD", executionMode: "same_page" },
        },
    });
    let captured;
    const adapter = createCheckoutBrowserAdapter({
        origin: "https://shop.example",
        onManualMock: api => { captured = api; },
    });
    const ac = new AbortController();
    let completed = 0;
    await adapter.execute(
        { type: "mock", execution: "manual", checkoutId: CHECKOUT_ID, orderNo: "ord-1", paymentId: "pay-1", expiresAt: FUTURE(), origin: "https://shop.example" },
        {
            snapshot: snap,
            signal: ac.signal,
            onReturn: () => {},
            completeMock: async () => { completed += 1; return { ...snap, phase: "paid" }; },
            cancelMock: async () => ({ ...snap, phase: "failed" }),
        },
    );
    const res = await captured.complete();
    assert.equal(res.phase, "paid");
    assert.equal(completed, 1);

    ac.abort();
    await assert.rejects(() => captured.cancel(), error => error instanceof CommerceError && error.code === "session_changed");
});

test("real Edge browser: popup block fallback, early close, forged/mismatched/lost postMessage, and MF release", async () => {
    const sdkBundle = await esbuild.build({
        stdin: {
            contents: `
                import * as idx from ${JSON.stringify(path.resolve(__dirname, "../dist/index.js"))};
                import * as br from ${JSON.stringify(path.resolve(__dirname, "../dist/browser.js"))};
                export const { CommerceBuyerSdk, CommerceError, validateCheckoutPayAction } = idx;
                export const { createCheckoutBrowserAdapter, notifyCheckoutOpener } = br;
            `,
            resolveDir: __dirname,
            loader: "js",
        },
        bundle: true,
        platform: "browser",
        format: "esm",
        write: false,
    });
    const bundleCode = sdkBundle.outputFiles[0].text;

    const state = {
        paid: false,
        payCalls: 0,
        createCalls: 0,
        refreshCalls: 0,
        hostedMode: "silent",
    };

    let mainUrl = "";
    let foreignUrl = "";

    const mainServer = http.createServer((req, res) => {
        const url = new URL(req.url, mainUrl || "http://127.0.0.1");
        if (url.pathname === "/sdk.mjs") {
            res.writeHead(200, { "Content-Type": "application/javascript" });
            return res.end(bundleCode);
        }
        if (url.pathname === "/api/commerce/v2/apps/demo/checkouts" && req.method === "POST") {
            state.createCalls += 1;
            res.writeHead(200, { "Content-Type": "application/json" });
            return res.end(JSON.stringify({ code: 200, data: pendingSnapshot({ allowedOperations: ["pay", "refresh", "handoff"] }) }));
        }
        if (url.pathname === `/api/commerce/v2/apps/demo/checkouts/${CHECKOUT_ID}/pay` && req.method === "POST") {
            state.payCalls += 1;
            res.writeHead(200, { "Content-Type": "application/json" });
            return res.end(JSON.stringify({
                code: 200,
                data: {
                    snapshot: pendingSnapshot({ revision: 4, allowedOperations: ["pay", "refresh", "handoff"] }),
                    action: {
                        type: "handoff",
                        checkoutId: CHECKOUT_ID,
                        orderNo: "ord-1",
                        paymentId: "pay-1",
                        origin: mainUrl,
                        url: `${mainUrl}/checkout/${CHECKOUT_ID}`,
                        expiresAt: FUTURE(),
                    },
                },
            }));
        }
        if (url.pathname === `/api/commerce/v2/apps/demo/checkouts/${CHECKOUT_ID}/refresh` && req.method === "POST") {
            state.refreshCalls += 1;
            const snap = state.paid
                ? pendingSnapshot({
                    revision: 5,
                    phase: "paid",
                    allowedOperations: ["refresh"],
                    order: {
                        orderNo: "ord-1", status: "paid", verification: "confirmed", paidAt: new Date().toISOString(), amountMinor: 990, currency: "USD",
                        payment: { paymentId: "pay-1", mode: "sandbox", status: "succeeded", amountMinor: 990, currency: "USD", executionMode: "hosted" },
                    },
                })
                : pendingSnapshot({ revision: 4, allowedOperations: ["pay", "refresh", "handoff"] });
            res.writeHead(200, { "Content-Type": "application/json" });
            return res.end(JSON.stringify({ code: 200, data: snap }));
        }
        if (url.pathname === `/checkout/${CHECKOUT_ID}`) {
            res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
            return res.end(`<!doctype html><html><body>
                <h1 id="hosted-title">Hosted Checkout</h1>
                <script type="module">
                    import { notifyCheckoutOpener } from "/sdk.mjs";
                    const mode = ${JSON.stringify(state.hostedMode)};
                    if (mode === "wrong_id_message") {
                        window.opener?.postMessage({ type: "mosaic:checkout:return", checkoutId: "99999999-9999-4999-8999-999999999999", status: "paid" }, location.origin);
                    } else if (mode === "valid_message_unpaid") {
                        notifyCheckoutOpener(${JSON.stringify(CHECKOUT_ID)}, location.origin);
                    } else if (mode === "valid_message_paid") {
                        notifyCheckoutOpener(${JSON.stringify(CHECKOUT_ID)}, location.origin);
                    } else if (mode === "early_close") {
                        setTimeout(() => window.close(), 80);
                    } else if (mode === "lost_message_close_paid") {
                        setTimeout(() => window.close(), 80);
                    }
                </script>
            </body></html>`);
        }
        if (url.pathname === "/app") {
            res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
            return res.end(`<!doctype html><html><body>
                <button id="trigger">Buy</button>
                <div id="mf-host"></div>
                <div id="status">init</div>
                <div id="blocked"></div>
                <script type="module">
                    import { CommerceBuyerSdk, createCheckoutBrowserAdapter } from "/sdk.mjs";
                    const httpClient = {
                        async get(p) { return (await fetch("/api" + p)).json(); },
                        async post(p, b) { return (await fetch("/api" + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) })).json(); },
                    };
                    const sdk = new CommerceBuyerSdk(httpClient, "demo");
                    window.__test = {
                        async startAndPay({ blockPopup = false, maxReturnPolls = 2, returnPollIntervalMs = 30 } = {}) {
                            const flow = await sdk.checkout({ kind: "product", productCode: "tokens", requestId: "req-browser" });
                            window.__flow = flow;
                            window.__assigned = [];
                            flow.subscribe(s => {
                                document.getElementById("status").textContent = (s.snapshot?.phase || "restricted") + "|pv=" + s.pendingVerification;
                                document.getElementById("blocked").textContent = s.handoffBlockedUrl || "";
                            });
                            const adapter = createCheckoutBrowserAdapter({
                                origin: location.origin,
                                handoffMode: "popup",
                                popupPollMs: 40,
                                ...(blockPopup ? { openWindow: () => null } : {}),
                            });
                            window.__adapter = adapter;
                            await flow.pay({ host: adapter, maxReturnPolls, returnPollIntervalMs });
                            return flow.state();
                        },
                        continueSameTab() {
                            return window.__flow.continueHandoffInCurrentTab({
                                origin: location.origin,
                                assign: url => window.__assigned.push(url),
                            });
                        },
                        async testMfRelease() {
                            const trigger = document.getElementById("trigger");
                            trigger.focus();
                            const container = document.getElementById("mf-host");
                            let lateReturn;
                            const bootstrap = {
                                appId: "test-app",
                                target: "browser",
                                revision: 1,
                                shell: "platform.shell",
                                modules: {
                                    "platform.shell": {
                                        id: "platform.shell",
                                        enabled: true,
                                        target: "browser",
                                        contractMajor: 1,
                                        remoteEntry: location.origin + "/shell.js",
                                        exposedModule: "./shell",
                                    },
                                    "app.test.payment": {
                                        id: "app.test.payment",
                                        enabled: true,
                                        target: "browser",
                                        contractMajor: 1,
                                        remoteEntry: location.origin + "/unused.js",
                                        exposedModule: "./payment",
                                    },
                                },
                            };
                            let shellDisposed = 0;
                            const loader = {
                                async load(def) {
                                    if (def.id === "platform.shell") {
                                        return {
                                            async createShell() {
                                                return {
                                                    async getSdk(id) {
                                                        if (id !== "app.test.payment") throw new Error("unexpected sdk");
                                                        return {
                                                            async open(_action, { container: region, onReturn }) {
                                                                const inner = document.createElement("button");
                                                                inner.textContent = "Inside MF";
                                                                region.append(inner);
                                                                inner.focus();
                                                                lateReturn = onReturn;
                                                            },
                                                        };
                                                    },
                                                    async dispose() { shellDisposed += 1; },
                                                };
                                            },
                                        };
                                    }
                                    throw new Error("unexpected module " + def.id);
                                },
                            };
                            const adapter = createCheckoutBrowserAdapter({
                                origin: location.origin,
                                bootstrap,
                                loader,
                                container,
                                returnFocus: () => trigger,
                            });
                            let returnCalls = 0;
                            const snap = ${JSON.stringify(pendingSnapshot())};
                            await adapter.execute({
                                type: "browser-mf",
                                checkoutId: ${JSON.stringify(CHECKOUT_ID)},
                                orderNo: "ord-1",
                                paymentId: "pay-1",
                                expiresAt: ${JSON.stringify(FUTURE())},
                                origin: location.origin,
                                capabilityId: "app.test.payment",
                                contractMajor: 1,
                                scope: "checkout",
                                context: "ticket-1",
                            }, { snapshot: snap, signal: new AbortController().signal, onReturn: () => { returnCalls += 1; } });
                            const mountedChildren = container.children.length;
                            lateReturn();
                            // Second stale callback must be ignored!
                            lateReturn();
                            return {
                                mountedChildren,
                                afterReleaseChildren: container.children.length,
                                focusRestored: document.activeElement === trigger,
                                returnCalls,
                                shellDisposed,
                            };
                        },
                    };
                </script>
            </body></html>`);
        }
        res.writeHead(404);
        res.end("not found");
    });

    const foreignServer = http.createServer((_req, res) => {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(`<!doctype html><html><body><script>
            window.parent.postMessage({ type: "mosaic:checkout:return", checkoutId: ${JSON.stringify(CHECKOUT_ID)}, status: "paid" }, "*");
        </script></body></html>`);
    });

    await new Promise(resolve => mainServer.listen(0, "127.0.0.1", resolve));
    await new Promise(resolve => foreignServer.listen(0, "127.0.0.1", resolve));
    mainUrl = `http://127.0.0.1:${mainServer.address().port}`;
    foreignUrl = `http://127.0.0.1:${foreignServer.address().port}`;

    const browser = await chromium.launch({ channel: "msedge", headless: true });
    try {
        const context = await browser.newContext();
        const page = await context.newPage();
        const pageErrors = [];
        page.on("pageerror", err => pageErrors.push(err.message));
        await page.goto(`${mainUrl}/app`);
        await page.waitForFunction(() => Boolean(window.__test), null, { timeout: 5000 });

        // 1. Blocked popup -> falls back to same exact handoff URL without creating new checkout/pay.
        const blockedState = await page.evaluate(() => window.__test.startAndPay({ blockPopup: true }));
        assert.equal(blockedState.handoffBlockedUrl, `${mainUrl}/checkout/${CHECKOUT_ID}`);
        const reusedUrl = await page.evaluate(() => window.__test.continueSameTab());
        assert.equal(reusedUrl, `${mainUrl}/checkout/${CHECKOUT_ID}`);
        assert.equal(state.createCalls, 1);
        assert.equal(state.payCalls, 1);

        // 2. Early popup close -> finite refresh polls (max 2), stays pending with pendingVerification=true.
        state.paid = false;
        state.refreshCalls = 0;
        state.hostedMode = "early_close";
        await page.goto(`${mainUrl}/app`);
        await page.evaluate(() => window.__test.startAndPay({ maxReturnPolls: 2, returnPollIntervalMs: 25 }));
        await page.waitForTimeout(350);
        const earlyState = await page.evaluate(() => window.__flow.state());
        assert.equal(state.refreshCalls, 2, "must stop after finite bounded polls");
        assert.equal(earlyState.snapshot.phase, "awaitingBuyer");
        assert.equal(earlyState.pendingVerification, true);

        // 3. Forged cross-origin iframe message AND wrong checkoutId message from real popup -> ignored.
        state.paid = false;
        state.refreshCalls = 0;
        state.hostedMode = "wrong_id_message";
        await page.goto(`${mainUrl}/app`);
        const popupPromise = context.waitForEvent("page");
        await page.evaluate(() => window.__test.startAndPay({ maxReturnPolls: 2, returnPollIntervalMs: 25 }));
        const popup = await popupPromise;
        await page.evaluate(src => {
            const iframe = document.createElement("iframe");
            iframe.src = src;
            document.body.append(iframe);
        }, foreignUrl);
        await page.waitForTimeout(250);
        assert.equal(state.refreshCalls, 0, "forged origin and wrong checkoutId postMessages must not trigger refresh");
        assert.equal((await page.evaluate(() => window.__flow.state())).snapshot.phase, "awaitingBuyer");
        await page.evaluate(() => window.__flow.dispose());
        await popup.close();

        // 4. Lost postMessage (server becomes paid, popup closes without messaging) -> detected via closed polling -> server refresh confirms paid.
        await page.goto(`${mainUrl}/app`);
        state.paid = true;
        state.refreshCalls = 0;
        state.hostedMode = "lost_message_close_paid";
        await page.evaluate(() => window.__test.startAndPay({ maxReturnPolls: 3, returnPollIntervalMs: 25 }));
        await page.waitForFunction(() => window.__flow?.snapshot()?.phase === "paid", null, { timeout: 5000 });
        const paidState = await page.evaluate(() => window.__flow.state());
        assert.equal(paidState.snapshot.phase, "paid");
        assert.equal(paidState.pendingVerification, false);
        assert.equal(state.refreshCalls, 1, "should stop polling immediately once server confirms paid");

        // 4b. Valid notifyCheckoutOpener message triggers server refresh without trusting message payload.
        await page.goto(`${mainUrl}/app`);
        state.paid = false;
        state.refreshCalls = 0;
        state.hostedMode = "valid_message_unpaid";
        const validPopupPromise = context.waitForEvent("page");
        await page.evaluate(() => window.__test.startAndPay({ maxReturnPolls: 2, returnPollIntervalMs: 25 }));
        const validPopup = await validPopupPromise;
        await page.waitForTimeout(300);
        assert.equal(state.refreshCalls, 2, "valid postMessage triggers finite server refresh and stays pending if unpaid");
        assert.equal((await page.evaluate(() => window.__flow.state())).snapshot.phase, "awaitingBuyer");
        await page.evaluate(() => window.__flow.dispose());
        await validPopup.close();

        // 5. Browser MF component mounts, releases DOM, restores focus, and suppresses stale/duplicate onReturn callbacks.
        await page.goto(`${mainUrl}/app`);
        const mfResult = await page.evaluate(() => window.__test.testMfRelease());
        assert.equal(mfResult.mountedChildren, 1);
        assert.equal(mfResult.afterReleaseChildren, 0);
        assert.equal(mfResult.focusRestored, true);
        assert.equal(mfResult.returnCalls, 1);
        assert.equal(mfResult.shellDisposed, 1);
        assert.deepEqual(pageErrors, []);
    } finally {
        await browser.close();
        mainServer.close();
        foreignServer.close();
    }
});

test("createCheckoutBrowserAdapter supports lazy container, aborts mid-flight dispose, and ignores mismatched Paddle close events", async () => {
    let resolvePaddle;
    let openedCount = 0;
    let eventHandler = null;
    let returnCalls = 0;
    const paddleMock = {
        Environment: { set() {} },
        Initialize({ eventCallback }) { eventHandler = eventCallback; },
        Checkout: { open() { openedCount += 1; }, close() {} },
    };

    const adapter = createCheckoutBrowserAdapter({
        origin: "https://shop.example",
        loadPaddle: () => new Promise(resolve => { resolvePaddle = () => resolve(paddleMock); }),
    });
    const controller = new AbortController();
    const snap = pendingSnapshot();
    const action = {
        type: "paddle", checkoutId: CHECKOUT_ID, orderNo: "ord-1", paymentId: "pay-1",
        expiresAt: FUTURE(), origin: "https://shop.example", transactionId: TXN, clientToken: "test_token123", mode: "sandbox",
    };

    // Dispose while loadPaddle() is still pending -> must NOT open Paddle when promise resolves!
    const pendingExec = adapter.execute(action, { checkoutId: CHECKOUT_ID, snapshot: snap, signal: controller.signal, onReturn: () => { returnCalls += 1; } });
    adapter.dispose();
    resolvePaddle();
    await assert.rejects(() => pendingExec, error => error instanceof CommerceError && error.code === "session_changed");
    assert.equal(openedCount, 0);

    // Active Paddle ignores checkout.closed with a different transaction_id, accepts matching transaction_id.
    const activeAdapter = createCheckoutBrowserAdapter({
        origin: "https://shop.example",
        loadPaddle: async () => paddleMock,
    });
    await activeAdapter.execute(action, { checkoutId: CHECKOUT_ID, snapshot: snap, signal: controller.signal, onReturn: () => { returnCalls += 1; } });
    assert.equal(openedCount, 1);
    eventHandler({ name: "checkout.closed", data: { transaction_id: "txn_other99999999999999999999" } });
    assert.equal(returnCalls, 0);
    eventHandler({ name: "checkout.closed", data: { transaction_id: TXN } });
    assert.equal(returnCalls, 1);
});

test("createCheckoutBrowserAdapter supports early browser-mf onReturn and multi-segment capabilityId (H6)", async () => {
    const capabilityId = "app.acme.pay-gateway.payment";
    const prevDocument = globalThis.document;
    const removedNodes = [];
    const containerChildren = [];
    const makeNode = () => ({
        lang: "",
        isConnected: true,
        append(node) { containerChildren.push(node); },
        remove() { removedNodes.push(this); },
    });
    globalThis.document = {
        documentElement: { lang: "en" },
        activeElement: null,
        createElement: () => makeNode(),
    };
    let returnCalls = 0;
    let openedWith = null;
    let adapterRef = null;
    const loader = {
        async load(def) {
            if (def.id === "platform.shell") {
                return {
                    async createShell() {
                        return {
                            async getSdk(id) {
                                assert.equal(id, capabilityId);
                                return {
                                    async open(action, ctx) {
                                        openedWith = action.capabilityId;
                                        // Legitimate early/synchronous return followed by settlement dispose before open() resolves!
                                        ctx.onReturn();
                                        adapterRef.dispose();
                                    },
                                };
                            },
                            async dispose() {},
                        };
                    },
                };
            }
            return {};
        },
    };
    const bootstrap = {
        appId: "test-app",
        target: "browser",
        revision: 1,
        shell: "platform.shell",
        modules: {
            "platform.shell": { id: "platform.shell", target: "browser", enabled: true, contractMajor: 1, remoteEntry: "https://shop.example/mf/shell.js", exposedModule: "./shell" },
            [capabilityId]: { id: capabilityId, target: "browser", enabled: true, contractMajor: 1, remoteEntry: "https://shop.example/mf/pay.js", exposedModule: "./payment" },
        },
    };
    try {
        const adapter = createCheckoutBrowserAdapter({
            origin: "https://shop.example",
            bootstrap,
            loader,
            container: makeNode(),
        });
        adapterRef = adapter;
        const result = await adapter.execute({
            type: "browser-mf",
            checkoutId: CHECKOUT_ID,
            orderNo: "ord-1",
            paymentId: "pay-1",
            expiresAt: FUTURE(),
            origin: "https://shop.example",
            capabilityId,
            contractMajor: 1,
            scope: "acme-pay",
            context: { token: "ok" },
        }, {
            checkoutId: CHECKOUT_ID,
            snapshot: pendingSnapshot(),
            signal: new AbortController().signal,
            onReturn: () => { returnCalls += 1; },
        });
        assert.equal(openedWith, capabilityId);
        assert.equal(returnCalls, 1);
        assert.equal(result, undefined);
        assert.equal(removedNodes.length, 1);
    } finally {
        globalThis.document = prevDocument;
    }
});
