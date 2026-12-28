import type { BillingContact, CheckoutChannelOption, CheckoutSnapshot } from "@mosaic-base/commerce-contract";
import {
    CommerceBuyerSdk,
    createCheckoutStorage,
    type CheckoutFlow,
    type CheckoutFlowState,
    type KeyValueStorage,
} from "@mosaic-base/commerce-web-sdk";
import {
    createCheckoutBrowserAdapter,
    type CheckoutBrowserAdapterOptions,
} from "@mosaic-base/commerce-web-sdk/browser";

export interface CustomCheckoutPageOptions {
    root: HTMLElement;
    sdk: CommerceBuyerSdk;
    productCode: string;
    appKey: string;
    realmKey: string;
    userId: string;
    locale?: string;
    currency?: string;
    billing?: BillingContact;
    storage?: KeyValueStorage;
    hostOptions?: Omit<CheckoutBrowserAdapterOptions, "onManualMock">;
}

export interface MountedCustomCheckoutPage {
    readonly flow: CheckoutFlow;
    dispose(): void;
}

function formatMoney(amountMinor: number, currency: string, locale: string): string {
    const formatter = new Intl.NumberFormat(locale, { style: "currency", currency });
    const fractionDigits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
    return formatter.format(amountMinor / (10 ** fractionDigits));
}

function channelKey(channel: Pick<CheckoutChannelOption, "bindingId" | "priceOptionId">): string {
    return channel.priceOptionId ? `${channel.bindingId}:${channel.priceOptionId}` : channel.bindingId;
}

function isTerminalOrReusableExpired(snap: CheckoutSnapshot | null): boolean {
    if (!snap) return false;
    if (snap.phase === "paid") return true;
    const sessionExpired = Boolean(snap.expired) || (Boolean(snap.expiresAt) && Date.parse(snap.expiresAt) <= Date.now());
    const quoteExpired = Boolean(snap.quote?.expiresAt) && Date.parse(snap.quote.expiresAt) <= Date.now();
    if (!snap.order) return sessionExpired;
    if (snap.phase === "payable" || snap.phase === "failed") {
        return sessionExpired || quoteExpired;
    }
    return false;
}

/**
 * Pure public-SDK custom checkout page example.
 * Uses only @mosaic-base/commerce-web-sdk and @mosaic-base/commerce-web-sdk/browser without
 * default UI panels, React, or provider-specific packages.
 */
