import type { BillingContact, BillingPeriodView, BuyerCommerceTransaction, BuyerOrderSummary, BuyerSubscriptionSummary, BrowserCheckoutAction, ChannelOption, CheckoutAction, CheckoutConfirmation, CheckoutCreateResult, CheckoutLink,
    CheckoutSnapshot, PaddleCheckoutAction, PaddlePaymentAction,
    Money, OrderVerification, PaymentMode, Product, PurchaseQuote, SubscriptionView } from "@mosaic-base/commerce-contract";
import type { HttpClient } from "@mosaic-base/shell";
import { CheckoutFlow, normalizeCheckoutStart, type CheckoutExecutionAdapter, type CheckoutStartRequest } from "./checkout-flow";

export type {
    BuyerOrderSummary,
    CheckoutChannelOption,
    CheckoutCreateResult,
    CheckoutErrorCode,
    CheckoutExecutionMode,
    CheckoutHandoff,
    CheckoutKind,
    CheckoutLink,
    CheckoutOperation,
    CheckoutOrderSummary,
    CheckoutPayAction,
    CheckoutPayPreference,
    CheckoutPayResult,
    CheckoutPaymentSummary,
    CheckoutPhase,
    CheckoutQuoteView,
    CheckoutReference,
    CheckoutSnapshot,
    CheckoutStartInput,
    CheckoutUnavailableReason,
    RestrictedCheckoutReceipt,
} from "@mosaic-base/commerce-contract";
export { isRestrictedCheckout } from "@mosaic-base/commerce-contract";
export {
    CheckoutFlow,
    createCheckoutStorage,
    validateCheckoutPayAction,
    type CheckoutAdapterExecutionResult,
    type CheckoutExecutionAdapter,
    type CheckoutExecutionContext,
    type CheckoutFlowHandoffOptions,
    type CheckoutFlowPayOptions,
    type CheckoutFlowState,
    type CheckoutStartRequest,
    type CheckoutStorage,
    type CheckoutValidationTarget,
    type KeyValueStorage,
    type StoredCheckoutIntent,
} from "./checkout-flow";

export type BuyerProduct = Pick<Product, "productCode" | "name" | "purchaseType" | "billingInterval" | "subscriptionGroup" | "extensions" | "description" | "locale"> & {
    categoryKey?: string;
    presentation?: {
        data: Record<string, string | number | boolean>;
        rich?: Record<string, { kind: "richText"; html: string } | { kind: "gallery"; images: { url: string; mimeType: string; name: string }[] }>;
        fieldLocales: Record<string, string>;
        labels?: Record<string, string>;
    };
    channels: Pick<ChannelOption, "bindingId" | "priceOptionId" | "billingInterval" | "label" | "mode" | "price" | "displayPrice" |
        "checkoutPrice" | "demoBilling">[];
};
export type BuyerQuote = Omit<PurchaseQuote, "providerCode">;
export interface BuyerQuoteInput {
    bindingId: string;
    priceOptionId?: string;
    locale?: string;
    /** Requested currency. The server checks availability for the selected channel. */
    currency?: string;
    /** Billing details collected or resolved by the storefront. */
    billing?: BillingContact;
    /** Use the service's test billing details on an eligible sandbox channel. */
    demoBilling?: boolean;
}
export type BuyerPeriod = Omit<BillingPeriodView, "externalTransactionId">;
export type BuyerSubscription = Pick<SubscriptionView,
    "subscriptionId" | "status" | "nextChargeAt" | "cancelEffectiveAt" | "paidThrough"> & { periods: BuyerPeriod[] };
export type BuyerOrder = Money & Pick<OrderVerification,
    "orderNo" | "status" | "kind" | "paidAt" | "subscriptionId" | "verification" | "refunds" | "extensions"> & {
    product: Omit<BuyerProduct, "channels">;
    payment: { paymentId: string; mode: PaymentMode; status: "pending" | "failed" | "succeeded" } | null;
    quote: BuyerQuote | null;
    period: BuyerPeriod | null;
    delivery: "pending" | "handoff" | "delivered" | "failed" | null;
};

export type CommerceErrorCode = "sign_in" | "forbidden" | "not_found" | "quote_changed" | "unavailable" |
    "channel_unavailable" | "service_unavailable" |
    "revision_conflict" | "checkout_expired" |
    "subscription_group_occupied" | "conflict" | "invalid_request" | "checkout_unavailable" | "transport" | "session_changed";

