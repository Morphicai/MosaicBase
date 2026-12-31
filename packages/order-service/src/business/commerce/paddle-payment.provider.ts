import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { readFileSync } from "node:fs";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { CheckoutAction, ConnectionRef, PaymentProvider, PaymentRequest, PaymentResult, PriceSource, ProviderCatalog, ProviderConnection, ProviderPricePreviewRequest, ProviderQuoteRequest, SubscriptionBinding, SubscriptionPaymentProvider } from "@mosaic-base/commerce-contract";
import { PaddleCatalog, PaddleProviderError } from "@mosaic-base/commerce-provider-paddle/server";
import { effectiveConnectionOrigins, findApprovedExecutionOrigin } from "./commerce-checkout-claim";

interface PaddleDeploymentConnection {
    appKey: string;
    connectionId: string;
    mode: "sandbox" | "live";
    sellerId: string;
    apiKeyEnv: string;
    webhookSecretEnv?: string;
    clientToken?: string;
    clientTokenId?: string;
    notificationId?: string;
    webhookUrl?: string;
}

@Injectable()
export class PaddlePaymentProvider implements SubscriptionPaymentProvider {
    readonly mode = "sandbox";
    readonly modes = ["sandbox", "live"] as const;
    readonly priceSources: readonly PriceSource[] = ["provider"];
    readonly catalog: ProviderCatalog;
    readonly refunds: NonNullable<PaymentProvider["refunds"]> = {
        request: request => this.call(() => this.paddle.requestRefund(request)),
        query: request => this.call(() => this.paddle.lookupRefund(request)),
        list: (connection, externalTransactionId) => this.call(() => this.paddle.listRefunds(connection, externalTransactionId)),
    };
    private readonly accounts = new Map<string, PaddleDeploymentConnection>();
    private readonly paddle: PaddleCatalog;

    constructor(private readonly config: ConfigService) {
        const entries: PaddleDeploymentConnection[] = JSON.parse(config.get("COMMERCE_PADDLE_CONNECTIONS") || "[]");
        for (const entry of entries) {
            const key = this.connectionKey(entry);
            if (this.accounts.has(key) || !/^[a-z][a-z0-9-]{0,49}$/.test(entry.appKey) ||
                !/^[a-z0-9][a-z0-9:-]{0,79}$/.test(entry.connectionId) || !/^slr_[a-z0-9]{26}$/.test(entry.sellerId) ||
                !this.modes.includes(entry.mode) || !/^COMMERCE_PADDLE_[A-Z0-9_]+_API_KEY$/.test(entry.apiKeyEnv) ||
                (entry.webhookSecretEnv !== undefined && !/^COMMERCE_PADDLE_[A-Z0-9_]+_WEBHOOK_SECRET$/.test(entry.webhookSecretEnv)) ||
                (entry.mode !== "sandbox" && entry.apiKeyEnv === "COMMERCE_PADDLE_SANDBOX_API_KEY")) {
                throw new Error("Invalid Paddle deployment connection configuration");
            }
            this.accounts.set(key, entry);
        }
        this.paddle = new PaddleCatalog(connection => {
            const entry = this.accounts.get(this.connectionKey(connection));
            const apiKey = entry && this.readApiKey(config, entry);
            return entry && apiKey ? { sellerId: entry.sellerId, apiKey } : undefined;
        });
        this.catalog = {
            listProducts: (connection, cursor) => this.call(() => this.paddle.listProducts(connection, cursor)),
            listPrices: (connection, productId, cursor) => this.call(() => this.paddle.listPrices(connection, productId, cursor)),
            getProduct: (connection, productId) => this.call(() => this.paddle.getProduct(connection, productId)),
            getPrice: (connection, priceId) => this.call(() => this.paddle.getPrice(connection, priceId)),
        };
    }

    getProviderCode(): string { return "paddle"; }
    isAvailable(): boolean { return this.accounts.size > 0; }

    inspectConnection(connection: ConnectionRef) {
        return this.call(() => this.paddle.inspectConnection(connection));
    }

    quote(request: ProviderQuoteRequest) {
        return this.call(() => this.paddle.quote(request));
    }

    previewPrice(request: ProviderPricePreviewRequest) {
        return this.call(() => this.paddle.previewPrice(request));
    }

