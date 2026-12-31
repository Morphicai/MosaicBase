import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { ConnectionRef, Page, ProviderCatalog, ProviderPrice, ProviderPricePreviewRequest, ProviderProduct, ProviderQuoteRequest,
    PaymentRequest, PaymentResult, ProviderSubscription, ProviderSubscriptionTransaction, QuoteAmounts, RefundEvidence, RefundRequest, SubscriptionBinding } from "@mosaic-base/commerce-contract";

type PaddlePeriod = { starts_at: string; ends_at: string };
type PaddleSubscription = {
    id: string; status: string; customer_id: string; currency_code: string; collection_mode: string;
    updated_at: string; first_billed_at: string | null; next_billed_at: string | null; canceled_at: string | null;
    current_billing_period: PaddlePeriod | null;
    billing_cycle: { interval: string; frequency: number };
    scheduled_change: { action: string; effective_at: string } | null;
    items: { price: { id: string; product_id: string }; quantity: number; recurring: boolean }[];
};
type PaddleTransaction = {
    id: string;
    status: string;
    currency_code: string;
    origin?: string;
    collection_mode?: string;
    customer_id?: string;
    address_id?: string;
    subscription_id?: string | null;
    billing_period?: PaddlePeriod | null;
    items?: { quantity: number; price: Pick<PaddlePrice, "id" | "product_id" | "unit_price" | "tax_mode"> }[];
    custom_data?: { mosaic?: { appId?: string; orderId?: string; attemptId?: string; connectionId?: string } };
    details?: { totals?: { grand_total: string; subtotal: string; tax: string; discount: string; credit: string }; line_items?: { id: string; price_id: string; quantity: number; product?: { id: string } }[] };
    payments?: { status: string; amount: string; payment_attempt_id: string; captured_at: string }[];
};
type PaddleAdjustment = {
    id: string; transaction_id: string; action: string; currency_code: string;
    reason: string; status: string; totals: { total: string };
};

type PaddleCustomer = { id: string; email: string; status: string; custom_data?: { mosaicBuyer?: string } };
type PaddleAddress = { id: string; customer_id: string; country_code: string; postal_code: string | null };
type PaddleMode = "sandbox" | "live";
type PaddleStatus = "active" | "archived";
type PaddleProduct = { id: string; name: string; status: PaddleStatus };
type PaddlePrice = {
    id: string; product_id: string; name: string | null; description: string; status: PaddleStatus;
    billing_cycle: { interval: string; frequency: number } | null; trial_period: object | null;
    unit_price: { amount: string; currency_code: string };
    tax_mode?: string;
};
type PaddlePreview = {
    currency_code: string;
    details: {
        totals: { subtotal: string; tax: string; total: string; grand_total: string; discount: string; credit: string; currency_code: string };
        line_items: { price_id: string; quantity: number; product: { id: string } }[];
    };
};
type Resource = "products" | "prices";
type Key = "pro" | "pri" | "txn" | "txnitm" | "adj" | "ctm" | "add" | "sub" | "ctkn" | "ntfset";
type ResponseData<T> = { data: T; meta?: { pagination?: { has_more: boolean; next: string | null } } };

export interface PaddleAccount {
    apiKey: string;
    sellerId: string;
}

export class PaddleProviderError extends Error {
    constructor(readonly kind: "configuration" | "missing" | "invalid" | "unavailable", message: string,
        readonly lookupIssue?: "incomplete" | "conflict") {
        super(message);
        this.name = "PaddleProviderError";
    }
}

function id(value: string, prefix: Key): string {
    if (typeof value !== "string" || !new RegExp(`^${prefix}_[a-z0-9]{26}$`).test(value)) {
        throw new PaddleProviderError("invalid", "Invalid Paddle resource ID");
    }
    return value;
}

function money(value: string): number {
    if (typeof value !== "string" || !/^\d{1,16}$/.test(value) || !Number.isSafeInteger(Number(value))) {
        throw new PaddleProviderError("unavailable", "Paddle returned unsupported monetary data");
    }
    return Number(value);
}

function status(value: PaddleStatus): PaddleStatus {
    if (value !== "active" && value !== "archived") throw new PaddleProviderError("unavailable", "Paddle returned an unknown catalog state");
    return value;
}

function paddleTimestamp(value: string) {
    const raw = typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.(\d{1,6}))?Z$/.exec(value);
    const millis = Date.parse(value);
    if (!raw || !Number.isFinite(millis)) throw new PaddleProviderError("unavailable", "Paddle returned an invalid timestamp");
    const precision = (raw[1] ?? "").padEnd(6, "0");
    const revision = millis * 1000 + Number(precision.slice(3));
    if (!Number.isSafeInteger(revision) || revision < 1) throw new PaddleProviderError("unavailable", "Paddle timestamp is outside the supported range");
    return { iso: new Date(millis).toISOString(), revision };
}