export class CommerceError extends Error {
    constructor(readonly code: CommerceErrorCode, readonly status?: number) {
        super(code);
        this.name = "CommerceError";
    }
}

export interface CheckoutHost {
    readonly origin: string;
    browser?(action: BrowserCheckoutAction, onReturn: () => void): Promise<void>;
    redirect(url: URL): void;
    mock?(details: Money & { orderNo: string }, confirm: () => Promise<void>): Promise<void>;
}

export interface PaymentSession {
    readonly order: BuyerOrder;
    readonly canOpen: boolean;
    open(host: CheckoutHost, onReturn: () => void): Promise<void>;
}

export interface PurchaseIntent {
    quoteId: string;
    requestId: string;
}

/** Terms explicitly displayed when the buyer invokes a pay action. */
export type DisplayedPurchase = Money & Pick<BuyerQuote, "productCode" | "bindingId" | "priceOptionId" | "billingInterval" | "mode">;

export function matchesPurchaseQuote(quote: BuyerQuote, displayed: DisplayedPurchase, now = Date.now()): boolean {
    return quote.productCode === displayed.productCode && quote.bindingId === displayed.bindingId &&
        quote.priceOptionId === displayed.priceOptionId && (quote.billingInterval ?? null) === (displayed.billingInterval ?? null) &&
        quote.amountMinor === displayed.amountMinor && quote.currency === displayed.currency &&
        quote.mode === displayed.mode && Date.parse(quote.expiresAt) > now;
}

declare module "@mosaic-base/shell" {
    interface SdkRegistry {
        "mosaic.commerce.buyer": CommerceBuyerSdk;
        "commerce.buyer": CommerceBuyerSdk;
    }
}

type Transport = Pick<HttpClient, "get" | "post">;
type Envelope<T> = { code: number; data: T };
const slug = /^[a-z][a-z0-9-]{0,49}$/;

function buyerProduct(product: Omit<BuyerProduct, "channels">): Omit<BuyerProduct, "channels"> {
    const { productCode, name, purchaseType, billingInterval, subscriptionGroup, extensions, description, locale } = product;
    return { productCode, name, purchaseType, billingInterval, ...(subscriptionGroup && { subscriptionGroup }),
        ...(extensions && { extensions }), ...(description && { description }), ...(locale && { locale }) };
}

function buyerQuote(quote: PurchaseQuote): BuyerQuote {
    const { quoteId, productCode, bindingId, mode, expiresAt, amountMinor, currency, subtotalMinor, taxMinor, priceOptionId, display, billingInterval } = quote;
    return { quoteId, productCode, bindingId, mode, expiresAt, amountMinor, currency, subtotalMinor, taxMinor, billingInterval,
        ...(priceOptionId && { priceOptionId }), ...(display && { display }) };
}

function buyerPeriod(period: BillingPeriodView): BuyerPeriod {
    const { periodId, subscriptionId, orderNo, startsAt, endsAt, paidAt } = period;
    return { periodId, subscriptionId, orderNo, startsAt, endsAt, paidAt };
}

function buyerOrder(order: OrderVerification): BuyerOrder {
    const { orderNo, status, kind, paidAt, verification, amountMinor, currency, fulfillment, payment, quote, period,
        subscriptionId, refunds, extensions } = order;
    const delivery = fulfillment?.status === "succeeded" ? "delivered" :
        fulfillment?.status === "failed" ? "failed" : fulfillment && order.product.fulfillmentServiceKey ? "handoff" :
            fulfillment ? "pending" : null;
    return {
        orderNo, status, kind, paidAt, verification, amountMinor, currency, subscriptionId, delivery, refunds, ...(extensions && { extensions }),
        product: buyerProduct(order.product), quote: quote ? buyerQuote(quote) : null, period: period ? buyerPeriod(period) : null,
        payment: payment ? { paymentId: payment.paymentId, mode: payment.mode, status: payment.status } : null,
    };
}

function serviceError(status: number | undefined, reason?: string): CommerceError {
    if (reason === "subscription_group_occupied") return new CommerceError("subscription_group_occupied", status);
    if (reason === "quote_changed") return new CommerceError("quote_changed", status);
    if (reason === "revision_conflict") return new CommerceError("revision_conflict", status);
    if (reason === "checkout_expired") return new CommerceError("checkout_expired", status);
    if (reason === "checkout_unavailable") return new CommerceError("checkout_unavailable", status);
    if (reason === "channel_unavailable") return new CommerceError("channel_unavailable", status);
    if (status === 401) return new CommerceError("sign_in", status);
    if (status === 403) return new CommerceError("forbidden", status);
    if (status === 404) return new CommerceError("not_found", status);
    if (status === 409) return new CommerceError("conflict", status);
    if (status === 429 || status === 503) return new CommerceError("service_unavailable", status);
    return new CommerceError(status && status < 500 ? "invalid_request" : "transport", status);
}

