import {
    isRestrictedCheckout,
    type CheckoutConfirmInput,
    type CheckoutCreateResult,
    type CheckoutErrorCode,
    type CheckoutFinishInput,
    type CheckoutHandoff,
    type CheckoutHandoffInput,
    type CheckoutPayAction,
    type CheckoutPayInput,
    type CheckoutPayResult,
    type CheckoutQuoteInput,
    type CheckoutSnapshot,
    type CheckoutStartInput,
    type RestrictedCheckoutReceipt,
} from "@mosaic-base/commerce-contract";

const starts: CheckoutStartInput[] = [
    { kind: "product", productCode: "pro-pass", requestId: "req-1" },
    { kind: "draft", quoteId: "00000000-0000-4000-8000-000000000001" },
    { kind: "order", orderNo: "00000000-0000-4000-8000-000000000002" },
];

const preOrderHandoff: CheckoutHandoff = {
    type: "handoff",
    checkoutId: "00000000-0000-4000-8000-000000000003",
    revision: 1,
    url: "https://cms.example.com/checkout/00000000-0000-4000-8000-000000000003",
    origin: "https://cms.example.com",
    expiresAt: "2026-12-27T15:15:00.000Z",
};

const restrictedReceipt: RestrictedCheckoutReceipt = {
    restricted: true,
    checkoutId: preOrderHandoff.checkoutId,
    revision: 1,
    expiresAt: preOrderHandoff.expiresAt,
    allowedOperations: ["handoff"],
};

const readonlySnapshot: CheckoutSnapshot = {
    checkoutId: preOrderHandoff.checkoutId,
    revision: 2,
    expiresAt: preOrderHandoff.expiresAt,
    expired: false,
    appKey: "demo",
    kind: "product",
    phase: "quoted",
    productCode: "pro-pass",
    name: "Pro Pass",
    allowedOperations: ["quote", "confirm", "handoff", "refresh"],
    channels: [
        {
            bindingId: "binding-1",
            mode: "sandbox",
            price: null,
            available: false,
            unavailableReason: "no_execution_path",
        },
    ],
    quote: {
        quoteId: "00000000-0000-4000-8000-000000000004",
        bindingId: "binding-1",
        mode: "sandbox",
        amountMinor: 700,
        subtotalMinor: 700,
        taxMinor: 0,
        currency: "USD",
        expiresAt: "2026-12-27T15:05:00.000Z",
    },
    order: null,
};

export function consumeCreateResult(result: CheckoutCreateResult): string {
    if (isRestrictedCheckout(result)) {
        // @ts-expect-error Restricted receipt must not expose order details
        void result.order;
        return result.checkoutId;
    }
    // @ts-expect-error Read-only snapshot must never carry executable payment actions
    void result.action;
    return `${result.appKey}:${result.phase}`;
}

export function verifyActions(payResult: CheckoutPayResult): string {
    const action: CheckoutPayAction | null = payResult.action;
    if (!action) return payResult.snapshot.phase;
    switch (action.type) {
        case "handoff":
            return action.url;
        case "redirect":
            return `${action.paymentId}:${action.url}`;
        case "paddle":
            return `${action.checkoutId}:${action.orderNo}:${action.paymentId}:${action.transactionId}`;
        case "browser-mf":
            return `${action.capabilityId}@${action.contractMajor}:${action.paymentId}`;
        case "mock":
            return `${action.paymentId}:${action.execution}`;
    }
}

const quoteInput: CheckoutQuoteInput = { expectedRevision: 1, bindingId: "binding-1", currency: "USD" };
const confirmInput: CheckoutConfirmInput = { expectedRevision: 2, quoteId: readonlySnapshot.quote!.quoteId };
const handoffInput: CheckoutHandoffInput = { expectedRevision: 1 };
const payInput: CheckoutPayInput = { expectedRevision: 3, preference: "auto" };
const finishInput: CheckoutFinishInput = { expectedRevision: 4, paymentId: "00000000-0000-4000-8000-000000000005" };
const errorCodes: CheckoutErrorCode[] = ["sign_in", "forbidden", "not_found", "revision_conflict", "quote_changed", "checkout_expired", "channel_unavailable", "checkout_unavailable"];

// @ts-expect-error Handoff must never carry supplier transaction fields
const invalidHandoff: CheckoutHandoff = { ...preOrderHandoff, transactionId: "txn_123" };

// @ts-expect-error Bound Paddle action must include checkoutId, orderNo, paymentId, expiresAt
const invalidPaddle: CheckoutPayAction = { type: "paddle", transactionId: "txn_1", clientToken: "test_1", mode: "sandbox", origin: "https://cms.example.com" };

void [starts, restrictedReceipt, readonlySnapshot, quoteInput, confirmInput, handoffInput, payInput, finishInput, errorCodes, invalidHandoff, invalidPaddle];