export class PaddleCatalog implements ProviderCatalog {
    private subscriptionContext(binding: SubscriptionBinding, request?: PaymentRequest) {
        const quote = request?.quote;
        if (!request || request.mode !== "sandbox" || request.billingInterval !== "month" || !request.externalRef ||
            !request.providerCheckoutIdentity || quote?.pricing.source !== "provider" || request.appKey !== binding.appKey ||
            quote.connection.connectionId !== binding.connectionId || request.mode !== binding.mode ||
            request.buyer.realmKey !== binding.buyer.realmKey || request.buyer.userId !== binding.buyer.userId) {
            throw new PaddleProviderError("configuration", "Paddle subscription requires the original monthly purchase");
        }
        return { connection: this.paymentConnection(request), price: quote.pricing, request, quote,
            customer: id(request.providerCheckoutIdentity.customerId, "ctm"), path: `/subscriptions/${id(binding.externalSubscriptionId, "sub")}` };
    }

    private subscriptionSnapshot(binding: SubscriptionBinding, context: ReturnType<PaddleCatalog["subscriptionContext"]>, data: PaddleSubscription): ProviderSubscription {
        const item = data.items?.[0];
        if (data.id !== binding.externalSubscriptionId || data.customer_id !== context.customer ||
            data.currency_code !== context.request.currency || data.collection_mode !== "automatic" ||
            data.billing_cycle?.interval !== "month" || data.billing_cycle.frequency !== 1 ||
            data.items?.length !== 1 || item.quantity !== 1 || !item.recurring ||
            item.price.id !== context.price.externalPriceId || item.price.product_id !== context.price.externalProductId ||
            (data.status !== "active" && data.status !== "past_due" && data.status !== "canceled")) {
            throw new PaddleProviderError("unavailable", "Paddle subscription does not match the original monthly purchase");
        }
        const updated = paddleTimestamp(data.updated_at);
        const cancellation = data.scheduled_change?.action === "cancel" ? data.scheduled_change.effective_at :
            data.status === "canceled" ? data.canceled_at : null;
        return { ...binding, revision: updated.revision, status: data.status,
            nextChargeAt: data.next_billed_at ? paddleTimestamp(data.next_billed_at).iso : null,
            cancelEffectiveAt: cancellation ? paddleTimestamp(cancellation).iso : null };
    }

    async getSubscription(binding: SubscriptionBinding, originalPayment?: PaymentRequest): Promise<ProviderSubscription> {
        const context = this.subscriptionContext(binding, originalPayment);
        const { data } = await this.read<PaddleSubscription>(context.connection, context.path);
        return this.subscriptionSnapshot(binding, context, data);
    }

    async cancelAtPeriodEnd(binding: SubscriptionBinding, originalPayment?: PaymentRequest): Promise<ProviderSubscription> {
        const context = this.subscriptionContext(binding, originalPayment);
        const current = await this.getSubscription(binding, originalPayment);
        if (current.cancelEffectiveAt || current.status === "canceled") return current;
        const { data } = await this.read<PaddleSubscription>(context.connection, context.path + "/cancel", { effective_from: "next_billing_period" });
        return this.subscriptionSnapshot(binding, context, data);
    }

    private subscriptionTransaction(binding: SubscriptionBinding, context: ReturnType<PaddleCatalog["subscriptionContext"]>,
        data: PaddleTransaction, kind: ProviderSubscriptionTransaction["kind"], period: PaddlePeriod,
        originalPrice?: NonNullable<PaddleTransaction["items"]>[number]["price"]): ProviderSubscriptionTransaction {
        const totals = data.details?.totals;
        const items = data.details?.line_items;
        const capture = this.capture(data);
        const amountMinor = money(totals?.grand_total ?? "");
        const subtotal = money(totals?.subtotal ?? "");
        let termsMatch = subtotal === context.quote.subtotalMinor && amountMinor === context.request.amountMinor;
        if (originalPrice) {
            const renewalPrice = data.items?.[0]?.price;
            const samePrice = data.items?.length === 1 && data.items[0].quantity === 1 && renewalPrice?.id === originalPrice.id &&
                renewalPrice.product_id === originalPrice.product_id && renewalPrice.tax_mode === originalPrice.tax_mode &&
                renewalPrice.unit_price.amount === originalPrice.unit_price.amount && renewalPrice.unit_price.currency_code === originalPrice.unit_price.currency_code;
            const sameCharge = originalPrice.tax_mode === "internal" ? amountMinor === context.request.amountMinor :
                originalPrice.tax_mode === "external" ? subtotal === context.quote.subtotalMinor : termsMatch;
            termsMatch = !!samePrice && sameCharge;
        }
        if (data.subscription_id !== binding.externalSubscriptionId || data.customer_id !== context.customer ||
            data.collection_mode !== "automatic" || data.currency_code !== context.request.currency ||
            items?.length !== 1 || items[0].quantity !== 1 || items[0].price_id !== context.price.externalPriceId ||
            items[0].product?.id !== context.price.externalProductId || !totals ||
            !termsMatch || subtotal + money(totals.tax) !== amountMinor ||
            money(totals.discount) !== 0 || money(totals.credit) !== 0 || (capture && money(capture.amount) !== amountMinor)) {
            throw new PaddleProviderError("unavailable", "Paddle subscription transaction differs from the original terms");
        }
        const attempts = (data.payments ?? []).map(payment => {
            const succeeded = payment === capture && data.status === "completed";
            const failed = ["error", "canceled", "failed", "dropped"].includes(payment.status);
            return { externalAttemptId: payment.payment_attempt_id, status: succeeded ? "succeeded" as const : failed ? "failed" as const : "pending" as const,
                paidAt: succeeded ? paddleTimestamp(payment.captured_at).iso : null };
        });
        return { ...binding, externalTransactionId: id(data.id, "txn"), kind, productCode: context.request.productCode,
            startsAt: paddleTimestamp(period.starts_at).iso, endsAt: paddleTimestamp(period.ends_at).iso,
            currency: data.currency_code, amountMinor, attempts };
    }