function checkedRedirect(raw: string, origin: string | undefined, current?: string) {
    let url: URL;
    try { url = new URL(raw); } catch { throw new CommerceError("checkout_unavailable"); }
    const loopback = url.origin === current && url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
    if ((origin !== undefined && url.origin !== origin) || url.username || url.password || (url.protocol !== "https:" && !loopback))
        throw new CommerceError("checkout_unavailable");
    return url;
}

export class CommerceBuyerSdk {
    private readonly root: string;
    private readonly v2Root: string;
    private readonly appKey: string;
    private readonly lifetime = new AbortController();

    constructor(private readonly http: Transport, appKey: string, signal?: AbortSignal) {
        if (!slug.test(appKey)) throw new CommerceError("invalid_request");
        this.appKey = appKey;
        this.root = `/commerce/v1/apps/${appKey}`;
        this.v2Root = `/commerce/v2/apps/${appKey}/checkouts`;
        this.signal = signal ? AbortSignal.any([signal, this.lifetime.signal]) : this.lifetime.signal;
    }

    private readonly signal: AbortSignal;

    dispose() {
        this.lifetime.abort();
    }

    async checkout(input: CheckoutStartRequest): Promise<CheckoutFlow> {
        const payload = normalizeCheckoutStart(input);
        const result = await this.requestAt<CheckoutCreateResult>(this.v2Root, "", payload);
        return new CheckoutFlow({
            request: (path, body) => this.requestAt(this.v2Root, path, body),
            signal: this.signal,
        }, result);
    }