export async function mountCustomCheckoutPage(options: CustomCheckoutPageOptions): Promise<MountedCustomCheckoutPage> {
    const locale = options.locale ?? "en-US";
    const storage = createCheckoutStorage(options.storage ?? (typeof sessionStorage !== "undefined" ? sessionStorage : null), {
        appKey: options.appKey,
        realmKey: options.realmKey,
        userId: options.userId,
    });

    let flow: CheckoutFlow | null = null;
    let reuseRequestId: string | null = null;
    const saved = storage.read();
    if (saved && saved.productCode === options.productCode && saved.checkoutId) {
        try {
            const resumed = await options.sdk.resumeCheckout(saved.checkoutId);
            const snap = resumed.snapshot();
            if (isTerminalOrReusableExpired(snap)) {
                resumed.dispose();
                storage.clear();
            } else {
                flow = resumed;
            }
        } catch (error) {
            const code = (error as { code?: string } | null)?.code;
            if (code === "not_found" || code === "checkout_expired" || code === "forbidden") {
                storage.clear();
                if (code === "forbidden") {
                    reuseRequestId = saved.requestId;
                }
            } else {
                throw error;
            }
        }
    } else if (saved && saved.productCode === options.productCode) {
        reuseRequestId = saved.requestId;
    }
    if (!flow) {
        const newRequestId = () => (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
            ? crypto.randomUUID()
            : `custom-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
        let requestId = reuseRequestId ?? newRequestId();
        storage.save({ productCode: options.productCode, requestId });
        flow = await options.sdk.checkout({ kind: "product", productCode: options.productCode, requestId });
        const createdState = flow.state();
        if ((createdState.restricted && Date.parse(createdState.expiresAt) <= Date.now()) ||
            isTerminalOrReusableExpired(createdState.snapshot)) {
            flow.dispose();
            storage.clear();
            requestId = newRequestId();
            storage.save({ productCode: options.productCode, requestId });
            flow = await options.sdk.checkout({ kind: "product", productCode: options.productCode, requestId });
        }
        storage.save({ checkoutId: flow.checkoutId, productCode: options.productCode, requestId });
    }

    let manualMock: { complete: () => Promise<CheckoutSnapshot>; cancel: () => Promise<CheckoutSnapshot> } | null = null;
    let selectedChannelKey = "";
    let editingBilling = false;
    let billingDraft: BillingContact | undefined = options.billing;
    const providerRegion = document.createElement("div");
    providerRegion.dataset.role = "provider-region";
    const contentRoot = document.createElement("div");
    contentRoot.dataset.role = "checkout-content";
    options.root.replaceChildren(contentRoot, providerRegion);

    const host = createCheckoutBrowserAdapter({
        ...options.hostOptions,
        container: options.hostOptions?.container ?? providerRegion,
        language: locale,
        onManualMock: api => {
            manualMock = { complete: api.complete, cancel: api.cancel };
            render(flow!.state());
        },
    });

    function canAutoQuote(channel: CheckoutChannelOption): boolean {
        return Boolean(channel.price || channel.demoBilling || options.billing);
    }

    async function requestQuote(channel: CheckoutChannelOption, billing?: BillingContact) {
        manualMock = null;
        if (billing) billingDraft = billing;
        editingBilling = false;
        const activeBilling = billing ?? billingDraft;
        await flow!.quote({
            bindingId: channel.bindingId,
            ...(channel.priceOptionId ? { priceOptionId: channel.priceOptionId } : {}),
            locale,
            ...(options.currency ? { currency: options.currency } : {}),
            ...(activeBilling ? { billing: activeBilling } : {}),
            ...(channel.demoBilling && !activeBilling ? { demoBilling: true } : {}),
        });
    }

    function render(state: CheckoutFlowState) {
        const section = document.createElement("section");
        section.dataset.checkoutId = state.checkoutId;
        section.dataset.phase = state.snapshot?.phase ?? "restricted";

        const heading = document.createElement("h1");
        heading.textContent = state.snapshot?.name || options.productCode;
        section.append(heading);

        if (state.restricted) {
            if (state.allowedOperations.includes("handoff")) {
                const handoffBtn = document.createElement("button");
                handoffBtn.type = "button";
                handoffBtn.disabled = state.busy;
                handoffBtn.textContent = "Continue on secure checkout";
                handoffBtn.onclick = () => { void flow!.handoff({ host }).catch(() => {}); };
                section.append(handoffBtn);
            }
        }

        const snap = state.snapshot;
        if (snap) {
            if (snap.phase === "paid" || snap.phase === "failed" || snap.phase === "review") {
                manualMock = null;
            }
            const channels = snap.channels ?? [];
            const available = channels.filter(item => item.available !== false);
            if (!snap.order && available.length > 0) {
                if (!selectedChannelKey || !available.some(item => channelKey(item) === selectedChannelKey)) {
                    const quotedKey = snap.quote ? channelKey(snap.quote) : "";
                    selectedChannelKey = quotedKey && available.some(item => channelKey(item) === quotedKey)
                        ? quotedKey
                        : channelKey(available[0]);
                }
                if (channels.length > 1) {
                    const select = document.createElement("select");
                    select.setAttribute("aria-label", "Payment option");
                    select.disabled = state.busy;
                    for (const item of channels) {
                        const opt = document.createElement("option");
                        opt.value = channelKey(item);
                        opt.textContent = item.label || item.bindingId;
                        opt.disabled = item.available === false;
                        opt.selected = opt.value === selectedChannelKey;
                        select.append(opt);
                    }
                    select.onchange = () => {
                        selectedChannelKey = select.value;
                        const chosen = available.find(item => channelKey(item) === selectedChannelKey);
                        if (!chosen) return;
                        if (canAutoQuote(chosen)) {
                            editingBilling = false;
                            void requestQuote(chosen).catch(() => {});
                        } else {
                            editingBilling = true;
                            render(flow!.state());
                        }
                    };
                    section.append(select);
                }
            }

            const selectedChannel = available.find(item => channelKey(item) === selectedChannelKey) ?? available[0] ?? null;
            const quoteMatchesSelection = Boolean(snap.quote && (snap.order || !selectedChannel || channelKey(snap.quote) === selectedChannelKey));

            if (snap.quote && quoteMatchesSelection) {
                const summary = document.createElement("dl");
                summary.dataset.role = "quote-summary";
                summary.innerHTML =
                    `<div><dt>Subtotal</dt><dd data-field="subtotal">${formatMoney(snap.quote.subtotalMinor, snap.quote.currency, locale)}</dd></div>` +
                    `<div><dt>Tax</dt><dd data-field="tax">${formatMoney(snap.quote.taxMinor, snap.quote.currency, locale)}</dd></div>` +
                    `<div><dt>Total</dt><dd data-field="total">${formatMoney(snap.quote.amountMinor, snap.quote.currency, locale)} ${snap.quote.currency}</dd></div>`;
                section.append(summary);
            }

            if (snap.order) {
                const orderLine = document.createElement("p");
                orderLine.dataset.role = "order-status";
                orderLine.textContent = `Order ${snap.order.orderNo}: ${snap.phase} (${formatMoney(snap.order.amountMinor, snap.order.currency, locale)} ${snap.order.currency})`;
                section.append(orderLine);
            }

            if (!snap.order && snap.quote && quoteMatchesSelection && !editingBilling && state.allowedOperations.includes("confirm")) {
                const confirmBtn = document.createElement("button");
                confirmBtn.type = "button";
                confirmBtn.dataset.action = "confirm";
                confirmBtn.textContent = "Confirm purchase";
                confirmBtn.disabled = state.busy;
                confirmBtn.onclick = () => {
                    void flow!.confirm(snap.quote!.quoteId).then(async confirmed => {
                        if (confirmed.order?.status === "pending" && confirmed.allowedOperations.includes("pay")) {
                            await flow!.pay({ host, preference: "auto" });
                            return;
                        }
                        if (confirmed.order?.status === "pending" && confirmed.allowedOperations.includes("handoff")) {
                            await flow!.handoff({ host });
                        }
                    }).catch(() => {});
                };
                section.append(confirmBtn);
                if (selectedChannel && state.allowedOperations.includes("quote")) {
                    const requoteBtn = document.createElement("button");
                    requoteBtn.type = "button";
                    requoteBtn.dataset.action = "update-quote";
                    requoteBtn.textContent = "Update quote";
                    requoteBtn.disabled = state.busy;
                    requoteBtn.onclick = () => {
                        if (canAutoQuote(selectedChannel)) {
                            void requestQuote(selectedChannel).catch(() => {});
                        } else {
                            editingBilling = true;
                            render(flow!.state());
                        }
                    };
                    section.append(requoteBtn);
                }
            }

            if (!snap.order && selectedChannel && state.allowedOperations.includes("quote") &&
                (!quoteMatchesSelection || editingBilling) && (!canAutoQuote(selectedChannel) || editingBilling)) {
                const form = document.createElement("form");
                form.dataset.role = "billing-form";
                const emailInput = document.createElement("input");
                emailInput.type = "email";
                emailInput.name = "email";
                emailInput.required = true;
                emailInput.placeholder = "Billing email";
                emailInput.value = billingDraft?.email ?? "";
                const countryInput = document.createElement("input");
                countryInput.type = "text";
                countryInput.name = "countryCode";
                countryInput.required = true;
                countryInput.maxLength = 2;
                countryInput.placeholder = "Country (e.g. US)";
                countryInput.value = billingDraft?.countryCode ?? "";
                const postalInput = document.createElement("input");
                postalInput.type = "text";
                postalInput.name = "postalCode";
                postalInput.placeholder = "Postal code";
                postalInput.value = billingDraft?.postalCode ?? "";
                const submitBtn = document.createElement("button");
                submitBtn.type = "submit";
                submitBtn.dataset.action = "submit-quote";
                submitBtn.textContent = "Get quote";
                submitBtn.disabled = state.busy;
                form.onsubmit = event => {
                    event.preventDefault();
                    const billing: BillingContact = {
                        email: emailInput.value.trim(),
                        countryCode: countryInput.value.trim().toUpperCase(),
                        ...(postalInput.value.trim() ? { postalCode: postalInput.value.trim() } : {}),
                    };
                    void requestQuote(selectedChannel, billing).catch(() => {});
                };
                form.append(emailInput, countryInput, postalInput, submitBtn);
                section.append(form);
            }

            if (!snap.order && !snap.expired && !state.allowedOperations.includes("quote") &&
                !state.allowedOperations.includes("confirm") && state.allowedOperations.includes("handoff")) {
                const handoffBtn = document.createElement("button");
                handoffBtn.type = "button";
                handoffBtn.dataset.action = "handoff";
                handoffBtn.textContent = "Continue on secure checkout";
                handoffBtn.disabled = state.busy;
                handoffBtn.onclick = () => { void flow!.handoff({ host }).catch(() => {}); };
                section.append(handoffBtn);
                if (state.allowedOperations.includes("refresh")) {
                    const refreshBtn = document.createElement("button");
                    refreshBtn.type = "button";
                    refreshBtn.dataset.action = "refresh";
                    refreshBtn.textContent = "Refresh status";
                    refreshBtn.disabled = state.busy;
                    refreshBtn.onclick = () => { void flow!.refresh().catch(() => {}); };
                    section.append(refreshBtn);
                }
            }

            if (snap.order && snap.phase !== "paid") {
                if (manualMock) {
                    const completeBtn = document.createElement("button");
                    completeBtn.type = "button";
                    completeBtn.dataset.action = "complete-mock";
                    completeBtn.textContent = "Simulate payment";
                    completeBtn.disabled = state.busy;
                    completeBtn.onclick = () => {
                        void manualMock!.complete().then(next => {
                            manualMock = null;
                            if (next.phase === "paid") storage.clear();
                        }).catch(() => {});
                    };
                    const cancelBtn = document.createElement("button");
                    cancelBtn.type = "button";
                    cancelBtn.dataset.action = "cancel-mock";
                    cancelBtn.textContent = "Cancel payment";
                    cancelBtn.disabled = state.busy;
                    cancelBtn.onclick = () => {
                        void manualMock!.cancel().then(() => { manualMock = null; }).catch(() => {});
                    };
                    section.append(completeBtn, cancelBtn);
                } else if (state.allowedOperations.includes("pay") || state.allowedOperations.includes("retry")) {
                    const payBtn = document.createElement("button");
                    payBtn.type = "button";
                    payBtn.dataset.action = "pay";
                    payBtn.textContent = snap.phase === "failed" ? "Retry payment" : "Continue payment";
                    payBtn.disabled = state.busy;
                    payBtn.onclick = () => {
                        const retryOf = snap.phase === "failed" ? snap.order?.payment?.paymentId : undefined;
                        void flow!.pay({ host, preference: "auto", ...(retryOf ? { retryOf } : {}) }).catch(() => {});
                    };
                    section.append(payBtn);
                } else if (state.allowedOperations.includes("handoff")) {
                    const handoffBtn = document.createElement("button");
                    handoffBtn.type = "button";
                    handoffBtn.dataset.action = "handoff";
                    handoffBtn.textContent = "Continue on secure checkout";
                    handoffBtn.disabled = state.busy;
                    handoffBtn.onclick = () => { void flow!.handoff({ host }).catch(() => {}); };
                    section.append(handoffBtn);
                }
                if (!manualMock && state.allowedOperations.includes("cancel") && snap.order.payment?.paymentId) {
                    const cancelBtn = document.createElement("button");
                    cancelBtn.type = "button";
                    cancelBtn.dataset.action = "cancel-payment";
                    cancelBtn.textContent = "Cancel payment";
                    cancelBtn.disabled = state.busy;
                    cancelBtn.onclick = () => { void flow!.cancel(snap.order!.payment!.paymentId).catch(() => {}); };
                    section.append(cancelBtn);
                }
                const refreshBtn = document.createElement("button");
                refreshBtn.type = "button";
                refreshBtn.dataset.action = "refresh";
                refreshBtn.textContent = "Refresh status";
                refreshBtn.disabled = state.busy;
                refreshBtn.onclick = () => { void flow!.refresh().catch(() => {}); };
                section.append(refreshBtn);
            }
            if (snap.phase === "paid") {
                storage.clear();
            }
        }

        if (state.handoffBlockedUrl) {
            const fallbackBtn = document.createElement("button");
            fallbackBtn.type = "button";
            fallbackBtn.dataset.action = "continue-same-tab";
            fallbackBtn.textContent = "Continue in this tab";
            fallbackBtn.disabled = state.busy;
            fallbackBtn.onclick = () => { flow!.continueHandoffInCurrentTab(); };
            section.append(fallbackBtn);
        }

        if (state.error) {
            const alert = document.createElement("p");
            alert.setAttribute("role", "alert");
            alert.textContent = state.error.code;
            section.append(alert);
        }

        contentRoot.replaceChildren(section);
    }

    const unsubscribe = flow.subscribe(render);
    render(flow.state());

    const initialSnap = flow.snapshot();
    if (initialSnap && !initialSnap.order && !initialSnap.quote && flow.state().allowedOperations.includes("quote")) {
        const first = (initialSnap.channels ?? []).find(item => item.available !== false);
        if (first) {
            selectedChannelKey = channelKey(first);
            if (canAutoQuote(first)) {
                try {
                    await requestQuote(first);
                } catch {
                    // Error state is already recorded on flow and rendered to the buyer; keep mount disposable.
                }
            } else {
                editingBilling = true;
                render(flow.state());
            }
        }
    }

    return {
        flow,
        dispose() {
            unsubscribe();
            host.dispose?.();
            flow?.dispose();
        },
    };
}