    async listRenewals(binding: SubscriptionBinding, originalPayment?: PaymentRequest): Promise<ProviderSubscriptionTransaction[]> {
        const context = this.subscriptionContext(binding, originalPayment);
        const initial = await this.transaction(context.connection, context.request.externalRef!);
        const originalPrice = initial.items?.[0]?.price;
        if (this.paymentResult(context.request, initial).status !== "succeeded" || initial.subscription_id !== binding.externalSubscriptionId ||
            initial.items?.length !== 1 || originalPrice?.id !== context.price.externalPriceId || originalPrice.product_id !== context.price.externalProductId) {
            throw new PaddleProviderError("unavailable", "Paddle original subscription price could not be verified");
        }
        const query = new URLSearchParams({ subscription_id: binding.externalSubscriptionId, origin: "subscription_recurring", per_page: "30" });
        const pages = new Set<string>();
        const transactions: ProviderSubscriptionTransaction[] = [];
        for (;;) {
            const { data, meta } = await this.read<PaddleTransaction[]>(context.connection, `/transactions?${query}`);
            for (const transaction of data) {
                if (transaction.origin !== "subscription_recurring" || !transaction.billing_period || transaction.id === context.request.externalRef) {
                    throw new PaddleProviderError("unavailable", "Paddle returned an unexpected renewal transaction");
                }
                transactions.push(this.subscriptionTransaction(binding, context, transaction, "renewal", transaction.billing_period, originalPrice));
            }
            if (!meta?.pagination?.has_more) return transactions;
            const after = id(new URL(meta.pagination.next ?? "", "https://api.paddle.com").searchParams.get("after") ?? "", "txn");
            if (pages.has(after)) throw new PaddleProviderError("unavailable", "Invalid Paddle renewal cursor");
            pages.add(after);
            query.set("after", after);
        }
    }

    private async initialSubscription(result: PaymentResult, data: PaddleTransaction) {
        if (!data.subscription_id || !result.providerCheckoutIdentity) return undefined;
        const binding = { connectionId: result.quote!.connection.connectionId, appKey: result.appKey, mode: result.mode,
            buyer: result.buyer, externalSubscriptionId: data.subscription_id };
        const context = this.subscriptionContext(binding, result);
        let remote: PaddleSubscription;
        try {
            ({ data: remote } = await this.read<PaddleSubscription>(context.connection, context.path));
        } catch (error) {
            if (error instanceof PaddleProviderError && ["missing", "unavailable"].includes(error.kind)) return undefined;
            throw error;
        }
        const subscription = this.subscriptionSnapshot(binding, context, remote);
        const period = data.billing_period ?? remote.current_billing_period;
        // First-transaction billing_period can be null. Only the verified first cycle is usable as a fallback.
        if (!period || !remote.first_billed_at || paddleTimestamp(period.starts_at).revision !== paddleTimestamp(remote.first_billed_at).revision) return undefined;
        return { subscription, transaction: this.subscriptionTransaction(binding, context, data, "initial", period) };
    }

