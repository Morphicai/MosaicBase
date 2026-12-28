const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
    CommerceBuyerSdk,
    CommerceError,
    createCheckoutStorage,
    isRestrictedCheckout,
} = require("../dist/index.js");

const CHECKOUT_ID = "11111111-1111-4111-8111-111111111111";
const FUTURE = () => new Date(Date.now() + 300_000).toISOString();
const success = data => ({ code: 200, data });
const httpError = (status, reason) => Object.assign(new Error(reason || `HTTP ${status}`), {
    status,
    ...(reason ? { data: { data: { reason } } } : {}),
});

function makeSnapshot(overrides = {}) {
    return {
        checkoutId: CHECKOUT_ID,
        revision: 1,
        expiresAt: FUTURE(),
        allowedOperations: ["quote", "handoff"],
        appKey: "demo",
        kind: "product",
        phase: "selecting",
        expired: false,
        productCode: "tokens",
        name: "Token Pack",
        channels: [
            { bindingId: "bind-a", mode: "mock", price: { amountMinor: 500, currency: "USD" }, available: true, executionModes: ["same_page"] },
            { bindingId: "bind-b", mode: "sandbox", price: null, displayPrice: { amountMinor: 700, currency: "USD" }, demoBilling: true, available: true, executionModes: ["same_page", "hosted"] },
        ],
        quote: null,
        order: null,
        returnUrl: null,
        checkoutPath: "/checkout",
        unavailableReason: null,
        ...overrides,
    };
}

function makeQuote(overrides = {}) {
    return {
        quoteId: "quote-1",
        bindingId: "bind-a",
        mode: "mock",
        amountMinor: 500,
        subtotalMinor: 500,
        taxMinor: 0,
        currency: "USD",
        expiresAt: FUTURE(),
        ...overrides,
    };
}

test("CheckoutFlow supports product, draft, order starts and resumeCheckout without DOM or browser adapters", async () => {
    const calls = [];
    const sdk = new CommerceBuyerSdk({
        get: async path => {
            calls.push({ method: "GET", path });
            return success(makeSnapshot({ revision: 4, phase: "payable", allowedOperations: ["pay", "refresh"] }));
        },
        post: async (path, body) => {
            calls.push({ method: "POST", path, body });
            if (body.kind === "product") return success(makeSnapshot({ kind: "product" }));
            if (body.kind === "draft") return success(makeSnapshot({ kind: "draft", phase: "quoted", quote: makeQuote({ quoteId: body.quoteId }), allowedOperations: ["confirm", "handoff"] }));
            if (body.kind === "order") return success(makeSnapshot({
                kind: "order",
                phase: "payable",
                allowedOperations: ["pay", "refresh"],
                order: { orderNo: body.orderNo, status: "pending", verification: "pending", paidAt: null, amountMinor: 500, currency: "USD", payment: null },
            }));
            throw new Error("Unexpected path: " + path);
        },
    }, "demo");

    const productFlow = await sdk.checkout({ kind: "product", productCode: "tokens", requestId: "req-1" });
    assert.equal(productFlow.checkoutId, CHECKOUT_ID);
    assert.equal(productFlow.snapshot().kind, "product");
    assert.equal(productFlow.state().restricted, false);
    assert.equal(calls[0].path, "/commerce/v2/apps/demo/checkouts");
    assert.deepEqual(calls[0].body, { kind: "product", productCode: "tokens", requestId: "req-1" });

    const draftFlow = await sdk.checkout({ kind: "draft", quoteId: "draft-quote-1" });
    assert.equal(draftFlow.snapshot().kind, "draft");
    assert.equal(draftFlow.snapshot().quote.quoteId, "draft-quote-1");

    const orderFlow = await sdk.checkout({ kind: "order", orderNo: "order-1" });
    assert.equal(orderFlow.snapshot().order.orderNo, "order-1");

    const resumed = await sdk.resumeCheckout(CHECKOUT_ID);
    assert.equal(resumed.snapshot().revision, 4);
    assert.equal(calls[3].method, "GET");
    assert.equal(calls[3].path, `/commerce/v2/apps/demo/checkouts/${CHECKOUT_ID}`);

    await assert.rejects(() => sdk.resumeCheckout("not-a-uuid"), error => error instanceof CommerceError && error.code === "invalid_request");
});

