import type { BillingContact, BillingPeriodView, BuyerCommerceTransaction, BuyerSubscriptionSummary, BrowserCheckoutAction, ChannelOption, CheckoutAction, CheckoutConfirmation,
    Money, OrderVerification, PaymentMode, Product, PurchaseQuote, SubscriptionView } from "@mosaic-base/commerce-contract";
import type { HttpClient } from "@mosaic-base/shell";

export type BuyerProduct = Pick<Product, "productCode" | "name" | "purchaseType" | "billingInterval" | "subscriptionGroup" | "extensions" | "description" | "locale"> & {
    categoryKey?: string;
    presentation?: {
        data: Record<string, string | number | boolean>;
        rich?: Record<string, { kind: "richText"; html: string } | { kind: "gallery"; images: { url: string; mimeType: string; name: string }[] }>;
        fieldLocales: Record<string, string>;
        labels?: Record<string, string>;
    };
    channels: Pick<ChannelOption, "bindingId" | "priceOptionId" | "billingInterval" | "label" | "mode" | "price" | "displayPrice">[];
};
export type BuyerQuote = Omit<PurchaseQuote, "providerCode">;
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

declare module "@mosaic-base/shell" {
    interface SdkRegistry {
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
    if (reason === "channel_unavailable") return new CommerceError("unavailable", status);
    if (status === 401) return new CommerceError("sign_in", status);
    if (status === 403) return new CommerceError("forbidden", status);
    if (status === 404) return new CommerceError("not_found", status);
    if (status === 409) return new CommerceError("conflict", status);
    if (status === 429 || status === 503) return new CommerceError("unavailable", status);
    return new CommerceError(status && status < 500 ? "invalid_request" : "transport", status);
}

export class CommerceBuyerSdk {
    private readonly root: string;
    private readonly lifetime = new AbortController();

    constructor(private readonly http: Transport, appKey: string, signal?: AbortSignal) {
        if (!slug.test(appKey)) throw new CommerceError("invalid_request");
        this.root = `/commerce/v1/apps/${appKey}`;
        this.signal = signal ? AbortSignal.any([signal, this.lifetime.signal]) : this.lifetime.signal;
    }

    private readonly signal: AbortSignal;

    dispose() {
        this.lifetime.abort();
    }

    private async request<T>(path: string, body?: object): Promise<T> {
        try {
            this.signal.throwIfAborted();
            const url = this.root + path;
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
            channels: product.channels.map(({ bindingId, label, mode, price, displayPrice, priceOptionId, billingInterval }) => ({
                bindingId, label, mode, price, billingInterval, ...(priceOptionId && { priceOptionId }), ...(displayPrice && { displayPrice }),
            })) }));
    }

    async getProduct(productCode: string, locale?: string): Promise<BuyerProduct | null> {
        const [product] = await this.listProducts(undefined, locale, undefined, { productCode });
        return product ?? null;
    }

    async quote(productCode: string, input: { bindingId: string; priceOptionId?: string; locale?: string; currency?: string; billing?: BillingContact }): Promise<BuyerQuote> {
        return buyerQuote(await this.request<PurchaseQuote>(`/products/${encodeURIComponent(productCode)}/quotes`, input));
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
        if (action.type === "redirect") {
            let url: URL;
            try { url = new URL(action.url); } catch { throw new CommerceError("checkout_unavailable"); }
            if (url.protocol === "https:" && url.origin === action.origin && !url.username && !url.password) {
                host.redirect(url);
                return;
            }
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