    async preparePayment(request: PaymentRequest, checkoutUrl: string) {
        const connection = this.paymentConnection(request);
        const { billing, quote } = request;
        const price = quote?.pricing;
        if (request.externalRef || !billing || !quote || price?.source !== "provider" ||
            (request.billingInterval && (connection.mode !== "sandbox" || request.billingInterval !== "month"))) {
            throw new PaddleProviderError("invalid", "Paddle checkout supports one-time purchases and fixed monthly subscriptions in Sandbox");
        }
        const origin = new URL(checkoutUrl);
        if (origin.protocol !== "https:" || origin.username || origin.password) {
            throw new PaddleProviderError("configuration", "Paddle checkout requires a trusted HTTPS page");
        }
        if (request.billingInterval === "month" || connection.mode === "live") {
            const remote = await this.getPrice(connection, price.externalPriceId);
            const interval = request.billingInterval ?? null;
            if (remote.status !== "active" || remote.externalProductId !== price.externalProductId || remote.billingInterval !== interval || remote.hasTrial)
                throw new PaddleProviderError("invalid", "Paddle price no longer matches the confirmed purchase terms");
        }
        await this.validateCheckout(connection, request.billingInterval === "month");
        const current = await this.quote({ connection, price, billing });
        if (current.amountMinor !== request.amountMinor || current.currency !== request.currency ||
            current.taxMinor !== quote.taxMinor || current.subtotalMinor !== quote.subtotalMinor) {
            throw new PaddleProviderError("invalid", "Paddle price or tax changed after the buyer confirmed the quote");
        }

        const customer = await this.checkoutCustomer(connection, request, billing.email);
        const address = { country_code: billing.countryCode, ...(billing.postalCode && { postal_code: billing.postalCode }) };
        const { data: savedAddress } = await this.read<PaddleAddress>(connection, `/customers/${customer}/addresses`, address);
        if (savedAddress.customer_id !== customer || savedAddress.country_code !== billing.countryCode ||
            (billing.postalCode && savedAddress.postal_code !== billing.postalCode)) {
            throw new PaddleProviderError("unavailable", "Paddle returned a different billing address");
        }
        const addressId = id(savedAddress.id, "add");
        const { data: methods } = await this.read<unknown[]>(connection, `/customers/${customer}/payment-methods`);
        if (!Array.isArray(methods) || methods.length) {
            throw new PaddleProviderError("invalid", "Paddle checkout requires a buyer without saved payment methods");
        }
        const identity = { customerId: customer, addressId };
        const submit = async (): Promise<PaymentResult> => {
            let data: PaddleTransaction;
            try {
                ({ data } = await this.read<PaddleTransaction>(connection, "/transactions", {
                    items: [{ price_id: id(price.externalPriceId, "pri"), quantity: 1 }],
                    customer_id: customer, address_id: addressId, collection_mode: "automatic", status: "billed",
                    checkout: { url: origin.href },
                    custom_data: { mosaic: { appId: request.appKey, orderId: request.orderNo, attemptId: request.paymentId,
                        connectionId: connection.connectionId } },
                }));
            } catch (error) {
                // Paddle rejected this create request before issuing a transaction.
                if (error instanceof PaddleProviderError && error.kind === "invalid") return { ...request, status: "failed" };
                throw error;
            }
            const result = this.paymentResult({ ...request, providerCheckoutIdentity: identity }, data);
            if (data.status !== "billed" || data.payments?.length) {
                return { ...result, status: "pending", verification: "review" };
            }
            return result;
        };
        return { identity, submit };
    }

    async validateSandboxCheckout(connection: ConnectionRef, monthly = false) {
        if (connection.mode !== "sandbox") throw new PaddleProviderError("configuration", "This checkout only supports Paddle Sandbox");
        return this.validateCheckout(connection, monthly);
    }

    async recoveryPermissions(connection: ConnectionRef) {
        const granted = new Set(await this.verifyAccount(this.account(connection)));
        return {
            query: granted.has("transaction.read"),
            refund: granted.has("adjustment.read") && granted.has("adjustment.write"),
        };
    }

    async validateCheckout(connection: ConnectionRef, monthly = false) {
        const account = this.account(connection);
        if (monthly && account.mode !== "sandbox")
            throw new PaddleProviderError("configuration", "Paddle subscriptions require Sandbox");
        const grantedPaddleScopes = new Set(await this.verifyAccount(account));
        if (["transaction.write", "customer.write", "address.write", "payment_method.read", "adjustment.write",
            ...(monthly ? ["transaction.read", "subscription.read", "subscription.write"] : []),
            ...(account.mode === "live" ? ["transaction.read", "adjustment.read"] : [])]
            .some(scope => !grantedPaddleScopes.has(scope))) {
            throw new PaddleProviderError("configuration", "Paddle checkout is missing required API permissions");
        }
        const { data } = await this.read<{ saved_payment_methods_enabled: boolean }>(connection, "/settings/checkout-features");
        if (data.saved_payment_methods_enabled !== false) {
            throw new PaddleProviderError("configuration", "Turn off saved payment methods for the Paddle integration");
        }
    }

    async validateLiveCheckout(connection: ConnectionRef, origins: readonly string[], options: {
        clientTokenId: string; clientToken: string; notificationId: string; webhookUrl: string; webhookSecret: string;
    }) {
        if (connection.mode !== "live") throw new PaddleProviderError("configuration", "Live checkout requires a Live connection");
        const [link, token, notification] = await Promise.all([
            this.read<{ default_url: string | null }>(connection, "/settings/checkout-url"),
            this.read<{ token: string; status: string }>(connection, "/client-tokens/" + id(options.clientTokenId, "ctkn")),
            this.read<{ destination: string; active: boolean; type: string; api_version: number;
                traffic_source: string; endpoint_secret_key: string; subscribed_events: { name: string }[] }>(
                connection, "/notification-settings/" + id(options.notificationId, "ntfset")),
        ]);
        if (token.data.status !== "active" || token.data.token !== options.clientToken)
            throw new PaddleProviderError("configuration", "Paddle client token does not belong to this active Live connection");
        const target = notification.data;
        const events = new Set(target.subscribed_events.map(event => event.name));
        if (!target.active || target.type !== "url" || target.api_version !== 1 || target.traffic_source !== "platform" ||
            target.destination !== options.webhookUrl || target.endpoint_secret_key !== options.webhookSecret ||
            !events.has("transaction.completed") || !events.has("adjustment.updated")) {
            throw new PaddleProviderError("configuration", "Paddle Live notification configuration does not match the connection");
        }
        const defaultLink = link.data.default_url && new URL(link.data.default_url);
        if (!defaultLink || defaultLink.protocol !== "https:" || defaultLink.username || defaultLink.password)
            throw new PaddleProviderError("configuration", "Paddle Live requires an approved default payment link");
        const hosts = new Set([defaultLink.hostname, ...origins.map(origin => new URL(origin).hostname)]);
        await Promise.all([...hosts].map(async host => {
            const query = new URLSearchParams({ domain: host, status: "approved", per_page: "200" });
            const { data } = await this.read<{ domain: string; status: string }[]>(connection, "/checkout-domains?" + query);
            if (!data.some(row => row.status === "approved" && (row.domain === host || "www." + row.domain === host)))
                throw new PaddleProviderError("configuration", "Paddle Live checkout domain is not approved");
        }));
    }