test("CheckoutFlow handles restricted handoff receipt and same-tab fallback without recreating checkout", async () => {
    const posts = [];
    const expiresAt = FUTURE();
    const sdk = new CommerceBuyerSdk({
        get: async () => { throw { status: 403 }; },
        post: async (path, body) => {
            posts.push({ path, body });
            if (path === "/commerce/v2/apps/demo/checkouts") {
                return success({
                    checkoutId: CHECKOUT_ID,
                    revision: 1,
                    expiresAt,
                    allowedOperations: ["handoff"],
                    restricted: true,
                });
            }
            if (path.endsWith("/handoff")) {
                return success({
                    type: "handoff",
                    checkoutId: CHECKOUT_ID,
                    revision: 2,
                    url: `https://cms.example/checkout/${CHECKOUT_ID}`,
                    origin: "https://cms.example",
                    expiresAt,
                });
            }
            throw new Error("Unexpected post: " + path);
        },
    }, "demo");

    const flow = await sdk.checkout({ kind: "product", productCode: "tokens", requestId: "req-handoff" });
    assert.equal(flow.state().restricted, true);
    assert.equal(flow.snapshot(), null);
    assert.deepEqual(flow.state().allowedOperations, ["handoff"]);
    assert.equal(isRestrictedCheckout({ ...flow.state(), restricted: true }), true);

    let returnCount = 0;
    const blockedHost = {
        origin: "https://shop.example",
        async execute(action, ctx) {
            assert.equal(action.type, "handoff");
            assert.equal(ctx.snapshot, null);
            ctx.onReturn();
            return { handoffBlocked: { url: action.url } };
        },
    };

    const link = await flow.handoff({ host: blockedHost, onReturn: () => { returnCount += 1; } });
    assert.equal(link.url, `https://cms.example/checkout/${CHECKOUT_ID}`);
    assert.equal(flow.state().handoffBlockedUrl, link.url);
    assert.equal(flow.state().pendingVerification, true);
    assert.equal(returnCount, 1);
    assert.equal(posts.length, 2, "must not call unauthorized refresh on restricted handoff-only site");

    const assigned = [];
    const reusedUrl = flow.continueHandoffInCurrentTab({
        origin: "https://shop.example",
        assign: url => assigned.push(url),
    });
    assert.equal(reusedUrl, link.url);
    assert.deepEqual(assigned, [link.url]);
    assert.equal(posts.length, 2, "same-tab fallback must reuse existing link without recreating checkout");
});

test("CheckoutFlow rejects expired handoff fallback without recreating checkout", async () => {
    const sdk = new CommerceBuyerSdk({
        get: async () => success(makeSnapshot()),
        post: async path => {
            if (path.endsWith("/handoff")) {
                return success({
                    type: "handoff",
                    checkoutId: CHECKOUT_ID,
                    revision: 2,
                    url: `https://cms.example/checkout/${CHECKOUT_ID}`,
                    origin: "https://cms.example",
                    expiresAt: new Date(Date.now() - 1_000).toISOString(),
                });
            }
            return success(makeSnapshot());
        },
    }, "demo");
    const flow = await sdk.checkout({ kind: "product", productCode: "tokens", requestId: "req-exp" });
    await flow.handoff();
    assert.throws(
        () => flow.continueHandoffInCurrentTab({ origin: "https://cms.example", assign: () => { throw new Error("should not navigate"); } }),
        error => error instanceof CommerceError && error.code === "checkout_expired",
    );
});

