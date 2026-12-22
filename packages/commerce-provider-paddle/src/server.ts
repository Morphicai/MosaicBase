import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { ConnectionRef, Page, ProviderCatalog, ProviderPrice, ProviderProduct, ProviderQuoteRequest,
    PaymentRequest, PaymentResult, QuoteAmounts, RefundEvidence, RefundRequest } from "@mosaic-base/commerce-contract";

type PaddleTransaction = {
    id: string;
    status: string;
    currency_code: string;
    custom_data?: { mosaic?: { appId?: string; orderId?: string; attemptId?: string } };
    details?: { totals?: { grand_total: string }; line_items?: { id: string }[] };
    payments?: { status: string; amount: string; payment_attempt_id: string; captured_at: string }[];
};
type PaddleAdjustment = {
    id: string; transaction_id: string; action: string; currency_code: string;
    reason: string; status: string; totals: { total: string };
};

type PaddleMode = "sandbox" | "live";
type PaddleStatus = "active" | "archived";
type PaddleProduct = { id: string; name: string; status: PaddleStatus };
type PaddlePrice = {
    id: string; product_id: string; name: string | null; description: string; status: PaddleStatus;
    billing_cycle: { interval: string; frequency: number } | null; trial_period: object | null;
    unit_price: { amount: string; currency_code: string };
};
type PaddlePreview = {
    currency_code: string;
    details: {
        totals: { subtotal: string; tax: string; total: string; grand_total: string; discount: string; credit: string; currency_code: string };
        line_items: { price_id: string; quantity: number; product: { id: string } }[];
    };
};
type Resource = "products" | "prices";
type Key = "pro" | "pri" | "txn" | "txnitm" | "adj";
type ResponseData<T> = { data: T; meta?: { pagination?: { has_more: boolean; next: string | null } } };

export interface PaddleAccount {
    apiKey: string;
    sellerId: string;
}

export class PaddleProviderError extends Error {
    constructor(readonly kind: "configuration" | "missing" | "invalid" | "unavailable", message: string) {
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

export class PaddleCatalog implements ProviderCatalog {
    async lookupPayment(request: PaymentRequest): Promise<PaymentResult> {
        const connection = request.quote?.connection;
        if (!connection || connection.appKey !== request.appKey || connection.mode !== request.mode) {
            throw new PaddleProviderError("invalid", "Paddle payment has no matching original connection");
        }
        if (!request.externalRef) return { ...request, status: "pending" };
        const transaction = await this.transaction(connection, request.externalRef);
        const binding = transaction.custom_data?.mosaic;
        if (binding?.appId !== request.appKey || binding.orderId !== request.orderNo || binding.attemptId !== request.paymentId ||
            transaction.currency_code !== request.currency || money(transaction.details?.totals?.grand_total ?? "") !== request.amountMinor) {
            throw new PaddleProviderError("unavailable", "Paddle transaction does not match the original payment");
        }
        const capture = this.capture(transaction);
        if (!capture && transaction.status !== "canceled") return { ...request, status: "pending" };
        return {
            ...request, status: capture ? "succeeded" : "failed",
            evidence: {
                amountMinor: request.amountMinor, currency: request.currency,
                externalTransactionId: transaction.id, externalAttemptId: capture?.payment_attempt_id ?? null,
                state: capture ? "captured" : "failed", providerStatus: transaction.status,
                capturedAt: capture?.captured_at ?? null,
            },
        };
    }

    async requestRefund(request: RefundRequest): Promise<RefundEvidence> {
        const transaction = await this.transaction(request.connection, request.externalTransactionId);
        const capture = this.capture(transaction);
        const items = transaction.details?.line_items;
        if (transaction.status !== "completed" || !capture || transaction.currency_code !== request.currency ||
            !Number.isSafeInteger(request.amountMinor) || request.amountMinor <= 0 ||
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
                    throw new PaddleProviderError("unavailable", "Multiple Paddle adjustments match this refund");
                }
                match = adjustment;
            }
            if (!meta?.pagination?.has_more) return match ? this.refundEvidence(request, match) : null;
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
        if (!["paid", "completed"].includes(transaction.status)) return undefined;
        const captures = transaction.payments?.filter(payment => payment.status === "captured");
        const capture = captures?.[0];
        if (captures?.length !== 1 || !capture?.payment_attempt_id || !Number.isFinite(Date.parse(capture.captured_at)) ||
            money(capture.amount) <= 0 || money(capture.amount) !== money(transaction.details?.totals?.grand_total ?? "")) {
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
    private readonly validated = new Map<string, Promise<void>>();

    constructor(private readonly resolveAccount: (connection: ConnectionRef) => PaddleAccount | undefined,
        private readonly fetcher: typeof fetch = fetch) {}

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

    async quote({ connection, price, billing }: ProviderQuoteRequest): Promise<QuoteAmounts> {
        const priceId = id(price.externalPriceId, "pri");
        const productId = id(price.externalProductId, "pro");
        const { data } = await this.read<PaddlePreview>(connection, "/transactions/preview", {
            items: [{ price_id: priceId, quantity: 1 }],
            address: { country_code: billing.countryCode, postal_code: billing.postalCode },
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
            hasTrial: data.trial_period !== null };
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
            verified = this.verifyAccount(account).catch(error => { this.validated.delete(scope); throw error; });
            this.validated.set(scope, verified);
        }
        await verified;
        return this.request<T>(account, path, body);
    }

    private async verifyAccount(account: PaddleAccount & { mode: PaddleMode }) {
        const { data } = await this.request<{ api: { environment: string }; caller: { auth_type: string; account: { id: string } | null } }>(account, "/");
        if (data.api.environment !== (account.mode === "live" ? "production" : "sandbox") ||
            data.caller.auth_type !== "api_key" || data.caller.account?.id !== account.sellerId) {
            throw new PaddleProviderError("configuration", "Paddle credentials do not match the configured account or environment");
        }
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