    async lookupPayment(request: PaymentRequest): Promise<PaymentResult> {
        const connection = this.paymentConnection(request);
        const transaction = request.externalRef ? await this.transaction(connection, request.externalRef) :
            await this.findCreatedTransaction(connection, request);
        if (!transaction) return { ...request, status: "pending" };
        const result = this.paymentResult(request, transaction);
        if (result.status !== "succeeded" || request.billingInterval !== "month") return result;
        const initialSubscription = await this.initialSubscription(result, transaction);
        return initialSubscription ? { ...result, initialSubscription } : result;
    }

    private paymentConnection(request: PaymentRequest): ConnectionRef {
        const connection = request.quote?.connection;
        if (!connection || connection.appKey !== request.appKey || connection.mode !== request.mode) {
            throw new PaddleProviderError("invalid", "Paddle payment has no matching original connection");
        }
        return connection;
    }

    private async checkoutCustomer(connection: ConnectionRef, request: PaymentRequest, email: string) {
        const owner = createHash("sha256").update(JSON.stringify([request.appKey, request.buyer.realmKey, request.buyer.userId])).digest("hex");
        const search = new URLSearchParams({ email });
        const { data: matches } = await this.read<PaddleCustomer[]>(connection, `/customers?${search}`);
        if (matches.length > 1) throw new PaddleProviderError("invalid", "Paddle customer identity is ambiguous");
        const customer = matches[0] ?? (await this.read<PaddleCustomer>(connection, "/customers", {
            email, custom_data: { mosaicBuyer: owner },
        })).data;
        if (customer.email.toLowerCase() !== email.toLowerCase() || customer.status !== "active" ||
            customer.custom_data?.mosaicBuyer !== owner) {
            throw new PaddleProviderError("invalid", "Use the billing email of this Mosaic buyer");
        }
        return id(customer.id, "ctm");
    }

    private belongsToAttempt(request: PaymentRequest, transaction: PaddleTransaction) {
        const binding = transaction.custom_data?.mosaic;
        const identity = request.providerCheckoutIdentity;
        return (!request.providerCreationStartedAt || !!identity) &&
            (!identity || (transaction.customer_id === identity.customerId && transaction.address_id === identity.addressId)) &&
            transaction.origin === "api" && transaction.collection_mode === "automatic" &&
            binding?.appId === request.appKey && binding.orderId === request.orderNo && binding.attemptId === request.paymentId &&
            binding.connectionId === request.quote?.connection.connectionId;
    }

    private async findCreatedTransaction(connection: ConnectionRef, request: PaymentRequest) {
        if (!request.providerCreationStartedAt) return;
        const started = Date.parse(request.providerCreationStartedAt);
        const query = new URLSearchParams({ origin: "api", per_page: "50",
            "created_at[GTE]": new Date(started - 60_000).toISOString(),
            "created_at[LTE]": new Date(started + 5 * 60_000).toISOString() });
        let match: PaddleTransaction | undefined;
        const cursors = new Set<string>();
        for (let page = 0; page < 5; page++) {
            const { data, meta } = await this.read<PaddleTransaction[]>(connection, `/transactions?${query}`);
            for (const candidate of data) {
                if (!this.belongsToAttempt(request, candidate)) continue;
                if (match && match.id !== candidate.id) {
                    throw new PaddleProviderError("unavailable", "Multiple Paddle transactions match this payment", "conflict");
                }
                match = candidate;
            }
            if (!meta?.pagination?.has_more) return match && this.transaction(connection, match.id);
            const after = new URL(meta.pagination.next ?? "", "https://api.paddle.com").searchParams.get("after");
            if (!after || cursors.has(after)) break;
            cursors.add(id(after, "txn"));
            query.set("after", after);
        }
        throw new PaddleProviderError("unavailable", "Paddle recovery could not verify a unique transaction", "incomplete");
    }

    private paymentResult(request: PaymentRequest, transaction: PaddleTransaction): PaymentResult {
        if (!this.belongsToAttempt(request, transaction)) {
            throw new PaddleProviderError("unavailable", "Paddle transaction does not match the original payment", "conflict");
        }
        const externalRef = id(transaction.id, "txn");
        const price = request.quote?.pricing;
        const items = transaction.details?.line_items;
        const totals = transaction.details?.totals;
        const capture = this.capture(transaction);
        const amountMinor = money(capture?.amount ?? transaction.details?.totals?.grand_total ?? "");
        const matches = price?.source === "provider" && items?.length === 1 && items[0].price_id === price.externalPriceId &&
            items[0].quantity === 1 && items[0].product?.id === price.externalProductId &&
            amountMinor === request.amountMinor && !!totals && money(totals.grand_total) === request.amountMinor &&
            money(totals.subtotal) === request.quote?.subtotalMinor && money(totals.tax) === request.quote?.taxMinor &&
            money(totals.credit) === 0 && money(totals.discount) === 0 && transaction.currency_code === request.currency;
        const failed = transaction.status === "canceled" && !capture;
        const confirmed = transaction.status === "completed" && !!capture;
        return {
            ...request, externalRef, status: matches && confirmed ? "succeeded" : matches && failed ? "failed" : "pending",
            ...(!matches && { verification: "review" as const }),
            evidence: {
                amountMinor, currency: transaction.currency_code, externalTransactionId: externalRef,
                externalAttemptId: capture?.payment_attempt_id ?? null, state: capture ? "captured" : failed ? "failed" : "pending",
                providerStatus: transaction.status, capturedAt: capture?.captured_at ?? null,
            },
        };
    }

