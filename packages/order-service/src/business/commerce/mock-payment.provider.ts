import { ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { linkSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { BILLING_INTERVAL_MONTHS } from "@mosaic-base/commerce-contract";
import type { ConnectionRef, PaymentRequest, PaymentResult, ProviderCatalog, ProviderNotification, ProviderPrice,
    ProviderQuoteRequest, ProviderSubscription, ProviderSubscriptionTransaction, RefundEvidence, RefundRequest,
    SubscriptionBinding, SubscriptionPaymentProvider } from "@mosaic-base/commerce-contract";

export interface MockProviderFixture {
    firstPayment: PaymentResult;
    subscription?: ProviderSubscription;
    initial?: ProviderSubscriptionTransaction;
    renewals: ProviderSubscriptionTransaction[];
}

interface MockRefundFixture {
    request: RefundRequest;
    availableAt: number;
    outcome: "approved" | "rejected";
}

const catalogProduct = { externalProductId: "mock-pack", name: "Mock product", status: "active" } as const;
const catalogPrices: ProviderPrice[] = [
    { externalProductId: catalogProduct.externalProductId, externalPriceId: "mock-pack-usd", name: "One-time",
        status: "active", amountMinor: 700, currency: "USD", purchaseType: "one_time", billingInterval: null, hasTrial: false },
    { externalProductId: catalogProduct.externalProductId, externalPriceId: "mock-monthly-usd", name: "Monthly",
        status: "active", amountMinor: 1200, currency: "USD", purchaseType: "subscription", billingInterval: "month", hasTrial: false },
];

function periodEnd(date: Date, months: number): string {
    const day = date.getUTCDate();
    const next = new Date(date);
    next.setUTCDate(1);
    next.setUTCMonth(next.getUTCMonth() + months);
    const end = new Date(next);
    end.setUTCMonth(end.getUTCMonth() + 1, 0);
    next.setUTCDate(Math.min(day, end.getUTCDate()));
    return next.toISOString();
}

@Injectable()
export class CommerceMockProvider implements SubscriptionPaymentProvider {
    readonly mode = "mock";
    readonly priceSources = ["mosaic", "provider"] as const;
    readonly connectionId = "mock:local";
    private readonly failFirst: Set<string>;
    private readonly directory: string;
    private readonly checkoutMode: "manual" | "automatic";
    private readonly refundDelay: number;

    get checkoutExecutionMode(): "manual" | "automatic" {
        return this.checkoutMode;
    }

    constructor(private readonly configuration: ConfigService) {
        this.failFirst = new Set((configuration.get<string>("COMMERCE_MOCK_FAIL_FIRST") || "")
            .split(",").map(value => value.trim()).filter(Boolean));
        this.directory = configuration.get("COMMERCE_MOCK_FIXTURE_DIR") ??
            join(dirname(configuration.get("SQLITE_DATABASE_PATH") ?? "./data/commerce.sqlite"), "mock-provider");
        this.checkoutMode = configuration.get("COMMERCE_MOCK_CHECKOUT") ?? "automatic";
        this.refundDelay = Number(configuration.get("COMMERCE_MOCK_REFUND_DELAY_MS") ?? "0");
        if (!["automatic", "manual"].includes(this.checkoutMode) ||
            !Number.isSafeInteger(this.refundDelay) || this.refundDelay < 0 || this.refundDelay > 300_000) {
            throw new Error("Invalid Mock payment scenario");
        }
    }

    getProviderCode(): string { return "mock"; }

    isAvailable(): boolean {
        const env = this.configuration.get("NODE_ENV");
        return (env === "development" || env === "test") && this.configuration.get("COMMERCE_MOCK_ENABLED") === "true";
    }

    readonly catalog: ProviderCatalog = {
        listProducts: async (connection, cursor) => {
            this.requireCatalog(connection, cursor);
            return { items: [catalogProduct], nextCursor: null };
        },
        getProduct: async (connection, productId) => {
            this.requireCatalog(connection);
            if (productId !== catalogProduct.externalProductId) throw new NotFoundException("Mock product not found");
            return catalogProduct;
        },
        listPrices: async (connection, productId, cursor) => {
            this.requireCatalog(connection, cursor);
            await this.catalog.getProduct(connection, productId);
            return { items: catalogPrices, nextCursor: null };
        },
        getPrice: async (connection, priceId) => {
            this.requireCatalog(connection);
            const price = catalogPrices.find(item => item.externalPriceId === priceId);
            if (!price) throw new NotFoundException("Mock price not found");
            return price;
        },
    };

    async quote({ connection, price }: ProviderQuoteRequest) {
        await this.catalog.getProduct(connection, price.externalProductId);
        const matched = await this.catalog.getPrice(connection, price.externalPriceId);
        return { amountMinor: matched.amountMinor, currency: matched.currency,
            subtotalMinor: matched.amountMinor, taxMinor: 0 };
    }

    private requireCatalog(connection: ConnectionRef, cursor?: string) {
        this.requireAvailable();
        if (connection.mode !== this.mode || connection.providerCode !== this.getProviderCode() || cursor) {
            throw new NotFoundException("Mock catalog scope not found");
        }
    }

    async pay(request: PaymentRequest): Promise<PaymentResult> {
        this.requireAvailable();
        const path = this.path(request.paymentId);
        const stored = this.read(path);
        if (stored) return this.paymentResult(request, stored);
        const externalRef = `mock:${request.paymentId}`;
        const expiresAt = request.quote?.expiresAt;
        if (!expiresAt || Date.parse(expiresAt) <= Date.now()) throw new ConflictException("Mock quote expired");
        const pending: MockProviderFixture = { firstPayment: { ...request, status: "pending", externalRef,
            checkout: { type: "mock", paymentId: request.paymentId, expiresAt, execution: this.checkoutMode } }, renewals: [] };
        this.write(path + ".checkout", pending, false);
        if (this.checkoutMode === "automatic") return this.completeCheckout(request);
        return this.query(request);
    }

    async completeCheckout(request: PaymentRequest): Promise<PaymentResult> {
        return this.finishCheckout(request, false);
    }

    async closeCheckout(request: PaymentRequest): Promise<PaymentResult> {
        return this.finishCheckout(request, true);
    }

    private finishCheckout(request: PaymentRequest, closed: boolean): PaymentResult {
        this.requireAvailable();
        const path = this.path(request.paymentId);
        const stored = this.read(path);
        if (stored) return this.paymentResult(request, stored);
        const pending = this.read(path + ".checkout");
        if (!pending) throw new NotFoundException("Mock checkout not found");
        this.paymentResult(request, pending);
        const expired = Date.parse(pending.firstPayment.quote!.expiresAt) <= Date.now();
        const failed = request.attempt === 1 && this.failFirst.has(`${request.appKey}/${request.productCode}`);
        const status = failed || closed || expired ? "failed" : "succeeded";
        const capturedAt = status === "succeeded" ? new Date().toISOString() : null;
        const externalRef = `mock:${request.paymentId}`;
        const firstPayment: PaymentResult = { ...request, status, externalRef, evidence: {
            externalTransactionId: externalRef, amountMinor: request.amountMinor, currency: request.currency,
            externalAttemptId: `mock-attempt:${request.paymentId}`, state: capturedAt ? "captured" : "failed",
            providerStatus: closed ? "canceled" : expired ? "expired" : capturedAt ? "completed" : "failed", capturedAt,
        } };
        const fixture: MockProviderFixture = { firstPayment, renewals: [] };
        if (capturedAt && request.billingInterval) {
            const now = new Date(capturedAt);
            const startsAt = capturedAt;
            const endsAt = periodEnd(now, BILLING_INTERVAL_MONTHS[request.billingInterval]);
            const binding: SubscriptionBinding = { connectionId: request.quote?.connection.connectionId ?? this.connectionId,
                externalSubscriptionId: `mock-sub:${request.paymentId}`,
                appKey: request.appKey, buyer: request.buyer, mode: this.mode };
            fixture.subscription = { ...binding, revision: 1, status: "active", nextChargeAt: endsAt, cancelEffectiveAt: null };
            fixture.initial = { ...binding, kind: "initial", externalTransactionId: firstPayment.externalRef!,
                productCode: request.productCode, amountMinor: request.amountMinor, currency: request.currency, startsAt, endsAt,
                attempts: [{ externalAttemptId: `mock-attempt:${request.paymentId}`, status: "succeeded", paidAt: startsAt }] };
        }
        this.write(path, fixture, false);
        return this.paymentResult(request, this.read(path)!);
    }

    async query(request: PaymentRequest): Promise<PaymentResult> {
        this.requireAvailable();
        const path = this.path(request.paymentId);
        const fixture = this.read(path) ?? this.read(path + ".checkout");
        return fixture ? this.paymentResult(request, fixture) : { ...request, status: "pending" };
    }

    readonly refunds = {
        idempotentRequest: true,
        request: async (request: RefundRequest): Promise<RefundEvidence> => {
            this.requireCatalog(request.connection);
            const fixture: MockRefundFixture = { request, availableAt: Date.now() + this.refundDelay, outcome: "approved" };
            this.write(this.refundPath(request), fixture, false);
            return (await this.refunds.query(request))!;
        },
        query: async (request: RefundRequest): Promise<RefundEvidence | null> => {
            this.requireCatalog(request.connection);
            const fixture = this.read<MockRefundFixture>(this.refundPath(request));
            if (!fixture) return null;
            const original = fixture.request;
            if (original.connection.connectionId !== request.connection.connectionId || original.connection.appKey !== request.connection.appKey ||
                original.externalTransactionId !== request.externalTransactionId || original.refundId !== request.refundId ||
                original.amountMinor !== request.amountMinor || original.currency !== request.currency || original.reason !== request.reason) {
                throw new ConflictException("Mock refund request conflicts with the recorded request");
            }
            return { amountMinor: original.amountMinor, currency: original.currency, externalTransactionId: original.externalTransactionId,
                externalRefundId: `mock-refund:${original.refundId}`,
                status: fixture.availableAt > Date.now() ? "pending_approval" : fixture.outcome };
        },
    };

    verifyNotification(connection: ConnectionRef, rawBody: Uint8Array, signature: string): ProviderNotification | null {
        this.requireCatalog(connection);
        const secret = this.configuration.get<string>("COMMERCE_MOCK_WEBHOOK_SECRET");
        const format = /^(\d{10})\.([a-f0-9]{64})$/.exec(signature);
        if (!secret || !format || Math.abs(Date.now() - Number(format[1]) * 1000) > 300_000) return null;
        const scope = JSON.stringify([connection.appKey, connection.connectionId, connection.mode, format[1]]);
        const expected = createHmac("sha256", secret).update(scope).update(rawBody).digest();
        if (!timingSafeEqual(expected, Buffer.from(format[2], "hex"))) return null;
        let event: Partial<ProviderNotification>;
        try { event = JSON.parse(Buffer.from(rawBody).toString("utf8")); }
        catch { return null; }
        const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
        if (!event || !uuid.test(event.eventId ?? "") || !uuid.test(event.orderNo ?? "") ||
            !uuid.test(event.paymentId ?? "") || !["payment", "refund"].includes(event.kind ?? "")) return null;
        return event as ProviderNotification;
    }

    async getSubscription(binding: SubscriptionBinding): Promise<ProviderSubscription> {
        return this.requireFixture(binding).fixture.subscription!;
    }

    async listRenewals(binding: SubscriptionBinding): Promise<ProviderSubscriptionTransaction[]> {
        return this.requireFixture(binding).fixture.renewals;
    }

    async cancelAtPeriodEnd(binding: SubscriptionBinding): Promise<ProviderSubscription> {
        const { path, fixture } = this.requireFixture(binding);
        const current = fixture.subscription!;
        if (current.cancelEffectiveAt || current.status === "canceled") return current;
        if (!current.nextChargeAt) throw new ConflictException("Mock subscription has no next billing boundary");
        const snapshot = { ...current, revision: current.revision + 1, cancelEffectiveAt: current.nextChargeAt, nextChargeAt: null };
        this.write(path, { ...fixture, subscription: snapshot }, true);
        return snapshot;
    }

    private paymentResult(request: PaymentRequest, fixture: MockProviderFixture): PaymentResult {
        const result = fixture.firstPayment;
        if (request.orderNo !== result.orderNo || request.appKey !== result.appKey ||
            request.buyer.realmKey !== result.buyer.realmKey || request.buyer.userId !== result.buyer.userId ||
            request.quote?.connection.connectionId !== result.quote?.connection.connectionId ||
            request.quote?.quoteId !== result.quote?.quoteId || request.amountMinor !== result.amountMinor || request.currency !== result.currency ||
            request.billingInterval !== result.billingInterval ||
            (request.externalRef && request.externalRef !== result.externalRef)) {
            throw new ConflictException("Mock payment reference conflicts");
        }
        return fixture.subscription && fixture.initial ?
            { ...result, initialSubscription: { subscription: fixture.subscription, transaction: fixture.initial } } : result;
    }

    private requireAvailable() {
        if (!this.isAvailable()) throw new ForbiddenException("Mock payment is disabled");
    }

    private requireFixture(binding: SubscriptionBinding) {
        this.requireAvailable();
        if (binding.mode !== this.mode ||
            !binding.externalSubscriptionId.startsWith("mock-sub:")) throw new NotFoundException("Mock subscription not found");
        const path = this.path(binding.externalSubscriptionId.slice("mock-sub:".length));
        const fixture = this.read(path);
        const snapshot = fixture?.subscription;
        if (!fixture || !snapshot || snapshot.connectionId !== binding.connectionId ||
            snapshot.appKey !== binding.appKey || snapshot.buyer.realmKey !== binding.buyer.realmKey ||
            snapshot.buyer.userId !== binding.buyer.userId || snapshot.externalSubscriptionId !== binding.externalSubscriptionId) {
            throw new NotFoundException("Mock subscription not found");
        }
        return { path, fixture };
    }

    private path(paymentId: string): string {
        return join(this.directory, createHash("sha256").update(paymentId).digest("hex") + ".json");
    }

    private refundPath(request: RefundRequest): string {
        return this.path(`refund:${request.connection.connectionId}:${request.refundId}`);
    }

    private read<T = MockProviderFixture>(path: string): T | undefined {
        try {
            return JSON.parse(readFileSync(path, "utf8"));
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        }
    }

    private write(path: string, fixture: MockProviderFixture | MockRefundFixture, replace: boolean): void {
        mkdirSync(this.directory, { recursive: true, mode: 0o700 });
        const temporary = path + "." + randomUUID();
        writeFileSync(temporary, JSON.stringify(fixture), { flag: "wx", mode: 0o600 });
        if (replace) {
            try { renameSync(temporary, path); }
            catch (error) { unlinkSync(temporary); throw error; }
            return;
        }
        try {
            linkSync(temporary, path);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        } finally {
            unlinkSync(temporary);
        }
    }
}
