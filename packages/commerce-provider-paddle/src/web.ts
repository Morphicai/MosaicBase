import type { CheckoutAction } from "@mosaic-base/commerce-contract";

interface PaddleCheckout {
    Environment: { set(environment: "sandbox"): void };
    Initialize(input: { token: string; eventCallback: (event: { name: string; data?: { transaction_id?: string } }) => void }): void;
    Checkout: { open(input: { transactionId: string; settings: { allowLogout: false; showAddDiscounts: false;
        allowDiscountRemoval: false; showAddTaxId: false } }): void };
}

export function openPaddleCheckout(paddle: PaddleCheckout, action: CheckoutAction, browserOrigin: string, onComplete: () => void) {
    if (action.type !== "paddle" || !/^txn_[a-z0-9]{26}$/.test(action.transactionId) ||
        !/^https:\/\//.test(browserOrigin) || action.origin !== browserOrigin ||
        !["sandbox", "live"].includes(action.mode) || !action.clientToken.startsWith(action.mode === "sandbox" ? "test_" : "live_")) {
        throw new TypeError("Invalid Paddle checkout context");
    }
    if (action.mode === "sandbox") paddle.Environment.set("sandbox");
    paddle.Initialize({ token: action.clientToken, eventCallback: event => {
        if (event.name === "checkout.completed" && event.data?.transaction_id === action.transactionId) onComplete();
    } });
    paddle.Checkout.open({ transactionId: action.transactionId, settings: {
        allowLogout: false, showAddDiscounts: false, allowDiscountRemoval: false, showAddTaxId: false,
    } });
}