    async requestRefund(request: RefundRequest): Promise<RefundEvidence> {
        const transaction = await this.transaction(request.connection, request.externalTransactionId);
        const capture = this.capture(transaction);
        const items = transaction.details?.line_items;
        if (transaction.status !== "completed" || !capture || transaction.currency_code !== request.currency ||
            money(capture.amount) !== money(transaction.details?.totals?.grand_total ?? "") || !Number.isSafeInteger(request.amountMinor) || request.amountMinor <= 0 ||
            request.amountMinor > money(capture.amount) || items?.length !== 1) {
            throw new PaddleProviderError("invalid", "Paddle refund does not match a completed single-item payment");
        }
        const { data } = await this.read<PaddleAdjustment>(request.connection, "/adjustments", {
            action: "refund", transaction_id: transaction.id, reason: this.refundReason(request),
            type: "partial", tax_mode: "internal",
            items: [{ item_id: id(items[0].id, "txnitm"), type: "partial", amount: String(request.amountMinor) }],
        });
        return this.refundEvidence(request, data);
    }

    async lookupRefund(request: RefundRequest): Promise<RefundEvidence | null> {
        const query = new URLSearchParams({ transaction_id: id(request.externalTransactionId, "txn"), action: "refund" });
        const cursors = new Set<string>();
        let match: PaddleAdjustment | undefined;
        for (;;) {
            const { data, meta } = await this.read<PaddleAdjustment[]>(request.connection, `/adjustments?${query}`);
            for (const adjustment of data) {
                if (adjustment.reason !== this.refundReason(request)) continue;
                if (match && match.id !== adjustment.id) {
                    throw new PaddleProviderError("unavailable", "Multiple Paddle adjustments match this refund", "conflict");
                }
                match = adjustment;
            }
            if (!meta?.pagination?.has_more) return match ? this.refundEvidence(request, match) : null;
            const after = new URL(meta.pagination.next ?? "", "https://api.paddle.com").searchParams.get("after");
            if (!after || cursors.has(after)) throw new PaddleProviderError("unavailable", "Invalid Paddle adjustment cursor", "incomplete");
            cursors.add(id(after, "adj"));
            query.set("after", after);
        }
    }

    async listRefunds(connection: ConnectionRef, externalTransactionId: string): Promise<RefundEvidence[]> {
        const transactionId = id(externalTransactionId, "txn");
        const query = new URLSearchParams({ transaction_id: transactionId, action: "refund" });
        const cursors = new Set<string>();
        const seen = new Map<string, RefundEvidence>();
        for (;;) {
            const { data, meta } = await this.read<PaddleAdjustment[]>(connection, `/adjustments?${query}`);
            for (const adjustment of data) {
                const evidence = this.transactionRefundEvidence(transactionId, adjustment);
                seen.set(evidence.externalRefundId, evidence);
            }
            if (!meta?.pagination?.has_more) return [...seen.values()];
            const after = new URL(meta.pagination.next ?? "", "https://api.paddle.com").searchParams.get("after");
            if (!after || cursors.has(after)) throw new PaddleProviderError("unavailable", "Invalid Paddle adjustment cursor");
            cursors.add(id(after, "adj"));
            query.set("after", after);
        }
    }

    private async transaction(connection: ConnectionRef, reference: string) {
        const { data } = await this.read<PaddleTransaction>(connection, `/transactions/${id(reference, "txn")}`);
        if (data.id !== reference) throw new PaddleProviderError("unavailable", "Paddle returned a different transaction");
        return data;
    }

    private capture(transaction: PaddleTransaction) {
        const captures = transaction.payments?.filter(payment => payment.status === "captured");
        const capture = captures?.[0];
        if (!captures?.length && transaction.status !== "completed") return undefined;
        if (captures?.length !== 1 || !capture?.payment_attempt_id || !Number.isFinite(Date.parse(capture.captured_at)) ||
            money(capture.amount) <= 0) {
            throw new PaddleProviderError("unavailable", "Paddle capture evidence is incomplete");
        }
        return capture;
    }

    private refundReason(request: RefundRequest) {
        return `[Mosaic refund ${request.refundId}] ${request.reason}`;
    }