    private checkoutSettings(connection: ProviderConnection) {
        const entry = this.accounts.get(this.connectionKey(connection));
        const origins = effectiveConnectionOrigins(connection).map(item => item.origin);
        const mode = connection.mode;
        const apiKey = entry && this.readApiKey(this.config, entry);
        if (!entry || (mode !== "sandbox" && mode !== "live") || !origins.length ||
            origins.some(origin => !origin.startsWith("https://")) ||
            !entry.clientToken?.startsWith(mode === "sandbox" ? "test_" : "live_") || !entry.webhookSecretEnv ||
            !apiKey || connection.accountId !== entry.sellerId) {
            throw new PaddleProviderError("configuration", "Paddle checkout and notifications must be configured for this merchant and environment");
        }
        const webhookSecret = this.readCredential(this.config, entry.webhookSecretEnv);
        if (!webhookSecret) throw new PaddleProviderError("configuration", "Paddle webhook secret is unavailable");
        if (mode === "live") {
            let url: URL | null = null;
            try { if (entry.webhookUrl) url = new URL(entry.webhookUrl); }
            catch { throw new PaddleProviderError("configuration", "Invalid Paddle Live notification URL"); }
            const path = `/api/commerce/v1/webhooks/paddle/${encodeURIComponent(entry.appKey)}/${encodeURIComponent(entry.connectionId)}`;
            if (!entry.clientTokenId || !entry.notificationId || !url || url.protocol !== "https:" ||
                url.pathname !== path || url.username || url.password || url.search || url.hash) {
                throw new PaddleProviderError("configuration", "Paddle Live client token ID and notification destination are required");
            }
        }
        return { entry, origins, apiKey, webhookSecret };
    }

    salesConfiguration(connection: ProviderConnection): string | null {
        try {
            const { entry, apiKey, webhookSecret } = this.checkoutSettings(connection);
            return createHmac("sha256", apiKey).update(JSON.stringify([
                2, entry.appKey, entry.connectionId, entry.sellerId, entry.mode, entry.apiKeyEnv, entry.webhookSecretEnv,
                entry.clientToken, entry.clientTokenId, entry.notificationId, entry.webhookUrl, webhookSecret,
                connection.checkoutOrigin, effectiveConnectionOrigins(connection),
            ])).digest("hex");
        } catch {
            return null;
        }
    }

    operationConfiguration(connection: ConnectionRef) {
        const entry = this.accounts.get(this.connectionKey(connection));
        if (!entry || entry.sellerId !== connection.accountId) return { api: false, notification: false };
        const exists = (name?: string) => {
            try { return !!name && !!this.readCredential(this.config, name); }
            catch { return false; }
        };
        return { api: exists(entry.apiKeyEnv), notification: exists(entry.webhookSecretEnv) };
    }

    recoveryPermissions(connection: ConnectionRef) {
        return this.call(() => this.paddle.recoveryPermissions(connection));
    }

    async validateSales(connection: ProviderConnection): Promise<void> {
        await this.call(async () => {
            const { entry, origins, webhookSecret } = this.checkoutSettings(connection);
            await this.paddle.validateCheckout(connection);
            if (entry.mode === "live") {
                await this.paddle.validateLiveCheckout(connection, origins, {
                    clientTokenId: entry.clientTokenId!, clientToken: entry.clientToken!,
                    notificationId: entry.notificationId!, webhookUrl: entry.webhookUrl!, webhookSecret,
                });
            }
        });
    }

    async preparePayment(request: PaymentRequest, checkoutUrl: string) {
        const prepared = await this.call(() => this.paddle.preparePayment(request, checkoutUrl));
        return { identity: prepared.identity, submit: () => this.call(prepared.submit) };
    }

    async pay(): Promise<PaymentResult> {
        throw new ConflictException("Paddle payment requires a reserved checkout");
    }