    async resumeCheckout(checkoutId: string): Promise<CheckoutFlow> {
        if (!/^[a-fA-F0-9]{8}-(?:[a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12}$/.test(checkoutId)) {
            throw new CommerceError("invalid_request");
        }
        const snap = await this.requestAt<CheckoutSnapshot>(this.v2Root, `/${encodeURIComponent(checkoutId)}`);
        return new CheckoutFlow({
            request: (path, body) => this.requestAt(this.v2Root, path, body),
            signal: this.signal,
        }, snap);
    }

    private request<T>(path: string, body?: object): Promise<T> {
        return this.requestAt<T>(this.root, path, body);
    }

    private async requestAt<T>(base: string, path: string, body?: object): Promise<T> {
        try {
            this.signal.throwIfAborted();
            const url = base + path;
            const options = { signal: this.signal };
            const result = body === undefined ? await this.http.get<Envelope<T>>(url, options) :
                await this.http.post<Envelope<T>>(url, body, options);
            this.signal.throwIfAborted();
            if (result?.code !== 200 || result.data == null) throw serviceError(result?.code);
            return result.data;
        } catch (error) {
            if (this.signal.aborted) throw new CommerceError("session_changed");
            if (error instanceof CommerceError) throw error;
            const failure = error as { status?: number; data?: { data?: { reason?: string } } } | null;
            throw serviceError(failure?.status, failure?.data?.data?.reason);
        }
    }

    async listProducts(subscriptionGroup?: string, locale?: string, categoryKey?: string, options?: { summary?: boolean; productCode?: string }): Promise<BuyerProduct[]> {
        const query = new URLSearchParams(this.groupQuery(subscriptionGroup));
        if (locale) query.set("locale", locale);
        if (categoryKey) query.set("categoryKey", categoryKey);
        if (options?.summary) query.set("view", "summary");
        if (options?.productCode) query.set("productCode", options.productCode);
        const { items } = await this.request<{ items: (Product & Pick<BuyerProduct, "categoryKey" | "presentation"> & { channels: ChannelOption[] })[] }>(
            "/products" + (query.size ? "?" + query : ""));
        return items.map(product => ({ ...buyerProduct(product),
            ...(product.categoryKey && { categoryKey: product.categoryKey }),
            ...(product.presentation && { presentation: product.presentation }),
            channels: product.channels.map(({ bindingId, label, mode, price, displayPrice, checkoutPrice, demoBilling, priceOptionId, billingInterval }) => ({
                bindingId, label, mode, price, billingInterval, ...(priceOptionId && { priceOptionId }), ...(displayPrice && { displayPrice }),
                ...(checkoutPrice && { checkoutPrice }), ...(demoBilling !== undefined && { demoBilling }),
            })) }));
    }

    async getProduct(productCode: string, locale?: string): Promise<BuyerProduct | null> {
        const [product] = await this.listProducts(undefined, locale, undefined, { productCode });
        return product ?? null;
    }

    async quote(productCode: string, input: BuyerQuoteInput): Promise<BuyerQuote> {
        return buyerQuote(await this.request<PurchaseQuote>(`/products/${encodeURIComponent(productCode)}/quotes`, input));
    }

    /** Choose a channel and confirm the price on the hosted checkout page. */
    async createCheckout(input: { productCode: string; requestId: string }): Promise<CheckoutLink> {
        const link = await this.request<CheckoutLink>("/checkouts", input);
        if (!link || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(link.sessionId) || !(Date.parse(link.expiresAt) > Date.now()))
            throw new CommerceError("checkout_unavailable");
        const url = checkedRedirect(link.url, undefined, globalThis.location?.origin);
        if (url.search || url.hash || !url.pathname.endsWith("/" + link.sessionId)) throw new CommerceError("checkout_unavailable");
        return { sessionId: link.sessionId, url: url.href, expiresAt: link.expiresAt };
    }

    async createOrder({ quoteId, requestId }: PurchaseIntent): Promise<BuyerOrder> {
        return buyerOrder(await this.request<OrderVerification>("/orders", { quoteId, requestId }));
    }

    async getTransaction(quoteId: string): Promise<BuyerCommerceTransaction> {
        return this.request<BuyerCommerceTransaction>(`/transactions/${encodeURIComponent(quoteId)}`);
    }

    async confirmTransaction(quoteId: string): Promise<BuyerOrder> {
        const draft = await this.getTransaction(quoteId);
        if (draft.quoteId !== quoteId) throw new CommerceError("invalid_request");
        return this.createOrder({ quoteId, requestId: `transaction:${quoteId}` });
    }

    async getOrder(orderNo: string): Promise<BuyerOrder> {
        return buyerOrder(await this.request<OrderVerification>(this.orderPath(orderNo)));
    }

    async listOrders(input: { cursor?: string; limit?: number } = {}): Promise<{ items: BuyerOrderSummary[]; nextCursor: string | null }> {
        const query = new URLSearchParams();
        if (input.cursor !== undefined) query.set("cursor", input.cursor);
        if (input.limit !== undefined) query.set("limit", String(input.limit));
        return this.request("/orders" + (query.size ? "?" + query : ""));
    }

    async listProductCategories(): Promise<{ categoryKey: string; name: string; sortOrder: number }[]> {
        return (await this.request<{ items: { categoryKey: string; name: string; sortOrder: number }[] }>("/product-categories")).items;
    }

    async listSubscriptionGroups(): Promise<{ subscriptionGroup: string }[]> {
        return (await this.request<{ items: { subscriptionGroup: string }[] }>("/subscription-groups")).items;
    }

    async listSubscriptions(subscriptionGroup?: string): Promise<BuyerSubscriptionSummary[]> {
        return (await this.request<{ items: BuyerSubscriptionSummary[] }>(
            "/subscriptions" + this.groupQuery(subscriptionGroup))).items;
    }

    private groupQuery(subscriptionGroup?: string): string {
        return subscriptionGroup === undefined ? "" : "?" + new URLSearchParams({ subscriptionGroup });
    }

    async cancelSubscription(subscriptionId: string): Promise<BuyerSubscription> {
        return this.subscriptionView(await this.request<SubscriptionView>(
            `/subscriptions/${encodeURIComponent(subscriptionId)}/cancel`, {}));
    }

    async getSubscription(subscriptionId: string): Promise<BuyerSubscription> {
        const view = await this.request<SubscriptionView>(`/subscriptions/${encodeURIComponent(subscriptionId)}`);
        return this.subscriptionView(view);
    }

    private subscriptionView(view: SubscriptionView): BuyerSubscription {
        const { status, nextChargeAt, cancelEffectiveAt, paidThrough, periods } = view;
        return { subscriptionId: view.subscriptionId, status, nextChargeAt, cancelEffectiveAt, paidThrough, periods: periods.map(buyerPeriod) };
    }

    async startPayment(orderNo: string, retryOf?: string): Promise<PaymentSession> {
        const path = this.orderPath(orderNo);
        const prior = await this.request<OrderVerification>(path);
        if (prior.status === "paid") return this.paymentSession(prior);
        const result = await this.request<CheckoutConfirmation>(path + "/pay", retryOf ? { retryOf } : {});
        if (result.orderNo !== prior.orderNo || result.appKey !== prior.appKey) throw new CommerceError("checkout_unavailable");
        return this.paymentSession(result);
    }

    /** Opens a validated v1 Paddle payment action (e.g. subscription initial payment) through the browser execution adapter. */
    async openPaddleOrderPayment(
        orderNo: string,
        paymentId: string,
        host: CheckoutExecutionAdapter,
        onReturn: () => void,
    ): Promise<void> {
        const order = await this.getOrder(orderNo);
        const raw = await this.request<PaddleCheckoutAction>(
            `${this.orderPath(orderNo)}/payments/${encodeURIComponent(paymentId)}/paddle-checkout`,
            {},
        );
        if (!raw || raw.type !== "paddle" || !order.payment || order.payment.paymentId !== paymentId) {
            throw new CommerceError("checkout_unavailable");
        }
        const expiresAt = raw.expiresAt ?? order.quote?.expiresAt ?? new Date(Date.now() + 60_000).toISOString();
        const checkoutId = raw.checkoutId ?? orderNo;
        const action: PaddlePaymentAction = {
            type: "paddle",
            checkoutId,
            orderNo,
            paymentId,
            expiresAt,
            origin: raw.origin,
            transactionId: raw.transactionId,
            clientToken: raw.clientToken,
            mode: raw.mode,
        };
        const snapshot: CheckoutSnapshot = {
            checkoutId,
            revision: 1,
            expiresAt,
            allowedOperations: ["pay", "refresh"],
            appKey: this.appKey,
            kind: "order",
            phase: "awaitingBuyer",
            expired: false,
            productCode: order.product.productCode,
            name: order.product.name,
            order: {
                orderNo: order.orderNo,
                status: order.status,
                verification: order.verification ?? "pending",
                paidAt: order.paidAt,
                amountMinor: order.amountMinor,
                currency: order.currency,
                payment: {
                    paymentId: order.payment.paymentId,
                    mode: order.payment.mode,
                    status: order.payment.status,
                    amountMinor: order.amountMinor,
                    currency: order.currency,
                },
            },
        };
        await host.execute(action, { checkoutId: snapshot.checkoutId, snapshot, signal: this.signal, onReturn });
    }

    private paymentSession(result: CheckoutConfirmation): PaymentSession {
        const action = result.checkout;
        return {
            order: buyerOrder(result), canOpen: Boolean(action),
            open: (host, onReturn) => this.openCheckout(result, action, host, onReturn),
        };
    }

    private async openCheckout(order: CheckoutConfirmation, action: CheckoutAction | undefined, host: CheckoutHost, onReturn: () => void) {
        if (this.signal.aborted) throw new CommerceError("session_changed");
        if (!action) return;
        const payment = order.payment;
        if (order.status !== "pending" || payment?.status !== "pending" || action.type === "paddle" ||
            action.paymentId !== payment.paymentId || !(Date.parse(action.expiresAt) > Date.now())) {
            throw new CommerceError("checkout_unavailable");
        }
        if (action.type === "browser-mf" && action.origin === host.origin && host.browser) {
            const binding = order.quote?.connection.capability;
            if (binding?.capabilityId !== action.capabilityId || binding.scope !== action.scope ||
                binding.contractMajor !== action.contractMajor) throw new CommerceError("checkout_unavailable");
            return host.browser(action, onReturn);
        }
        if (action.type === "redirect" && action.origin) {
            host.redirect(checkedRedirect(action.url, action.origin, host.origin));
            return;
        }
        if (action.type === "mock" && action.execution === "manual" && payment.mode === "mock" && host.mock) {
            const path = `${this.orderPath(order.orderNo)}/payments/${encodeURIComponent(payment.paymentId)}/checkout`;
            return host.mock({ orderNo: order.orderNo, amountMinor: order.amountMinor, currency: order.currency }, async () => {
                await this.request(path, {});
                onReturn();
            });
        }
        throw new CommerceError("checkout_unavailable");
    }

    private orderPath(orderNo: string) {
        return `/orders/${encodeURIComponent(orderNo)}`;
    }
}