    private refundEvidence(request: RefundRequest, adjustment: PaddleAdjustment): RefundEvidence {
        const { status } = adjustment;
        if (adjustment.transaction_id !== request.externalTransactionId || adjustment.action !== "refund" ||
            adjustment.currency_code !== request.currency || adjustment.reason !== this.refundReason(request) ||
            money(adjustment.totals.total) !== request.amountMinor ||
            (status !== "pending_approval" && status !== "approved" && status !== "rejected")) {
            throw new PaddleProviderError("unavailable", "Paddle adjustment does not match the original refund");
        }
        return {
            externalTransactionId: request.externalTransactionId, externalRefundId: id(adjustment.id, "adj"),
            amountMinor: request.amountMinor, currency: request.currency, status,
        };
    }

    private transactionRefundEvidence(externalTransactionId: string, adjustment: PaddleAdjustment): RefundEvidence {
        const { status } = adjustment;
        const amountMinor = money(adjustment.totals.total);
        if (adjustment.transaction_id !== externalTransactionId || adjustment.action !== "refund" ||
            !/^[A-Z]{3}$/.test(adjustment.currency_code) || amountMinor <= 0 ||
            (status !== "pending_approval" && status !== "approved" && status !== "rejected")) {
            throw new PaddleProviderError("unavailable", "Paddle adjustment does not match the original transaction");
        }
        const refundId = typeof adjustment.reason === "string"
            ? /^\[Mosaic refund ([a-f0-9-]+)\] /.exec(adjustment.reason)?.[1]
            : undefined;
        return {
            externalTransactionId,
            externalRefundId: id(adjustment.id, "adj"),
            amountMinor,
            currency: adjustment.currency_code,
            status,
            ...(refundId ? { refundId } : {}),
        };
    }
    private readonly validated = new Map<string, Promise<void>>();

    constructor(private readonly resolveAccount: (connection: ConnectionRef) => PaddleAccount | undefined,
        private readonly fetcher: typeof fetch = (input, init) => fetch(input, init)) {}

    async inspectConnection(connection: ConnectionRef) {
        const account = this.account(connection);
        await this.verifyAccount(account);
        return { accountId: account.sellerId };
    }

    async getProduct(connection: ConnectionRef, externalProductId: string): Promise<ProviderProduct> {
        const { data } = await this.read<PaddleProduct>(connection, `/products/${id(externalProductId, "pro")}`);
        if (data.id !== externalProductId) throw new PaddleProviderError("unavailable", "Paddle returned a different product");
        return this.product(data);
    }

    async getPrice(connection: ConnectionRef, externalPriceId: string): Promise<ProviderPrice> {
        const { data } = await this.read<PaddlePrice>(connection, `/prices/${id(externalPriceId, "pri")}`);
        if (data.id !== externalPriceId) throw new PaddleProviderError("unavailable", "Paddle returned a different price");
        return this.price(data);
    }

    async listProducts(connection: ConnectionRef, cursor?: string): Promise<Page<ProviderProduct>> {
        const page = await this.page<PaddleProduct>(connection, "products", undefined, cursor);
        return { ...page, items: page.items.map(item => this.product(item)) };
    }

    async listPrices(connection: ConnectionRef, externalProductId: string, cursor?: string): Promise<Page<ProviderPrice>> {
        const page = await this.page<PaddlePrice>(connection, "prices", id(externalProductId, "pro"), cursor);
        if (page.items.some(item => item.product_id !== externalProductId)) {
            throw new PaddleProviderError("unavailable", "Paddle returned prices for a different product");
        }
        return { ...page, items: page.items.map(item => this.price(item)) };
    }

    quote({ connection, price, requestedCurrency, billing }: ProviderQuoteRequest): Promise<QuoteAmounts> {
        return this.previewPrice({ connection, price, requestedCurrency, address: billing });
    }

    async previewPrice({ connection, price, address }: ProviderPricePreviewRequest): Promise<QuoteAmounts> {
        const priceId = id(price.externalPriceId, "pri");
        const productId = id(price.externalProductId, "pro");
        const { data } = await this.read<PaddlePreview>(connection, "/transactions/preview", {
            items: [{ price_id: priceId, quantity: 1 }],
            address: { country_code: address.countryCode, postal_code: address.postalCode },
        });
        const { totals, line_items: items } = data.details;
        const currency = data.currency_code;
        const amountMinor = money(totals.grand_total);
        const taxMinor = money(totals.tax);
        const subtotalMinor = money(totals.subtotal);
        if (items.length !== 1 || items[0].price_id !== priceId || items[0].product.id !== productId || items[0].quantity !== 1 ||
            currency !== totals.currency_code || !/^[A-Z]{3}$/.test(currency) || amountMinor <= 0 ||
            subtotalMinor + taxMinor !== amountMinor || money(totals.total) !== amountMinor ||
            money(totals.discount) !== 0 || money(totals.credit) !== 0) {
            throw new PaddleProviderError("invalid", "Paddle preview does not match the supported purchase terms");
        }
        return { amountMinor, taxMinor, subtotalMinor, currency };
    }

    private product(data: PaddleProduct): ProviderProduct {
        return { externalProductId: id(data.id, "pro"), name: data.name, status: status(data.status) };
    }