test("CheckoutFlow serializes quote submissions with updated expectedRevision and never flashes superseded quotes", async () => {
    let resolveFirst;
    let resolveSecond;
    let quoteCall = 0;
    let serverRevision = 1;
    const seenRevisions = [];
    const sdk = new CommerceBuyerSdk({
        get: async () => success(makeSnapshot()),
        post: async (path, body) => {
            if (path.endsWith("/quote")) {
                quoteCall += 1;
                seenRevisions.push({ call: quoteCall, bindingId: body.bindingId, expectedRevision: body.expectedRevision });
                if (body.expectedRevision !== serverRevision) {
                    throw httpError(409, "revision_conflict");
                }
                if (quoteCall === 1) {
                    return new Promise(resolve => {
                        resolveFirst = () => {
                            serverRevision += 1;
                            resolve(success(makeSnapshot({
                                revision: serverRevision,
                                phase: "quoted",
                                quote: makeQuote({ quoteId: "stale-quote", bindingId: body.bindingId, amountMinor: 500 }),
                                allowedOperations: ["quote", "confirm"],
                            })));
                        };
                    });
                }
                return new Promise(resolve => {
                    resolveSecond = () => {
                        serverRevision += 1;
                        resolve(success(makeSnapshot({
                            revision: serverRevision,
                            phase: "quoted",
                            quote: makeQuote({ quoteId: "fresh-quote", bindingId: body.bindingId, amountMinor: 762, subtotalMinor: 700, taxMinor: 62 }),
                            allowedOperations: ["quote", "confirm"],
                        })));
                    };
                });
            }
            return success(makeSnapshot());
        },
    }, "demo");

    const flow = await sdk.checkout({ kind: "product", productCode: "tokens", requestId: "req-quote-race" });
    const seenQuotes = [];
    const unsubscribe = flow.subscribe(state => {
        if (state.snapshot?.quote) seenQuotes.push(state.snapshot.quote.quoteId);
    });

    const firstPromise = flow.quote({ bindingId: "bind-a" });
    const middleResult = flow.quote({ bindingId: "bind-skipped" }).then(
        () => { throw new Error("expected superseded quote to reject"); },
        error => error,
    );
    const thirdPromise = flow.quote({ bindingId: "bind-b", demoBilling: true });

    // Only the first request is in flight initially; middle is superseded in queue!
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(quoteCall, 1);
    resolveFirst();
    await firstPromise;
    const middleErr = await middleResult;
    assert.ok(middleErr instanceof CommerceError && middleErr.code === "quote_changed");

    // Third request now runs sequentially with serverRevision === 2!
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(quoteCall, 2);
    resolveSecond();
    const fresh = await thirdPromise;

    assert.equal(fresh.quoteId, "fresh-quote");
    assert.equal(flow.snapshot().quote.quoteId, "fresh-quote");
    assert.equal(flow.state().revision, 3);
    assert.equal(flow.state().busy, false);
    assert.equal(seenQuotes.includes("stale-quote"), false);
    assert.equal(seenQuotes.at(-1), "fresh-quote");
    assert.deepEqual(seenRevisions, [
        { call: 1, bindingId: "bind-a", expectedRevision: 1 },
        { call: 2, bindingId: "bind-b", expectedRevision: 2 },
    ]);
    unsubscribe();
});

