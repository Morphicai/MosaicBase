import { BadRequestException, ConflictException, ForbiddenException, HttpStatus, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import { isBillingInterval, isMoney, supportsSubscriptions } from "@mosaic-base/commerce-contract";
import type { BillingContact, Buyer, ChannelOption, ChannelPricing, ConnectionExecutionOrigin, Money, PaymentMode, ProductTerms, ProviderPrice } from "@mosaic-base/commerce-contract";
import { matchShellReservedRoute } from "@mosaic-base/common/dist/utils/route-pattern";
import { EntityManager } from "typeorm";
import { PaymentProviderRegistry } from "../order/services/payment-provider-registry.service";
import { CommerceDatabase, isUniqueViolation } from "./commerce.database";
import { currencyAllowed, localizedProduct, quotedProductTerms } from "./commerce-markets";
import { validateCommerceExtensions } from "./commerce-extensions";
import { CommerceBuyerError } from "./commerce-buyer-error";
import type { ChannelBindingDto, CreateConnectionDto, CreateQuoteDto, PrepareTransactionDto, UpdateConnectionExecutionOriginsDto } from "./commerce.dto";
import { CommerceAppAudit, CommerceAppRecord, CommerceChannelBinding, CommerceProduct, CommerceProviderConnection, CommerceQuote } from "./commerce.entity";
import { effectiveConnectionOrigins } from "./commerce-checkout-claim";
import { PaddlePaymentProvider } from "./paddle-payment.provider";

export async function requireConnection(manager: EntityManager, appKey: string, connectionId: string) {
    const connection = await manager.findOne(CommerceProviderConnection, { appKey, connectionId });
    if (!connection) throw new NotFoundException("Payment connection not found");
    return connection;
}

export async function requireProduct(manager: EntityManager, appKey: string, productCode: string, lock = false) {
    const product = await manager.findOne(CommerceProduct, { appKey, productCode: productCode.toLowerCase() },
        lock && manager.connection.options.type !== "better-sqlite3" ? { lock: { mode: "pessimistic_write" } } : undefined);
    if (!product) throw new NotFoundException("Product not found");
    return product;
}

function requireMatchingPrice(product: ProductTerms, pricing: Extract<ChannelPricing, { source: "provider" }>,
    price: ProviderPrice, remoteProduct: { externalProductId: string; status: "active" | "archived" }) {
    const expectedPeriod = product.billingInterval;
    const compatiblePeriod = expectedPeriod
        ? price.billingInterval === expectedPeriod
        : product.purchaseType === "subscription" ? isBillingInterval(price.billingInterval) : price.billingInterval === null;
    if (remoteProduct.externalProductId !== pricing.externalProductId || remoteProduct.status !== "active" ||
        price.externalProductId !== pricing.externalProductId || price.externalPriceId !== pricing.externalPriceId ||
        price.status !== "active" || price.purchaseType !== product.purchaseType || !compatiblePeriod ||
        price.hasTrial || !isMoney(price)) throw new ConflictException("Provider price does not match the product terms");
}

export function canSellInEnvironment(mode: PaymentMode) {
    return process.env.NODE_ENV === "production" ? mode === "live" : mode !== "live";
}

type ValidatedOption = NonNullable<CommerceChannelBinding["priceOptions"]>[number];

type OptionCheck = { status: "verified" | "mismatch" | "unavailable"; remote: Awaited<ReturnType<CommerceChannelsService["checkPrice"]>> | null };

type SaleChannel = { option: ChannelOption; binding: CommerceChannelBinding; connection: CommerceProviderConnection };
const demoAddress = { countryCode: "US", postalCode: "10001" } as const;

function isBuiltinPaddle(connection: CommerceProviderConnection) {
    return connection.providerCode === "paddle" && !connection.capability;
}

function supportsPurchaseType(connection: CommerceProviderConnection, purchaseType: ProductTerms["purchaseType"]) {
    return purchaseType !== "subscription" || !isBuiltinPaddle(connection) || connection.mode === "sandbox";
}

function supportsDemoBilling(product: Pick<ProductTerms, "purchaseType">, connection: CommerceProviderConnection,
    billingInterval: ProductTerms["billingInterval"]) {
    return !connection.capability && connection.providerCode === "paddle" && connection.mode === "sandbox" &&
        (product.purchaseType === "one_time" && !billingInterval || product.purchaseType === "subscription" && billingInterval === "month");
}

function isExternalRedirectConnection(
    connection: Pick<CommerceProviderConnection, "providerCode" | "capability" | "mode">,
    provider: { preparePayment?: unknown } | null,
): boolean {
    return connection.providerCode !== "paddle" && !connection.capability && connection.mode !== "mock" && !provider?.preparePayment;
}

function validRecoveryPath(path: string): boolean {
    if (typeof path !== "string" || !path.length || path.length > 255 || !path.startsWith("/") || path.startsWith("//") ||
        path.includes("?") || path.includes("#") || path.includes("..") || matchShellReservedRoute(path)) {
        return false;
    }
    const segments = path.slice(1).split("/");
    let orderCount = 0;
    let checkoutCount = 0;
    for (const part of segments) {
        if (part === "{orderNo}") {
            orderCount += 1;
        } else if (part === "{checkoutId}") {
            checkoutCount += 1;
        } else if (!/^[a-zA-Z0-9_-]+$/.test(part)) {
            return false;
        }
    }
    return orderCount <= 1 && checkoutCount <= 1;
}

export function normalizeExecutionOrigins(entries: ConnectionExecutionOrigin[]): ConnectionExecutionOrigin[] {
    const seen = new Set<string>();
    const normalized: ConnectionExecutionOrigin[] = [];
    for (const entry of entries) {
        let parsed: URL;
        try {
            parsed = new URL(entry.origin);
        } catch {
            throw new BadRequestException("Execution origin must be an exact HTTPS origin");
        }
        if (parsed.protocol !== "https:" || parsed.origin !== entry.origin || parsed.username || parsed.password ||
            entry.origin.includes("*")) {
            throw new BadRequestException("Execution origin must be an exact HTTPS origin without wildcards");
        }
        if (seen.has(parsed.origin)) {
            throw new BadRequestException("Duplicate execution origin");
        }
        seen.add(parsed.origin);
        const recoveryPath = entry.recoveryPath?.trim() || null;
        if (recoveryPath !== null && !validRecoveryPath(recoveryPath)) {
            throw new BadRequestException("Invalid execution recovery path");
        }
        normalized.push({ origin: parsed.origin, ...(recoveryPath ? { recoveryPath } : {}) });
    }
    return normalized;
}

@Injectable()
export class CommerceChannelsService {
    private readonly displayPrices = new Map<string, { revision: string; expiresAt: number;
        result: Promise<OptionCheck & { checkoutPrice?: Money }>;
        settled?: OptionCheck & { checkoutPrice?: Money } }>();

    constructor(private readonly db: CommerceDatabase, private readonly providers: PaymentProviderRegistry) {}

    private async providerFor(connection: CommerceProviderConnection) {
        const provider = await this.providers.forConnection(connection);
        if (!(provider.modes ?? [provider.mode]).includes(connection.mode)) {
            throw new ConflictException("Provider is unavailable in this environment");
        }
        return provider;
    }

    connections(appKey: string) {
        return this.db.read(manager => manager.find(CommerceProviderConnection, { where: { appKey }, order: { accountLabel: "ASC" } }));
    }

    async capabilities(connections: CommerceProviderConnection[]) {
        const providers = this.providers.capabilities();
        for (const connection of connections.filter(item => item.capability)) {
            try {
                const provider = await this.providerFor(connection);
                providers.push({ providerCode: connection.providerCode, modes: provider.modes ?? [provider.mode],
                    priceSources: provider.priceSources ?? [], catalog: Boolean(provider.catalog) });
            } catch {
                // Keep persisted connections visible when their release is unavailable.
            }
        }
        return providers;
    }

    candidates() {
        return this.providers.candidates();
    }

    async createConnection(appKey: string, input: CreateConnectionDto, actor = "system") {
        const executionOrigins = input.executionOrigins !== undefined ? normalizeExecutionOrigins(input.executionOrigins) : null;
        const checkoutOrigin = input.checkoutOrigin ?? executionOrigins?.[0]?.origin ?? null;
        const connection: CommerceProviderConnection = { ...input, appKey, accountLabel: input.accountLabel.trim(),
            checkoutOrigin, executionOrigins, salesRevision: 0 };
        if (!connection.accountLabel || (connection.checkoutOrigin && (
            !connection.checkoutOrigin.startsWith("https://") ||
            connection.checkoutOrigin.includes("*") ||
            new URL(connection.checkoutOrigin).origin !== connection.checkoutOrigin))) {
            throw new BadRequestException("Connection needs an account label and an exact HTTPS checkout origin");
        }
        if (isBuiltinPaddle(connection) && connection.mode === "live" && connection.salesEnabled) {
            throw new BadRequestException("Create the Paddle Live connection paused, then verify and enable it");
        }
        if (connection.capability && (!connection.accountId || !canSellInEnvironment(connection.mode) || connection.salesEnabled)) {
            throw new BadRequestException("A dynamic connection must start paused with a merchant in this environment");
        }
        const provider = await this.providerFor(connection);
        if (executionOrigins && checkoutOrigin && !isExternalRedirectConnection(connection, provider) &&
            !executionOrigins.some(item => item.origin === checkoutOrigin)) {
            throw new BadRequestException("Primary checkoutOrigin must be listed in executionOrigins");
        }
        if (provider.inspectConnection) {
            const result = await provider.inspectConnection(connection);
            if (connection.capability && result.accountId !== connection.accountId) throw new ConflictException("Provider merchant does not match");
            connection.accountId = result.accountId;
        }
        if (connection.salesEnabled) connection.salesCheck = await this.validateSales(connection);
        try {
            await this.db.storefrontWrite(async manager => {
                await manager.insert(CommerceProviderConnection, connection);
                await manager.insert(CommerceAppAudit, {
                    id: randomUUID(),
                    appKey,
                    actor,
                    createdAt: new Date().toISOString(),
                    configuration: {
                        action: "connection_created",
                        connectionId: connection.connectionId,
                        providerCode: connection.providerCode,
                        mode: connection.mode,
                        accountId: connection.accountId,
                        checkoutOrigin: connection.checkoutOrigin,
                        executionOrigins: connection.executionOrigins,
                        salesEnabled: connection.salesEnabled,
                        salesRevision: connection.salesRevision,
                    } as unknown as CommerceAppRecord,
                });
            });
        } catch (error) {
            if (isUniqueViolation(error)) throw new ConflictException("Payment connection already exists");
            throw error;
        }
        return connection;
    }

    async setSalesEnabled(appKey: string, connectionId: string, salesEnabled: boolean, actor = "system") {
        const key = { appKey, connectionId };
        const connection = await this.db.storefrontWrite(async manager => {
            await manager.update(CommerceProviderConnection, key, {
                salesRevision: () => "sales_revision + 1",
                ...(!salesEnabled ? { salesEnabled: false } : {}),
            });
            const current = await requireConnection(manager, appKey, connectionId);
            if (!salesEnabled) {
                await manager.insert(CommerceAppAudit, {
                    id: randomUUID(),
                    appKey,
                    actor,
                    createdAt: new Date().toISOString(),
                    configuration: {
                        action: "connection_sales_disabled",
                        connectionId,
                        providerCode: current.providerCode,
                        mode: current.mode,
                        salesEnabled: false,
                        salesRevision: current.salesRevision,
                    } as unknown as CommerceAppRecord,
                });
            }
            return current;
        });
        if (!salesEnabled) return connection;

        const salesCheck = await this.checkSales(connection);
        const salesRevision = connection.salesRevision + 1;
        const update = await this.db.storefrontWrite(async manager => {
            const res = await manager.update(CommerceProviderConnection,
                { ...key, salesRevision: connection.salesRevision }, { salesRevision, salesCheck, salesEnabled: salesCheck.passed });
            if (res.affected) {
                await manager.insert(CommerceAppAudit, {
                    id: randomUUID(),
                    appKey,
                    actor,
                    createdAt: new Date().toISOString(),
                    configuration: {
                        action: salesCheck.passed ? "connection_sales_enabled" : "connection_sales_check_failed",
                        connectionId,
                        providerCode: connection.providerCode,
                        mode: connection.mode,
                        salesEnabled: salesCheck.passed,
                        salesRevision,
                    } as unknown as CommerceAppRecord,
                });
            }
            return res;
        });
        if (!update.affected) throw new ConflictException("A newer sales command superseded this check. Refresh and retry");
        if (!salesCheck.passed) throw new ConflictException("Connection readiness checks failed");
        return { ...connection, salesEnabled, salesCheck, salesRevision };
    }

    async setExecutionOrigins(appKey: string, connectionId: string, input: UpdateConnectionExecutionOriginsDto, actor: string) {
        const normalized = normalizeExecutionOrigins(input.executionOrigins);
        const connection = await this.db.read(manager => requireConnection(manager, appKey, connectionId));
        if (input.expectedSalesRevision !== undefined && connection.salesRevision !== input.expectedSalesRevision) {
            throw new ConflictException("Connection settings changed. Refresh and retry");
        }
        const provider = await Promise.resolve().then(() => this.providers.forConnection(connection)).catch(() => null);
        const preservesExternalRedirectOrigin = Boolean(connection.checkoutOrigin && isExternalRedirectConnection(connection, provider));
        const checkoutOrigin = preservesExternalRedirectOrigin ? connection.checkoutOrigin : (normalized[0]?.origin ?? null);
        const candidate: CommerceProviderConnection = {
            ...connection,
            executionOrigins: normalized,
            checkoutOrigin,
            salesCheck: null,
        };
        if (connection.salesEnabled) {
            candidate.salesCheck = await this.validateSales(candidate);
        }
        const nextRevision = connection.salesRevision + 1;
        await this.db.storefrontWrite(async manager => {
            const updated = await manager.update(CommerceProviderConnection,
                { appKey, connectionId, salesRevision: connection.salesRevision },
                { executionOrigins: normalized, checkoutOrigin, salesCheck: candidate.salesCheck, salesRevision: nextRevision });
            if (!updated.affected) throw new ConflictException("Connection settings changed. Refresh and retry");
            await manager.insert(CommerceAppAudit, {
                id: randomUUID(),
                appKey,
                actor,
                createdAt: new Date().toISOString(),
                configuration: {
                    connectionId,
                    providerCode: connection.providerCode,
                    mode: connection.mode,
                    checkoutOrigin,
                    executionOrigins: normalized,
                    salesRevision: nextRevision,
                } as unknown as CommerceAppRecord,
            });
        });
        return { ...candidate, salesRevision: nextRevision };
    }

    async checkConnection(appKey: string, connectionId: string) {
        const connection = await this.db.storefrontWrite(async manager => {
            await manager.update(CommerceProviderConnection, { appKey, connectionId }, { salesRevision: () => "sales_revision + 1" });
            return requireConnection(manager, appKey, connectionId);
        });
        const salesCheck = await this.checkSales(connection);
        const update = await this.db.storefrontWrite(manager => manager.update(CommerceProviderConnection,
            { appKey, connectionId, salesRevision: connection.salesRevision }, { salesCheck }));
        if (!update.affected) throw new ConflictException("Sales changed during this check. Refresh and retry");
        return salesCheck;
    }

    async connectionDetails(appKey: string, connectionId: string) {
        const connection = await this.db.read(manager => requireConnection(manager, appKey, connectionId));
        const provider = await Promise.resolve().then(() => this.providerFor(connection)).catch(() => null);
        const release = await Promise.resolve().then(() => this.providers.release(connection)).catch(() => ({ selected: null, loaded: null }));
        const paddle = provider instanceof PaddlePaymentProvider ? provider : null;
        const capabilities = provider ? {
            catalog: !!provider.catalog,
            quote: Boolean(provider.quote || provider.priceSources?.includes("mosaic")),
            checkout: typeof provider.pay === "function",
            query: typeof provider.query === "function",
            notifications: !!paddle || !!provider.verifyNotification || !!connection.capability,
            refunds: !!provider.refunds,
            subscriptions: supportsPurchaseType(connection, "subscription") && supportsSubscriptions(provider),
            priceSources: provider.priceSources ?? [],
        } : null;
        const readyForSales = await this.assertSalesRelease(connection).then(() => true, () => false);
        const checked = connection.salesCheck;
        const approvedConfiguration = paddle?.salesConfiguration(connection);
        const currentCheck = checked &&
            (!connection.capability || (checked.version === release.selected && checked.version === release.loaded)) &&
            (!paddle || (!!approvedConfiguration && checked.configuration === approvedConfiguration)) ? checked : null;
        const local = paddle?.operationConfiguration(connection);
        const observed = (supported: boolean, configured: boolean, key?: string) => {
            if (!provider) return "unavailable";
            if (!supported) return "unsupported";
            if (!configured) return "unavailable";
            const check = currentCheck?.checks.find(item => item.key === key);
            return check ? (check.passed ? "verified" : "unavailable") : "unchecked";
        };
        const forSale = (supported: boolean) => {
            if (!provider) return "unavailable";
            if (!supported) return "unsupported";
            if (!readyForSales) return "unavailable";
            return connection.salesEnabled ? "ready" : "paused";
        };
        const liveNotificationsVerified = paddle && connection.mode === "live" &&
            currentCheck?.checks.some(check => check.key === "provider_configuration" && check.passed);
        const operationReadiness = {
            catalog: observed(!!capabilities?.catalog, local?.api ?? true, "catalog"),
            quote: forSale(!!capabilities?.quote),
            checkout: forSale(!!capabilities?.checkout),
            query: observed(!!capabilities?.query, local?.api ?? true, paddle && connection.mode !== "live" ? undefined : "transaction_lookup"),
            notifications: observed(!!capabilities?.notifications, local?.notification ?? true,
                !paddle ? "events" : liveNotificationsVerified ? "provider_configuration" : undefined),
            refunds: observed(!!capabilities?.refunds, local?.api ?? true, "refund"),
            subscriptions: forSale(!!capabilities?.subscriptions),
        };
        return { ...connection, effectiveExecutionOrigins: effectiveConnectionOrigins(connection), release, capabilities,
            readyForSales, operationReadiness };
    }

    private async validateSales(connection: CommerceProviderConnection) {
        const check = await this.checkSales(connection);
        if (!check.passed) throw new ConflictException("Connection readiness checks failed");
        return check;
    }

    private async checkSales(connection: CommerceProviderConnection): Promise<NonNullable<CommerceProviderConnection["salesCheck"]>> {
        const checks: { key: string; passed: boolean }[] = [{ key: "environment", passed: canSellInEnvironment(connection.mode) }];
        let version: string | null = null;
        let configuration: string | undefined;
        const run = async (key: string, check: () => Promise<boolean>) => {
            checks.push({ key, passed: await check().catch(() => false) });
        };
        const provider = await Promise.resolve().then(() => this.providerFor(connection)).catch(() => null);
        checks.push({ key: "available", passed: !!provider });
        if (provider) {
            let transactionLookupReady = typeof provider.query === "function";
            if (provider instanceof PaddlePaymentProvider) {
                configuration = provider.salesConfiguration(connection) ?? undefined;
                checks.push({ key: "checkout", passed: !!configuration });
                if (connection.mode === "live") {
                    const permissions = await provider.recoveryPermissions(connection).catch(() => null);
                    transactionLookupReady = permissions?.query === true;
                    checks.push({ key: "refund", passed: permissions?.refund === true });
                }
            }
            if (connection.capability) {
                await run("approved_release", async () => {
                    const release = await this.providers.release(connection);
                    version = release.loaded;
                    return !!release.loaded && release.loaded === release.selected;
                });
                const result = await provider.inspectConnection?.(connection).catch(() => null);
                checks.push({ key: "merchant", passed: !!result && result.accountId === connection.accountId },
                    { key: "checkout", passed: result?.checkoutReady === true },
                    { key: "events", passed: result?.eventsReady === true });
                transactionLookupReady = transactionLookupReady && result?.transactionLookupReady === true;
            }
            checks.push({ key: "transaction_lookup", passed: transactionLookupReady });
            if (provider.validateSales) await run("provider_configuration", async () => { await provider.validateSales!(connection); return true; });
            if (provider.catalog) await run("catalog", async () => { await provider.catalog!.listProducts(connection); return true; });
            if (provider instanceof PaddlePaymentProvider && configuration !== (provider.salesConfiguration(connection) ?? undefined)) {
                checks.push({ key: "configuration_changed", passed: false });
            }
        }
        return { checkedAt: new Date().toISOString(), passed: checks.every(item => item.passed), version, checks,
            ...(configuration && { configuration }) };
    }

    async assertSalesRelease(connection: CommerceProviderConnection) {
        await this.salesProvider(connection);
    }

    async salesProvider(connection: CommerceProviderConnection) {
        if (!canSellInEnvironment(connection.mode)) throw new ServiceUnavailableException("Connection is unavailable in this environment");
        const provider = await this.providerFor(connection);
        if (provider instanceof PaddlePaymentProvider) {
            const configuration = provider.salesConfiguration(connection);
            const checked = connection.salesCheck;
            const requiresCheck = connection.mode === "live" || Boolean(checked?.configuration);
            if (!configuration || checked?.passed === false || (requiresCheck && checked?.configuration !== configuration)) {
                throw new ServiceUnavailableException("Recheck the Paddle connection before selling");
            }
        }
        if (connection.capability) {
            const release = await this.providers.release(connection);
            if (!release.loaded || release.loaded !== release.selected || !connection.salesCheck?.passed ||
                release.loaded !== connection.salesCheck.version) {
                throw new ServiceUnavailableException("Recheck and enable the currently approved release before selling");
            }
        }
        return provider;
    }

    async reviewBinding(appKey: string, productCode: string, connectionId: string) {
        const { product, connection, binding, app } = await this.db.snapshot(async manager => {
            const product = await requireProduct(manager, appKey, productCode);
            return { product, connection: await requireConnection(manager, appKey, connectionId),
                binding: await manager.findOne(CommerceChannelBinding, { appKey, productCode: product.productCode, connectionId }),
                app: await manager.findOne(CommerceAppRecord, { appKey }) };
        });
        if (!binding) throw new NotFoundException("Product channel not found");

        const saved = binding.priceOptions?.length ? binding.priceOptions :
            [{ priceOptionId: "default", pricing: binding.pricing, billingInterval: product.billingInterval }];
        const options = [];
        for (const option of saved) {
            const check = await this.checkOption(product, connection, option);
            const status = this.optionStatus(option.pricing, check, app);
            options.push({ ...option, ...check, status });
        }
        const releaseReady = !connection.salesEnabled || await this.assertSalesRelease(connection).then(() => true, () => false);
        return {
            checkedAt: new Date().toISOString(),
            available: product.status === "active" && binding.enabled && connection.salesEnabled &&
                app?.salesEnabled !== false && releaseReady && canSellInEnvironment(connection.mode) &&
                options.some(option => option.status === "verified"),
            releaseReady,
            options,
            remote: options.length === 1 ? options[0].remote : null,
        };
    }

    async catalog(appKey: string, connectionId: string, productId?: string, cursor?: string) {
        const connection = await this.db.read(manager => requireConnection(manager, appKey, connectionId));
        const provider = await this.providerFor(connection);
        if (!provider.catalog) throw new BadRequestException("This connection has no supplier catalog");
        return productId ? provider.catalog.listPrices(connection, productId, cursor) : provider.catalog.listProducts(connection, cursor);
    }

    async checkPrice(appKey: string, connectionId: string, externalProductId: string, externalPriceId: string) {
        const connection = await this.db.read(manager => requireConnection(manager, appKey, connectionId));
        return this.readProviderPrice(connection, externalProductId, externalPriceId);
    }

    private async readProviderPrice(connection: CommerceProviderConnection, externalProductId: string, externalPriceId: string) {
        const provider = await this.providerFor(connection);
        if (!provider.catalog) throw new BadRequestException("This connection has no supplier catalog");
        const [product, price] = await Promise.all([provider.catalog.getProduct(connection, externalProductId),
            provider.catalog.getPrice(connection, externalPriceId)]);
        if (product.externalProductId !== externalProductId || price.externalProductId !== externalProductId ||
            price.externalPriceId !== externalPriceId) throw new ConflictException("Price belongs to another provider product");
        return { product, price };
    }

    bindings(appKey: string, productCode: string) {
        return this.db.read(async manager => {
            const product = await requireProduct(manager, appKey, productCode);
            return manager.find(CommerceChannelBinding, { appKey, productCode: product.productCode });
        });
    }

    private bindingPrice(input: Pick<ChannelBindingDto, "source" | "currency" | "amountMinor" | "externalProductId" | "externalPriceId">): ChannelPricing {
        if (input.source === "mosaic" && input.amountMinor != null && input.currency && isMoney({ amountMinor: input.amountMinor, currency: input.currency }) &&
            input.externalProductId === undefined && input.externalPriceId === undefined) {
            return { source: "mosaic", amountMinor: input.amountMinor, currency: input.currency };
        }
        if (input.source === "provider" && input.externalProductId && input.externalPriceId &&
            input.amountMinor === undefined && input.currency === undefined) {
            return { source: "provider", externalProductId: input.externalProductId, externalPriceId: input.externalPriceId };
        }
        throw new BadRequestException("Choose exactly one price source");
    }

    async saveBinding(appKey: string, productCode: string, input: ChannelBindingDto, actor: string) {
        const { product, connection } = await this.db.snapshot(async manager => ({
            product: await requireProduct(manager, appKey, productCode),
            connection: await requireConnection(manager, appKey, input.connectionId),
        }));
        if (input.priceOptions && [input.source, input.currency, input.amountMinor, input.externalProductId, input.externalPriceId, input.billingInterval]
            .some(value => value !== undefined)) throw new BadRequestException("Choose price options or a single price");
        const inputOptions = input.priceOptions ?? [{ ...input, priceOptionId: "default" }];
        if (!inputOptions.length || new Set(inputOptions.map(item => item.priceOptionId)).size !== inputOptions.length) {
            throw new BadRequestException("Duplicate or missing price options");
        }
        const app = await this.db.read(manager => manager.findOne(CommerceAppRecord, { appKey }));
        const provider = await this.providerFor(connection);
        const priceOptions: ValidatedOption[] = [];
        for (const item of inputOptions) {
            const price = this.bindingPrice(item);
            let billingInterval = item.billingInterval ?? product.billingInterval ?? null;
            if (!provider.priceSources?.includes(price.source) ||
                (!supportsPurchaseType(connection, product.purchaseType) ||
                    (product.purchaseType === "subscription" && !supportsSubscriptions(provider)))) {
                throw new ConflictException("Provider does not support the selected price source or billing interval");
            }
            if (price.source === "mosaic" && !currencyAllowed(app, price.currency)) {
                throw new ConflictException("Currency is not available in this application");
            }
            if (price.source === "provider") {
                if (item.billingInterval) throw new BadRequestException("Provider prices supply their own billing interval");
                billingInterval = null;
                if (input.enabled) {
                    const remote = await this.checkPrice(appKey, connection.connectionId, price.externalProductId, price.externalPriceId);
                    requireMatchingPrice({ ...product, billingInterval }, price, remote.price, remote.product);
                    if (!currencyAllowed(app, remote.price.currency)) throw new ConflictException("Currency is not available in this application");
                    billingInterval = isBillingInterval(remote.price.billingInterval) ? remote.price.billingInterval : null;
                }
            }
            if (input.enabled && (product.purchaseType === "subscription" ? !isBillingInterval(billingInterval) : billingInterval !== null)) {
                throw new BadRequestException("The sales plan needs a valid billing interval for this product");
            }
            priceOptions.push({ priceOptionId: item.priceOptionId, pricing: price, billingInterval });
        }
        const pricing = priceOptions[0].pricing;
        try {
            return await this.db.transaction(async manager => {
                const current = await requireProduct(manager, appKey, productCode);
                if (current.version !== product.version) throw new ConflictException("Product changed. Refresh and retry");
                const key = { appKey, productCode: product.productCode, connectionId: connection.connectionId };
                const existing = await manager.findOne<CommerceChannelBinding>(CommerceChannelBinding, key);
                const reviewedAt = new Date().toISOString();
                const binding = { ...key, bindingId: existing?.bindingId ?? randomUUID(), version: (existing?.version ?? 0) + 1,
                    enabled: input.enabled, pricing, priceOptions, reviewedBy: actor, reviewedAt };
                if (existing) {
                    const updated = await manager.update(CommerceChannelBinding, { ...key, version: existing.version }, binding);
                    if (!updated.affected) throw new ConflictException("Binding changed. Refresh and retry");
                } else await manager.insert(CommerceChannelBinding, binding);
                return binding;
            });
        } catch (error) {
            if (isUniqueViolation(error)) throw new ConflictException("Binding changed. Refresh and retry");
            throw error;
        }
    }

    private async checkOption(product: CommerceProduct, connection: CommerceProviderConnection,
        { pricing, billingInterval = null }: Pick<ValidatedOption, "pricing" | "billingInterval">): Promise<OptionCheck> {
        if (pricing.source === "mosaic") {
            const validPeriod = product.purchaseType === "subscription" ? isBillingInterval(billingInterval) : billingInterval === null;
            return { status: isMoney(pricing) && validPeriod ? "verified" : "mismatch", remote: null };
        }
        let remote: OptionCheck["remote"] = null;
        try {
            remote = await this.readProviderPrice(connection, pricing.externalProductId, pricing.externalPriceId);
            requireMatchingPrice({ ...product, billingInterval }, pricing, remote.price, remote.product);
            return { status: "verified", remote };
        } catch (error) {
            return { status: error instanceof ConflictException || error instanceof NotFoundException ? "mismatch" : "unavailable", remote };
        }
    }

    private optionStatus(pricing: ChannelPricing, check: OptionCheck, app?: Pick<CommerceAppRecord, "currencies">) {
        const currency = pricing.source === "mosaic" ? pricing.currency : check.remote?.price.currency;
        return check.status === "verified" && currency && !currencyAllowed(app, currency) ? "currency_unavailable" : check.status;
    }

    async publicationOptions(manager: EntityManager, product: CommerceProduct) {
        const app = await manager.findOne(CommerceAppRecord, { appKey: product.appKey });
        const channels = await this.saleChannels(manager, product.appKey, product.productCode);
        return {
            app, channels,
            revision: JSON.stringify([app?.revision, channels.map(({ binding, connection, option }) =>
                [binding.bindingId, binding.version, connection.salesRevision, option.priceOptionId]).sort()]),
        };
    }

    async hasVerifiedOption(product: CommerceProduct, { app, channels }: Awaited<ReturnType<CommerceChannelsService["publicationOptions"]>>) {
        for (const { option, binding, connection } of channels) {
            try {
                await this.assertSalesRelease(connection);
            } catch {
                continue;
            }
            const plan = { pricing: binding.pricing, billingInterval: option.billingInterval ?? product.billingInterval };
            if (this.optionStatus(plan.pricing, await this.checkOption(product, connection, plan), app) === "verified") return true;
        }
        return false;
    }

    async saleChannels(manager: EntityManager, appKey: string, productCode: string): Promise<SaleChannel[]> {
        const app = await manager.findOne(CommerceAppRecord, { appKey });
        if (app && !app.salesEnabled) return [];
        const bindings = await manager.find(CommerceChannelBinding, { where: { appKey, productCode, enabled: true } });
        const channels: SaleChannel[] = [];
        for (const binding of bindings) {
            const connection = await manager.findOne(CommerceProviderConnection, { appKey, connectionId: binding.connectionId, salesEnabled: true });
            if (!connection) continue;
            if (!canSellInEnvironment(connection.mode)) continue;
            for (const { pricing, priceOptionId, billingInterval } of binding.priceOptions ?? [{ pricing: binding.pricing, priceOptionId: undefined, billingInterval: undefined }]) {
                if (pricing.source === "mosaic" && !currencyAllowed(app, pricing.currency)) continue;
                const price = pricing.source === "mosaic" ? { amountMinor: pricing.amountMinor, currency: pricing.currency } : null;
                const option = { bindingId: binding.bindingId, priceOptionId, billingInterval, providerCode: connection.providerCode, mode: connection.mode, price,
                    ...(connection.capability ? { label: connection.accountLabel } : {}) };
                channels.push({ option, binding: { ...binding, pricing }, connection });
            }
        }
        return channels;
    }

    async displayOption(product: CommerceProduct, { option, binding, connection }: SaleChannel,
        app?: Pick<CommerceAppRecord, "currencies">): Promise<ChannelOption | undefined> {
        if (!supportsPurchaseType(connection, product.purchaseType) ||
            !(await this.assertSalesRelease(connection).then(() => true, () => false))) return undefined;
        const { pricing } = binding;
        const bindingId = [binding.bindingId, option.priceOptionId].join(":");
        const plan = { pricing, billingInterval: option.billingInterval ?? product.billingInterval };
        if (pricing.source === "mosaic") {
            return this.optionStatus(pricing, await this.checkOption(product, connection, plan), app) === "verified" ? option : undefined;
        }
        const supplierOption = { ...option, demoBilling: supportsDemoBilling(product, connection, plan.billingInterval) };
        const revision = `${binding.version}:${product.version}:${connection.salesRevision}`;
        let cached = this.displayPrices.get(bindingId);
        if (!cached || cached.revision !== revision || cached.expiresAt <= Date.now()) {
            const entry: { revision: string; expiresAt: number; result: Promise<OptionCheck & { checkoutPrice?: Money }>;
                settled?: OptionCheck & { checkoutPrice?: Money } } = {
                revision, expiresAt: Date.now() + 30_000, result: this.checkDisplayPrice(product, connection, plan),
            };
            void entry.result.then(resolved => { entry.settled = resolved; }, () => undefined);
            cached = entry;
            if (this.displayPrices.size >= 256 && !this.displayPrices.has(bindingId)) {
                this.displayPrices.delete(this.displayPrices.keys().next().value!);
            }
            this.displayPrices.set(bindingId, cached);
        }
        const check = await cached.result;
        const status = this.optionStatus(pricing, check, app);
        if (status === "unavailable") return supplierOption;
        if (status !== "verified" || !check.remote) return undefined;
        const { amountMinor, currency } = check.remote.price;
        const { checkoutPrice } = check;
        return { ...supplierOption, displayPrice: { amountMinor, currency },
            ...(checkoutPrice && currencyAllowed(app, checkoutPrice.currency) && { checkoutPrice }) };
    }

    /** Cold-cache read-only channel projection for GET Checkout. Never invokes supplier catalog or previewPrice. */
    async listCheckoutChannelsCached(
        appKey: string,
        productCode: string,
        connections?: readonly string[],
    ): Promise<{ product: CommerceProduct; channels: { option: ChannelOption; binding: CommerceChannelBinding; connection: CommerceProviderConnection }[] } | null> {
        const { product, app, saleChannels } = await this.db.snapshot(async manager => {
            const item = await manager.findOne(CommerceProduct, { appKey, productCode: productCode.toLowerCase(), status: "active" });
            if (!item) return { product: null, app: null, saleChannels: [] as SaleChannel[] };
            const record = await manager.findOne(CommerceAppRecord, { appKey });
            const all = await this.saleChannels(manager, appKey, item.productCode);
            const filtered = all.filter(({ connection }) => !connections || connections.includes(connection.connectionId));
            return { product: item, app: record, saleChannels: filtered };
        });
        if (!product) return null;
        const channels: { option: ChannelOption; binding: CommerceChannelBinding; connection: CommerceProviderConnection }[] = [];
        for (const channel of saleChannels) {
            const { option, binding, connection } = channel;
            if (!supportsPurchaseType(connection, product.purchaseType)) continue;
            const { pricing } = binding;
            const plan = { pricing, billingInterval: option.billingInterval ?? product.billingInterval };
            if (pricing.source === "mosaic") {
                if (!currencyAllowed(app, pricing.currency)) continue;
                channels.push({ option, binding, connection });
                continue;
            }
            const supplierOption: ChannelOption = {
                ...option,
                demoBilling: supportsDemoBilling(product, connection, plan.billingInterval),
            };
            const cacheKey = [binding.bindingId, option.priceOptionId].join(":");
            const revision = `${binding.version}:${product.version}:${connection.salesRevision}`;
            const cached = this.displayPrices.get(cacheKey);
            if (cached?.settled && cached.revision === revision && cached.expiresAt > Date.now()) {
                const status = this.optionStatus(pricing, cached.settled, app);
                if (status === "verified" && cached.settled.remote) {
                    const { amountMinor, currency } = cached.settled.remote.price;
                    const { checkoutPrice } = cached.settled;
                    channels.push({
                        option: {
                            ...supplierOption,
                            displayPrice: { amountMinor, currency },
                            ...(checkoutPrice && currencyAllowed(app, checkoutPrice.currency) ? { checkoutPrice } : {}),
                        },
                        binding,
                        connection,
                    });
                    continue;
                }
            }
            channels.push({ option: supplierOption, binding, connection });
        }
        return { product, channels };
    }

    private async checkDisplayPrice(product: CommerceProduct, connection: CommerceProviderConnection,
        plan: Pick<ValidatedOption, "pricing" | "billingInterval">) {
        const check = await this.checkOption(product, connection, plan);
        if (check.status !== "verified" || check.remote?.price.taxInclusive !== true || plan.pricing.source !== "provider" ||
            !supportsDemoBilling(product, connection, plan.billingInterval)) return check;
        try {
            const provider = await this.providerFor(connection);
            const total = await provider.previewPrice?.({ connection, price: plan.pricing, address: demoAddress });
            if (total && isMoney(total)) return { ...check, checkoutPrice: { amountMinor: total.amountMinor, currency: total.currency } };
        } catch {
            // The catalog can still show the base price and request a fresh quote after selection.
        }
        return check;
    }

    async createQuote(appKey: string, productCode: string, buyer: Buyer, input: CreateQuoteDto,
        connectionGrant?: readonly string[], checkoutSessionId?: string, legacyEndpoint = false) {
        const { product, binding, connection, app } = await this.db.snapshot(async manager => {
            const app = await manager.findOne(CommerceAppRecord, { appKey });
            if (app && !app.salesEnabled) throw new CommerceBuyerError("channel_unavailable", "Application sales are paused");
            const product = await requireProduct(manager, appKey, productCode);
            if (legacyEndpoint && product.purchaseType === "one_time" && app?.legacyOneTimeEnabled === false) {
                throw new CommerceBuyerError("checkout_unavailable", "Legacy one-time checkout is disabled for this application");
            }
            const binding = await manager.findOne(CommerceChannelBinding, { appKey, productCode: product.productCode,
                bindingId: input.bindingId, enabled: true });
            if (product.status !== "active" || !binding) {
                throw new CommerceBuyerError("channel_unavailable", "Channel is not available for this product", HttpStatus.NOT_FOUND);
            }
            if (connectionGrant && !connectionGrant.includes(binding.connectionId)) throw new ConflictException("Connection outside site grant");
            const connection = await requireConnection(manager, appKey, binding.connectionId);
            if (!connection.salesEnabled || !canSellInEnvironment(connection.mode)) {
                throw new CommerceBuyerError("channel_unavailable", "Channel is not available for new purchases", HttpStatus.SERVICE_UNAVAILABLE);
            }
            return { product, binding, connection, app };
        });
        const option = binding.priceOptions?.find(item => item.priceOptionId === (input.priceOptionId ??
            (binding.priceOptions?.length === 1 ? binding.priceOptions[0].priceOptionId : undefined)));
        if (binding.priceOptions && !option || !binding.priceOptions && input.priceOptionId) {
            throw new CommerceBuyerError("quote_changed", "Select an available price option");
        }
        const pricing = option?.pricing ?? binding.pricing;
        const billingInterval = option?.billingInterval ?? product.billingInterval ?? null;
        let billing = input.billing;
        if (input.demoBilling) {
            if (billing || pricing.source !== "provider" || !supportsDemoBilling(product, connection, billingInterval)) {
                throw new BadRequestException("Demo billing is only available for built-in Paddle sandbox purchases");
            }
            const buyerKey = createHash("sha256").update(JSON.stringify([appKey, buyer.realmKey, buyer.userId])).digest("hex").slice(0, 40);
            billing = { email: `mosaic-demo-${buyerKey}@example.com`, ...demoAddress };
        }
        const amounts = await this.quoteAmounts({ ...product, billingInterval }, connection, pricing, billing, input.currency);
        if (!currencyAllowed(app, amounts.currency)) throw new CommerceBuyerError("channel_unavailable", "Currency is not available in this application");
        const content = product.publishedContent;
        const display = localizedProduct(content ? { ...product, name: content.name, translations: content.translations } : product, input.locale, app?.defaultLocale);
        const quoteId = randomUUID();
        const expiresAt = new Date(Date.now() + 5 * 60_000).toISOString();
        const { connectionId, providerCode, mode, accountId, capability } = connection;
        const quote = { ...amounts, billingInterval, quoteId, expiresAt, bindingId: binding.bindingId, productCode: product.productCode, providerCode, mode,
            ...(option && { priceOptionId: option.priceOptionId }), display: { ...display, ...(content && { contentRevision: content.revision }) } };
        await this.db.storefrontWrite(manager => manager.insert(CommerceQuote, { quoteId, appKey, realmKey: buyer.realmKey, userId: buyer.userId, checkoutSessionId,
            productVersion: product.version, billing: pricing.source === "provider" ? billing ?? null : null,
            snapshot: { ...quote, productTerms: quotedProductTerms(product), connection: { appKey, connectionId, providerCode, mode, accountId: accountId ?? undefined,
                ...(capability ? { capability } : {}) }, bindingVersion: binding.version, pricing } }));
        return quote;
    }

    async prepareTransaction(appKey: string, realmKey: string, serviceKey: string, canPrice: boolean,
        input: PrepareTransactionDto) {
        const { productExtensions, orderExtensions } = input;
        if (productExtensions !== undefined) validateCommerceExtensions(productExtensions);
        if (orderExtensions !== undefined) validateCommerceExtensions(orderExtensions);
        const pricing = input.pricing;
        if (pricing?.source === "mosaic" && isMoney(pricing) &&
            Object.keys(pricing).every(field => ["source", "amountMinor", "currency"].includes(field))) {
            if (!canPrice) throw new ForbiddenException("Business pricing grant required");
        } else if (pricing?.source !== "provider" ||
            ![pricing.externalProductId, pricing.externalPriceId].every(value => typeof value === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(value)) ||
            !Object.keys(pricing).every(field => ["source", "externalProductId", "externalPriceId"].includes(field))) {
            throw new BadRequestException("Invalid transaction pricing");
        }

        const sha = (value: string) => createHash("sha256").update(value).digest("hex");
        const externalRequestKey = sha(JSON.stringify([appKey, serviceKey, input.requestId]));
        const fingerprint = sha(JSON.stringify(input, (_key, value) => {
            if (!value || typeof value !== "object" || Array.isArray(value)) return value;
            return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
        }));
        const result = (quote: CommerceQuote) => {
            if (quote.externalPurchase?.fingerprint !== fingerprint) throw new ConflictException("Transaction request already used");
            return { quoteId: quote.quoteId, expiresAt: quote.snapshot.expiresAt };
        };
        const existing = await this.db.read(manager => manager.findOne(CommerceQuote, { appKey, externalRequestKey }));
        if (existing) return result(existing);
        const app = await this.db.read(manager => manager.findOne(CommerceAppRecord, { appKey }));
        if (app && !app.salesEnabled) throw new CommerceBuyerError("channel_unavailable", "Application sales are paused");
        const connection = await this.db.read(manager => requireConnection(manager, appKey, input.connectionId));
        if (!connection.salesEnabled || !canSellInEnvironment(connection.mode)) {
            throw new ConflictException("Payment connection is unavailable");
        }
        if (input.locale && app?.locales.length && !app.locales.includes(input.locale)) {
            throw new BadRequestException("Unsupported transaction language");
        }
        const terms: ProductTerms = {
            appKey, productCode: input.productCode, name: input.name.trim(), version: 1,
            ...(input.handoff && { fulfillmentServiceKey: serviceKey }), purchaseType: "one_time", billingInterval: null,
            ...(input.locale && { locale: input.locale }), ...(input.description && { description: input.description }),
            ...(productExtensions && { extensions: productExtensions }),
        };
        const amounts = await this.quoteAmounts(terms, connection, pricing, input.billing, input.currency);
        if (!currencyAllowed(app, amounts.currency)) throw new CommerceBuyerError("channel_unavailable", "Currency is not available in this application");
        const quoteId = randomUUID();
        const { connectionId, mode, providerCode, accountId, capability, salesRevision } = connection;
        const quote: CommerceQuote = {
            appKey, quoteId, realmKey, userId: input.userId, productVersion: 1, externalRequestKey,
            billing: pricing.source === "provider" ? input.billing ?? null : null,
            externalPurchase: {
                fingerprint, salesRevision, businessServiceKey: serviceKey, extensions: orderExtensions,
                product: { ...terms, amountMinor: amounts.amountMinor, currency: amounts.currency },
            },
            snapshot: {
                ...amounts, quoteId, expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
                bindingId: quoteId, bindingVersion: 1, productCode: terms.productCode, providerCode, mode, pricing,
                connection: { appKey, connectionId, providerCode, mode, accountId: accountId ?? undefined,
                    ...(capability && { capability }) },
            },
        };
        try {
            await this.db.storefrontWrite(manager => manager.insert(CommerceQuote, quote));
        } catch (error) {
            if (!isUniqueViolation(error)) throw error;
            const winner = await this.db.read(manager => manager.findOne(CommerceQuote, { appKey, externalRequestKey }));
            if (!winner) throw error;
            return result(winner);
        }
        return result(quote);
    }

    private async quoteAmounts(product: ProductTerms, connection: CommerceProviderConnection,
        pricing: ChannelPricing, billing?: BillingContact, requestedCurrency?: string) {
        const { appKey } = product;
        const provider = await this.salesProvider(connection);
        if (!supportsPurchaseType(connection, product.purchaseType)) throw new ConflictException("Unsupported provider purchase type");
        if (!provider.priceSources?.includes(pricing.source)) throw new ConflictException("Unsupported provider price source");
        let amounts;
        if (pricing.source === "mosaic") {
            amounts = { amountMinor: pricing.amountMinor, currency: pricing.currency, subtotalMinor: pricing.amountMinor, taxMinor: 0 };
        } else {
            if (!billing) throw new BadRequestException("Billing information is required for this channel");
            if (!provider.quote) throw new ServiceUnavailableException("Channel cannot provide a purchase quote");
            const remote = await this.checkPrice(appKey, connection.connectionId, pricing.externalProductId, pricing.externalPriceId);
            requireMatchingPrice(product, pricing, remote.price, remote.product);
            amounts = await provider.quote({ connection, price: pricing, billing, ...(requestedCurrency && { requestedCurrency }) });
        }
        if (!isMoney(amounts) || !Number.isSafeInteger(amounts.subtotalMinor) || !Number.isSafeInteger(amounts.taxMinor) ||
            amounts.subtotalMinor <= 0 || amounts.taxMinor < 0 || amounts.subtotalMinor + amounts.taxMinor !== amounts.amountMinor) {
            throw new ConflictException("Provider quote totals are unsupported");
        }
        if (requestedCurrency && requestedCurrency !== amounts.currency) {
            throw new CommerceBuyerError("channel_unavailable", "Requested currency is unavailable");
        }
        return amounts;
    }

}