    private price(data: PaddlePrice): ProviderPrice {
        const cycle = data.billing_cycle;
        return { externalPriceId: id(data.id, "pri"), externalProductId: id(data.product_id, "pro"),
            name: data.name ?? data.description, status: status(data.status), amountMinor: money(data.unit_price.amount),
            currency: data.unit_price.currency_code, purchaseType: cycle ? "subscription" : "one_time",
            billingInterval: cycle ? (cycle.interval === "month" && cycle.frequency === 1 ? "month" : "other") : null,
            hasTrial: data.trial_period !== null, ...(data.tax_mode === "internal" && { taxInclusive: true }) };
    }

    private account(connection: ConnectionRef) {
        const account = this.resolveAccount(connection);
        if (connection.providerCode !== "paddle" || !account?.apiKey || !/^slr_[a-z0-9]{26}$/.test(account.sellerId) ||
            (connection.accountId != null && connection.accountId !== account.sellerId) ||
            (connection.mode !== "sandbox" && connection.mode !== "live")) {
            throw new PaddleProviderError("configuration", "Paddle credentials are unavailable for this connection");
        }
        return { ...account, mode: connection.mode } as const;
    }

    private async page<T>(connection: ConnectionRef, resource: Resource, productId?: string, cursor?: string): Promise<Page<T>> {
        const account = this.account(connection);
        const prefix = resource === "products" ? "pro" : "pri";
        const signed = (after: string) => createHmac("sha256", account.apiKey)
            .update(JSON.stringify([connection.appKey, connection.connectionId, connection.mode, account.sellerId, resource, productId, after]))
            .digest("hex");
        const query = new URLSearchParams({ per_page: "25" });
        if (productId) query.set("product_id", productId);
        if (cursor !== undefined) {
            if (typeof cursor !== "string" || !/^(pro|pri)_[a-z0-9]{26}\.[a-f0-9]{64}$/.test(cursor)) {
                throw new PaddleProviderError("invalid", "Invalid Paddle catalog cursor");
            }
            const [after, signature] = cursor.split(".");
            if (!timingSafeEqual(Buffer.from(signed(after)), Buffer.from(signature))) {
                throw new PaddleProviderError("invalid", "Paddle cursor belongs to another catalog scope");
            }
            query.set("after", id(after, prefix));
        }
        const { data: items, meta } = await this.read<T[]>(connection, `/${resource}?${query}`);
        if (!meta?.pagination?.has_more) return { items, nextCursor: null };
        // Paddle provides a URL. Extract only the item ID and rebuild our own request.
        const next = new URL(meta.pagination.next ?? "", "https://api.paddle.com").searchParams.get("after");
        if (!next || !next.startsWith(prefix + "_")) throw new PaddleProviderError("unavailable", "Paddle returned an invalid next page");
        return { items, nextCursor: `${id(next, prefix)}.${signed(next)}` };
    }

    private async read<T>(connection: ConnectionRef, path: string, body?: object): Promise<ResponseData<T>> {
        const account = this.account(connection);
        const scope = createHash("sha256").update(JSON.stringify([connection.appKey, connection.connectionId, connection.mode,
            account.sellerId, account.apiKey])).digest("hex");
        let verified = this.validated.get(scope);
        if (!verified) {
            verified = this.verifyAccount(account).then(() => undefined).catch(error => { this.validated.delete(scope); throw error; });
            this.validated.set(scope, verified);
        }
        await verified;
        return this.request<T>(account, path, body);
    }

    private async verifyAccount(account: PaddleAccount & { mode: PaddleMode }) {
        const { data } = await this.request<{ api: { environment: string }; caller: { auth_type: string; account: { id: string } | null; permissions?: string[] } }>(account, "/");
        if (data.api.environment !== (account.mode === "live" ? "production" : "sandbox") ||
            data.caller.auth_type !== "api_key" || data.caller.account?.id !== account.sellerId) {
            throw new PaddleProviderError("configuration", "Paddle credentials do not match the configured account or environment");
        }
        return data.caller.permissions ?? [];
    }

    private async request<T>(account: PaddleAccount & { mode: PaddleMode }, path: string, body?: object): Promise<ResponseData<T>> {
        const base = account.mode === "sandbox" ? "https://sandbox-api.paddle.com" : "https://api.paddle.com";
        let response: Response;
        try {
            response = await this.fetcher(base + path, {
                method: body ? "POST" : "GET", headers: { Authorization: `Bearer ${account.apiKey}`,
                    ...(body ? { "Content-Type": "application/json" } : {}) },
                body: body ? JSON.stringify(body) : undefined, redirect: "error", signal: AbortSignal.timeout(8000),
            });
        } catch {
            throw new PaddleProviderError("unavailable", "Paddle could not be reached");
        }
        if (response.status === 404) throw new PaddleProviderError("missing", "Paddle resource was not found");
        if (response.status === 401 || response.status === 403) throw new PaddleProviderError("configuration", "Paddle API key lacks access");
        if (response.status === 400 || response.status === 422) throw new PaddleProviderError("invalid", "Paddle did not accept the catalog or quote request");
        if (!response.ok) throw new PaddleProviderError("unavailable", "Paddle is temporarily unavailable");
        try {
            const result = await response.json() as ResponseData<T>;
            if (!result?.data) throw new Error();
            return result;
        } catch {
            throw new PaddleProviderError("unavailable", "Paddle returned an unreadable response");
        }
    }
}