test("CheckoutFlow confirms with expectedRevision, decodes v2 errors, and coalesces concurrent refresh", async () => {
    let refreshCalls = 0;
    let releaseRefresh;
    const sdk = new CommerceBuyerSdk({
        get: async () => success(makeSnapshot()),
        post: async (path, body) => {
            if (path === "/commerce/v2/apps/demo/checkouts") {
                return success(makeSnapshot({ revision: 2, phase: "quoted", quote: makeQuote(), allowedOperations: ["confirm"] }));
            }
            if (path.endsWith("/confirm")) {
                if (body.quoteId === "stale") {
                    throw { status: 409, data: { data: { reason: "revision_conflict" } } };
                }
                assert.equal(body.expectedRevision, 2);
                return success(makeSnapshot({
                    revision: 3,
                    phase: "payable",
                    quote: makeQuote(),
                    allowedOperations: ["pay", "refresh"],
                    order: { orderNo: "ord-1", status: "pending", verification: "pending", paidAt: null, amountMinor: 500, currency: "USD", payment: null },
                }));
            }
            if (path.endsWith("/pay")) {
                assert.equal(body.expectedRevision, 3);
                return success({
                    snapshot: makeSnapshot({
                        revision: 4,
                        phase: "awaitingBuyer",
                        allowedOperations: ["pay", "refresh", "complete", "cancel"],
                        order: {
                            orderNo: "ord-1", status: "pending", verification: "pending", paidAt: null, amountMinor: 500, currency: "USD",
                            payment: { paymentId: "pay-1", mode: "mock", status: "pending", amountMinor: 500, currency: "USD", executionMode: "same_page" },
                        },
                    }),
                    action: {
                        type: "mock",
                        execution: "manual",
                        checkoutId: CHECKOUT_ID,
                        orderNo: "ord-1",
                        paymentId: "pay-1",
                        origin: "https://shop.example",
                        expiresAt: FUTURE(),
                    },
                });
            }
            if (path.endsWith("/refresh")) {
                refreshCalls += 1;
                return new Promise(resolve => {
                    releaseRefresh = () => resolve(success(makeSnapshot({
                        revision: 5,
                        phase: "paid",
                        allowedOperations: ["refresh"],
                        order: {
                            orderNo: "ord-1", status: "paid", verification: "confirmed", paidAt: new Date().toISOString(), amountMinor: 500, currency: "USD",
                            payment: { paymentId: "pay-1", mode: "mock", status: "succeeded", amountMinor: 500, currency: "USD", executionMode: "same_page" },
                        },
                    })));
                });
            }
            throw new Error("Unexpected path: " + path);
        },
    }, "demo");

    const flow = await sdk.checkout({ kind: "product", productCode: "tokens", requestId: "req-confirm" });
    await assert.rejects(() => flow.confirm("stale"), error => error instanceof CommerceError && error.code === "revision_conflict");
    assert.equal(flow.state().error.code, "revision_conflict");

    const confirmed = await flow.confirm("quote-1");
    assert.equal(confirmed.order.orderNo, "ord-1");
    assert.equal(flow.state().revision, 3);

    const payResult = await flow.pay({ preference: "auto" });
    assert.equal(payResult.action.type, "mock");
    assert.equal(flow.state().lastAction.paymentId, "pay-1");

    const refreshA = flow.refresh();
    const refreshB = flow.refresh();
    assert.equal(refreshCalls, 1, "concurrent refresh calls must coalesce into one network request");
    releaseRefresh();
    const [snapA, snapB] = await Promise.all([refreshA, refreshB]);
    assert.equal(snapA.phase, "paid");
    assert.equal(snapB.phase, "paid");
    assert.equal(flow.state().pendingVerification, false);
});

test("buyer/session change aborts active flow, clears private state, and suppresses delayed responses", async () => {
    const controller = new AbortController();
    let releaseDelayed;
    const sdk = new CommerceBuyerSdk({
        get: async () => success(makeSnapshot()),
        post: async path => {
            if (path.endsWith("/quote")) {
                return new Promise(resolve => {
                    releaseDelayed = () => resolve(success(makeSnapshot({ revision: 2, phase: "quoted", quote: makeQuote() })));
                });
            }
            return success(makeSnapshot());
        },
    }, "demo", controller.signal);

    const flow = await sdk.checkout({ kind: "product", productCode: "tokens", requestId: "req-session" });
    const states = [];
    flow.subscribe(state => states.push(state));

    const pendingQuote = flow.quote({ bindingId: "bind-a" });
    controller.abort();

    assert.equal(flow.snapshot(), null);
    assert.deepEqual(flow.state().allowedOperations, []);
    assert.equal(flow.state().error.code, "session_changed");
    assert.equal(states.at(-1).snapshot, null);
    assert.equal(states.at(-1).error.code, "session_changed");

    releaseDelayed();
    await assert.rejects(() => pendingQuote, error => error instanceof CommerceError && error.code === "session_changed");
    await assert.rejects(() => flow.refresh(), error => error instanceof CommerceError && error.code === "session_changed");
    assert.equal(flow.snapshot(), null, "delayed response must never repopulate cleared state");
});

test("createCheckoutStorage isolates identifiers by app, realm, and user and strips non-identifier fields", () => {
    const map = new Map();
    const backing = {
        getItem: key => map.has(key) ? map.get(key) : null,
        setItem: (key, value) => map.set(key, value),
        removeItem: key => map.delete(key),
    };
    const alice = createCheckoutStorage(backing, { appKey: "demo", realmKey: "users", userId: "alice" });
    const bob = createCheckoutStorage(backing, { appKey: "demo", realmKey: "users", userId: "bob" });
    const otherApp = createCheckoutStorage(backing, { appKey: "other", realmKey: "users", userId: "alice" });

    alice.save({
        checkoutId: CHECKOUT_ID,
        productCode: "tokens",
        requestId: "req-alice",
        billing: { email: "secret@example.com" },
        clientToken: "test_secret",
    });

    assert.deepEqual(alice.read(), { checkoutId: CHECKOUT_ID, productCode: "tokens", requestId: "req-alice" });
    assert.equal(bob.read(), null);
    assert.equal(otherApp.read(), null);
    for (const raw of map.values()) {
        assert.equal(raw.includes("secret@example.com"), false);
        assert.equal(raw.includes("test_secret"), false);
    }
    alice.clear();
    assert.equal(alice.read(), null);
});