    checkoutAction(connection: ProviderConnection, result: PaymentResult): Extract<CheckoutAction, { type: "paddle" }> | undefined {
        const clientToken = this.accounts.get(this.connectionKey(connection))?.clientToken;
        const origins = effectiveConnectionOrigins(connection);
        const mode = connection.mode;
        if ((mode !== "sandbox" && mode !== "live") || !clientToken?.startsWith(mode === "sandbox" ? "test_" : "live_") ||
            result.mode !== mode || (mode === "live" && result.billingInterval) || !origins.length ||
            !result.externalRef || result.verification === "review" || result.status !== "pending" ||
            result.evidence?.state !== "pending" || result.evidence.providerStatus !== "billed") return;
        let resolvedOrigin = connection.checkoutOrigin ?? origins[0].origin;
        if (result.checkoutReturnUrl) {
            try {
                const candidateOrigin = new URL(result.checkoutReturnUrl).origin;
                const approved = findApprovedExecutionOrigin(connection, candidateOrigin);
                if (!approved) return;
                resolvedOrigin = approved.origin;
            } catch {
                return;
            }
        }
        return {
            type: "paddle",
            transactionId: result.externalRef,
            clientToken,
            mode,
            origin: resolvedOrigin,
            paymentId: result.paymentId,
            orderNo: result.orderNo,
            ...(result.quote?.expiresAt ? { expiresAt: result.quote.expiresAt } : {}),
        };
    }

    query(request: PaymentRequest): Promise<PaymentResult> {
        return this.call(() => this.paddle.lookupPayment(request));
    }

    getSubscription(binding: SubscriptionBinding, originalPayment?: PaymentRequest) {
        return this.call(() => this.paddle.getSubscription(binding, originalPayment));
    }

    listRenewals(binding: SubscriptionBinding, originalPayment?: PaymentRequest) {
        return this.call(() => this.paddle.listRenewals(binding, originalPayment));
    }

    cancelAtPeriodEnd(binding: SubscriptionBinding, originalPayment?: PaymentRequest) {
        return this.call(() => this.paddle.cancelAtPeriodEnd(binding, originalPayment));
    }

    readNotification(connection: ConnectionRef, body: Buffer, signature: string) {
        const entry = this.accounts.get(this.connectionKey(connection));
        const secret = entry?.sellerId === connection.accountId && entry?.webhookSecretEnv &&
            this.readCredential(this.config, entry.webhookSecretEnv);
        const fields = signature.split(";").map(part => part.trim());
        const timestamps = fields.filter(part => /^ts=\d+$/.test(part));
        const timestamp = timestamps[0]?.slice(3);
        if (!secret || timestamps.length !== 1 || Math.abs(Date.now() / 1000 - Number(timestamp)) > 5) return null;
        const expected = createHmac("sha256", secret).update(timestamp + ":").update(body).digest();
        if (!fields.some(part => /^h1=[a-f0-9]{64}$/i.test(part) &&
            timingSafeEqual(expected, Buffer.from(part.slice(3), "hex")))) return null;
        try {
            return JSON.parse(body.toString("utf8")) as {
                event_id?: string; event_type?: string;
                data?: { id?: string; transaction_id?: string; subscription_id?: string; origin?: string; action?: string; reason?: string;
                    custom_data?: { mosaic?: { appId?: string; attemptId?: string; connectionId?: string } } };
            };
        } catch {
            return null;
        }
    }

    private readApiKey(config: ConfigService, entry: PaddleDeploymentConnection): string | undefined {
        return this.readCredential(config, entry.apiKeyEnv);
    }

    private readCredential(config: ConfigService, name: string): string | undefined {
        const file = config.get<string>(name + "_FILE");
        if (!file) return config.get<string>(name);
        try {
            return readFileSync(file, "utf8").trim() || undefined;
        } catch {
            throw new PaddleProviderError("configuration", name.endsWith("_API_KEY") ?
                "Paddle API key file unavailable" : "Paddle webhook secret file unavailable");
        }
    }

    private connectionKey({ appKey, connectionId, mode }: Pick<ConnectionRef, "appKey" | "connectionId" | "mode">) {
        return JSON.stringify([appKey, connectionId, mode]);
    }

    private async call<T>(work: () => Promise<T>): Promise<T> {
        try { return await work(); }
        catch (error) {
            if (!(error instanceof PaddleProviderError)) throw new ServiceUnavailableException("Paddle response could not be verified");
            if (error.kind === "invalid") throw new BadRequestException(error.message);
            if (error.kind === "missing") throw new NotFoundException(error.message);
            if (error.kind === "configuration") throw new ConflictException(error.message);
            throw new ServiceUnavailableException({ message: error.message, lookupIssue: error.lookupIssue });
        }
    }
}