test("CheckoutFlow scrubs private snapshot on 401 sign_in, re-polls on late return signal, and falls back to read() when refresh is unauthorized", async () => {
    let readCalls = 0;
    let settled = false;
    let releaseRead;
    const sdk = new CommerceBuyerSdk({
        get: async () => {
            readCalls += 1;
            if (readCalls === 1) {
                return new Promise(resolve => {
                    releaseRead = () => resolve(success(makeSnapshot({
                        revision: 3,
                        phase: "awaitingBuyer",
                        allowedOperations: ["pay"],
                        order: { orderNo: "ord-1", status: "pending", amountMinor: 500, currency: "USD", verification: "pending", paidAt: null,
                            payment: { paymentId: "pay-1", mode: "mock", status: "pending", amountMinor: 500, currency: "USD" } },
                    })));
                });
            }
            return success(makeSnapshot({
                revision: 4,
                phase: settled ? "paid" : "awaitingBuyer",
                allowedOperations: settled ? [] : ["pay"],
                order: { orderNo: "ord-1", status: settled ? "paid" : "pending", amountMinor: 500, currency: "USD",
                    verification: settled ? "confirmed" : "pending", paidAt: settled ? new Date().toISOString() : null,
                    payment: { paymentId: "pay-1", mode: "mock", status: settled ? "succeeded" : "pending", amountMinor: 500, currency: "USD" } },
            }));
        },
        post: async path => {
            if (path === "/commerce/v2/apps/demo/checkouts") {
                return success(makeSnapshot({
                    revision: 2,
                    phase: "payable",
                    allowedOperations: ["pay"],
                    order: { orderNo: "ord-1", status: "pending", amountMinor: 500, currency: "USD", verification: "pending", paidAt: null, payment: null },
                }));
            }
            if (path.endsWith("/pay")) {
                return success({
                    snapshot: makeSnapshot({
                        revision: 3,
                        phase: "awaitingBuyer",
                        allowedOperations: ["pay"],
                        order: { orderNo: "ord-1", status: "pending", amountMinor: 500, currency: "USD", verification: "pending", paidAt: null,
                            payment: { paymentId: "pay-1", mode: "mock", status: "pending", amountMinor: 500, currency: "USD" } },
                    }),
                    action: { type: "handoff", checkoutId: CHECKOUT_ID, url: `https://cms.example/checkout/${CHECKOUT_ID}`, origin: "https://cms.example", expiresAt: FUTURE() },
                });
            }
            throw httpError(401);
        },
    }, "demo");

    const flow = await sdk.checkout({ kind: "order", orderNo: "ord-1" });
    let capturedReturn;
    await flow.pay({
        host: {
            origin: "https://partner.example",
            async execute(_action, ctx) {
                capturedReturn = ctx.onReturn;
                return { awaitingReturn: true };
            },
        },
        maxReturnPolls: 1,
        returnPollIntervalMs: 0,
    });

    // Focus triggers 1st read(); while in flight, popup closes and triggers a 2nd onReturn() after server settles!
    capturedReturn();
    await new Promise(resolve => setImmediate(resolve));
    settled = true;
    capturedReturn();
    releaseRead();
    for (let i = 0; i < 20 && flow.snapshot()?.phase !== "paid"; i++) {
        await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(flow.snapshot()?.phase, "paid");
    assert.equal(readCalls, 2);

    // 401 sign_in scrubs private snapshot & allowedOperations immediately!
    await assert.rejects(() => flow.refresh(), error => error instanceof CommerceError && error.code === "sign_in");
    assert.equal(flow.snapshot(), null);
    assert.deepEqual(flow.state().allowedOperations, []);
    assert.equal(flow.state().error?.code, "sign_in");
});

test("CheckoutFlow never locks busy=true on stale quote snapshot, prevents failed->awaitingBuyer regression, and scrubs private state on 403/404", async () => {
    let releaseQuote;
    let quoteCount = 0;
    let nextRefreshMode = "stale_awaiting";
    const sdk = new CommerceBuyerSdk({
        get: async () => success(makeSnapshot({ revision: 5, phase: "selecting", allowedOperations: ["quote"] })),
        post: async path => {
            if (path === "/commerce/v2/apps/demo/checkouts") {
                return success(makeSnapshot({ revision: 1, phase: "selecting", allowedOperations: ["quote"] }));
            }
            if (path.endsWith("/quote")) {
                quoteCount += 1;
                await new Promise(resolve => { releaseQuote = resolve; });
                // Return a stale revision (< current revision 5 set by concurrent read()) to trigger applySnapshot early return!
                return success(makeSnapshot({
                    revision: 2,
                    phase: "quoted",
                    quote: makeQuote({ quoteId: `q-${quoteCount}` }),
                    allowedOperations: ["quote", "confirm"],
                }));
            }
            if (path.endsWith("/refresh")) {
                if (nextRefreshMode === "failed") {
                    return success(makeSnapshot({
                        revision: 6,
                        phase: "failed",
                        allowedOperations: ["retry", "refresh"],
                        order: { orderNo: "ord-1", status: "pending", verification: "pending", paidAt: null, amountMinor: 500, currency: "USD",
                            payment: { paymentId: "pay-1", mode: "mock", status: "failed", amountMinor: 500, currency: "USD" } },
                    }));
                }
                if (nextRefreshMode === "stale_awaiting") {
                    return success(makeSnapshot({
                        revision: 6,
                        phase: "awaitingBuyer",
                        allowedOperations: ["pay", "refresh"],
                        order: { orderNo: "ord-1", status: "pending", verification: "pending", paidAt: null, amountMinor: 500, currency: "USD",
                            payment: { paymentId: "pay-1", mode: "mock", status: "pending", amountMinor: 500, currency: "USD" } },
                    }));
                }
                if (nextRefreshMode === "forbidden") throw httpError(403);
                throw httpError(404);
            }
            throw httpError(500);
        },
    }, "demo");

    const flow = await sdk.checkout({ kind: "product", productCode: "tokens", requestId: "req-busy-check" });
    const quotePromise = flow.quote({ bindingId: "bind-a" });
    // Advance flow.current.revision to 5 via concurrent read() while quote() is in flight!
    await flow.read();
    assert.equal(flow.state().revision, 5);
    releaseQuote();
    await quotePromise;
    // H5: busy MUST return to false even though applySnapshot ignored stale revision 2!
    assert.equal(flow.state().busy, false);
    assert.equal(flow.state().revision, 5);

    // Late refresh returning awaitingBuyer for the same failed paymentId must not regress phase.
    nextRefreshMode = "failed";
    await flow.refresh();
    assert.equal(flow.snapshot().phase, "failed");
    nextRefreshMode = "stale_awaiting";
    await flow.refresh();
    assert.equal(flow.snapshot().phase, "failed");

    // H8: 403 forbidden scrubs private snapshot & allowedOperations.
    nextRefreshMode = "forbidden";
    await assert.rejects(() => flow.refresh(), error => error instanceof CommerceError && error.code === "forbidden");
    assert.equal(flow.snapshot(), null);
    assert.deepEqual(flow.state().allowedOperations, []);
    assert.equal(flow.state().error?.code, "forbidden");

    // Recover snapshot, then verify 404 not_found also scrubs private state.
    await flow.read();
    assert.ok(flow.snapshot());
    nextRefreshMode = "not_found";
    await assert.rejects(() => flow.refresh(), error => error instanceof CommerceError && error.code === "not_found");
    assert.equal(flow.snapshot(), null);
    assert.deepEqual(flow.state().allowedOperations, []);
    assert.equal(flow.state().error?.code, "not_found");

    // H8 Medium: pollAfterReturn failing with 403/404 must NOT flip pendingVerification back to true.
    await flow.read();
    let capturedReturn;
    const pollSdk = new CommerceBuyerSdk({
        get: async () => { throw httpError(403); },
        post: async path => {
            if (path === "/commerce/v2/apps/demo/checkouts") {
                return success(makeSnapshot({
                    revision: 2,
                    phase: "payable",
                    allowedOperations: ["pay", "refresh"],
                    order: { orderNo: "ord-2", status: "pending", verification: "pending", paidAt: null, amountMinor: 500, currency: "USD", payment: null },
                }));
            }
            if (path.endsWith("/pay")) {
                return success({
                    snapshot: makeSnapshot({
                        revision: 3,
                        phase: "awaitingBuyer",
                        allowedOperations: ["pay", "refresh"],
                        order: { orderNo: "ord-2", status: "pending", verification: "pending", paidAt: null, amountMinor: 500, currency: "USD",
                            payment: { paymentId: "pay-2", mode: "mock", status: "pending", amountMinor: 500, currency: "USD" } },
                    }),
                    action: { type: "handoff", checkoutId: CHECKOUT_ID, url: `https://cms.example/checkout/${CHECKOUT_ID}`, origin: "https://cms.example", expiresAt: FUTURE() },
                });
            }
            throw httpError(403);
        },
    }, "demo");
    const pollFlow = await pollSdk.checkout({ kind: "order", orderNo: "ord-2" });
    await pollFlow.pay({
        host: {
            origin: "https://shop.example",
            async execute(_action, ctx) {
                capturedReturn = ctx.onReturn;
                return { awaitingReturn: true };
            },
        },
        maxReturnPolls: 1,
        returnPollIntervalMs: 0,
    });
    capturedReturn();
    for (let i = 0; i < 20 && pollFlow.snapshot() !== null; i++) {
        await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(pollFlow.snapshot(), null);
    assert.equal(pollFlow.state().error?.code, "forbidden");
    assert.equal(pollFlow.state().pendingVerification, false);

    // H5 Medium: stale pay() resolving after concurrent paid refresh must NOT overwrite lastAction or invoke host.execute.
    let releasePay;
    let hostExecuteCalls = 0;
    const stalePaySdk = new CommerceBuyerSdk({
        get: async () => success(makeSnapshot({
            revision: 4,
            phase: "paid",
            allowedOperations: ["refresh"],
            order: { orderNo: "ord-3", status: "paid", verification: "confirmed", paidAt: new Date().toISOString(), amountMinor: 500, currency: "USD",
                payment: { paymentId: "pay-3", mode: "mock", status: "succeeded", amountMinor: 500, currency: "USD" } },
        })),
        post: async path => {
            if (path === "/commerce/v2/apps/demo/checkouts") {
                return success(makeSnapshot({
                    revision: 2,
                    phase: "payable",
                    allowedOperations: ["pay", "refresh"],
                    order: { orderNo: "ord-3", status: "pending", verification: "pending", paidAt: null, amountMinor: 500, currency: "USD", payment: null },
                }));
            }
            if (path.endsWith("/pay")) {
                await new Promise(resolve => { releasePay = resolve; });
                return success({
                    snapshot: makeSnapshot({
                        revision: 3,
                        phase: "awaitingBuyer",
                        allowedOperations: ["pay", "refresh"],
                        order: { orderNo: "ord-3", status: "pending", verification: "pending", paidAt: null, amountMinor: 500, currency: "USD",
                            payment: { paymentId: "pay-3", mode: "mock", status: "pending", amountMinor: 500, currency: "USD" } },
                    }),
                    action: { type: "handoff", checkoutId: CHECKOUT_ID, url: `https://cms.example/checkout/${CHECKOUT_ID}`, origin: "https://cms.example", expiresAt: FUTURE() },
                });
            }
            throw httpError(500);
        },
    }, "demo");
    const staleFlow = await stalePaySdk.checkout({ kind: "order", orderNo: "ord-3" });
    const payTask = staleFlow.pay({
        host: {
            origin: "https://shop.example",
            async execute() { hostExecuteCalls += 1; },
        },
    });
    await staleFlow.read();
    assert.equal(staleFlow.snapshot().phase, "paid");
    releasePay();
    await payTask;
    assert.equal(hostExecuteCalls, 0);
    assert.equal(staleFlow.state().lastAction, null);
    assert.equal(staleFlow.state().busy, false);
});
