import { BadRequestException, ConflictException, ForbiddenException, HttpStatus, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import { isBillingInterval, isMoney, supportsSubscriptions } from "@mosaic-base/commerce-contract";
import type { BillingContact, Buyer, ChannelOption, ChannelPricing, PaymentMode, ProductTerms, ProviderPrice } from "@mosaic-base/commerce-contract";
import { EntityManager } from "typeorm";
import { PaymentProviderRegistry } from "../order/services/payment-provider-registry.service";
import { CommerceDatabase, isUniqueViolation } from "./commerce.database";
import { currencyAllowed, localizedProduct, quotedProductTerms } from "./commerce-markets";
import { validateCommerceExtensions } from "./commerce-extensions";
import { CommerceBuyerError } from "./commerce-buyer-error";
import type { ChannelBindingDto, CreateConnectionDto, CreateQuoteDto, PrepareTransactionDto } from "./commerce.dto";
import { CommerceAppRecord, CommerceChannelBinding, CommerceProduct, CommerceProviderConnection, CommerceQuote } from "./commerce.entity";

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

@Injectable()
export class CommerceChannelsService {
    private readonly displayPrices = new Map<string, { revision: string; expiresAt: number; result: Promise<OptionCheck> }>();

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

    async createConnection(appKey: string, input: CreateConnectionDto) {
        const connection: CommerceProviderConnection = { ...input, appKey, accountLabel: input.accountLabel.trim(),
            checkoutOrigin: input.checkoutOrigin ?? null, salesRevision: 0 };
        if (!connection.accountLabel || (connection.checkoutOrigin && new URL(connection.checkoutOrigin).origin !== connection.checkoutOrigin)) {
            throw new BadRequestException("Connection needs an account label and an exact HTTPS checkout origin");
        }
        if (connection.capability && (!connection.accountId || !canSellInEnvironment(connection.mode) || connection.salesEnabled)) {
            throw new BadRequestException("A dynamic connection must start paused with a merchant in this environment");
        }
        const provider = await this.providerFor(connection);
        if (provider.inspectConnection) {
            const result = await provider.inspectConnection(connection);
            if (connection.capability && result.accountId !== connection.accountId) throw new ConflictException("Provider merchant does not match");
            connection.accountId = result.accountId;
        }
        if (connection.salesEnabled) await this.validateSales(connection);
        try {
            await this.db.transaction(manager => manager.insert(CommerceProviderConnection, connection));
        } catch (error) {
            if (isUniqueViolation(error)) throw new ConflictException("Payment connection already exists");
            throw error;
        }
        return connection;
    }

    async setSalesEnabled(appKey: string, connectionId: string, salesEnabled: boolean) {
        const key = { appKey, connectionId };
        const connection = await this.db.transaction(async manager => {
            await manager.update(CommerceProviderConnection, key, {
                salesRevision: () => "sales_revision + 1",
                ...(!salesEnabled ? { salesEnabled: false } : {}),
            });
            return requireConnection(manager, appKey, connectionId);
        });
        if (!salesEnabled) return connection;

        const salesCheck = await this.checkSales(connection);
        const salesRevision = connection.salesRevision + 1;
        const update = await this.db.transaction(manager => manager.update(CommerceProviderConnection,
            { ...key, salesRevision: connection.salesRevision }, { salesRevision, salesCheck, salesEnabled: salesCheck.passed }));
        if (!update.affected) throw new ConflictException("A newer sales command superseded this check. Refresh and retry");
        if (!salesCheck.passed) throw new ConflictException("Connection readiness checks failed");
        return { ...connection, salesEnabled, salesCheck, salesRevision };
    }

    async checkConnection(appKey: string, connectionId: string) {
        const connection = await this.db.read(manager => requireConnection(manager, appKey, connectionId));
        const salesCheck = await this.checkSales(connection);
        const update = await this.db.transaction(manager => manager.update(CommerceProviderConnection,
            { appKey, connectionId, salesRevision: connection.salesRevision }, { salesCheck }));
        if (!update.affected) throw new ConflictException("Sales changed during this check. Refresh and retry");
        return salesCheck;
    }

    async connectionDetails(appKey: string, connectionId: string) {
        const connection = await this.db.read(manager => requireConnection(manager, appKey, connectionId));
        const provider = await Promise.resolve().then(() => this.providerFor(connection)).catch(() => null);
        const release = await Promise.resolve().then(() => this.providers.release(connection)).catch(() => ({ selected: null, loaded: null }));
        return { ...connection, release,
            capabilities: provider ? { catalog: !!provider.catalog, checkout: typeof provider.pay === "function",
                query: typeof provider.query === "function", refunds: !!provider.refunds, subscriptions: supportsSubscriptions(provider),
                priceSources: provider.priceSources ?? [] } : null };
    }

    private async validateSales(connection: CommerceProviderConnection) {
        if (!(await this.checkSales(connection)).passed) throw new ConflictException("Connection readiness checks failed");
    }

    private async checkSales(connection: CommerceProviderConnection): Promise<NonNullable<CommerceProviderConnection["salesCheck"]>> {
        const checks: { key: string; passed: boolean }[] = [{ key: "environment", passed: canSellInEnvironment(connection.mode) }];
        let version: string | null = null;
        const run = async (key: string, check: () => Promise<boolean>) => {
            checks.push({ key, passed: await check().catch(() => false) });
        };
        const provider = await Promise.resolve().then(() => this.providerFor(connection)).catch(() => null);
        checks.push({ key: "available", passed: !!provider });
        if (provider) {
            let transactionLookupReady = typeof provider.query === "function";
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
        }
        return { checkedAt: new Date().toISOString(), passed: checks.every(item => item.passed), version, checks };
    }

    async assertSalesRelease(connection: CommerceProviderConnection) {
        if (!connection.capability) return;
        await this.providerFor(connection);
        const release = await this.providers.release(connection);
        if (!release.loaded || release.loaded !== release.selected || !connection.salesCheck?.passed ||
            release.loaded !== connection.salesCheck.version) {
            throw new ServiceUnavailableException("Recheck and enable the currently approved release before selling");
        }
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
                (product.purchaseType === "subscription" && !supportsSubscriptions(provider))) {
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
        const { pricing } = binding;
        const bindingId = [binding.bindingId, option.priceOptionId].join(":");
        const plan = { pricing, billingInterval: option.billingInterval ?? product.billingInterval };
        if (pricing.source === "mosaic") {
            return this.optionStatus(pricing, await this.checkOption(product, connection, plan), app) === "verified" ? option : undefined;
        }
        const revision = `${binding.version}:${product.version}:${connection.salesRevision}`;
        let cached = this.displayPrices.get(bindingId);
        if (!cached || cached.revision !== revision || cached.expiresAt <= Date.now()) {
            cached = { revision, expiresAt: Date.now() + 30_000, result: this.checkOption(product, connection, plan) };
            if (this.displayPrices.size >= 256 && !this.displayPrices.has(bindingId)) {
                this.displayPrices.delete(this.displayPrices.keys().next().value!);
            }
            this.displayPrices.set(bindingId, cached);
        }
        const check = await cached.result;
        const status = this.optionStatus(pricing, check, app);
        if (status === "unavailable") return option;
        if (status !== "verified" || !check.remote) return undefined;
        const { amountMinor, currency } = check.remote.price;
        return { ...option, displayPrice: { amountMinor, currency } };
    }

    async createQuote(appKey: string, productCode: string, buyer: Buyer, input: CreateQuoteDto) {
        const { product, binding, connection, app } = await this.db.snapshot(async manager => {
            const app = await manager.findOne(CommerceAppRecord, { appKey });
            if (app && !app.salesEnabled) throw new CommerceBuyerError("channel_unavailable", "Application sales are paused");
            const product = await requireProduct(manager, appKey, productCode);
            const binding = await manager.findOne(CommerceChannelBinding, { appKey, productCode: product.productCode,
                bindingId: input.bindingId, enabled: true });
            if (product.status !== "active" || !binding) {
                throw new CommerceBuyerError("channel_unavailable", "Channel is not available for this product", HttpStatus.NOT_FOUND);
            }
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
        const amounts = await this.quoteAmounts({ ...product, billingInterval }, connection, pricing, input.billing, input.currency);
        if (!currencyAllowed(app, amounts.currency)) throw new CommerceBuyerError("channel_unavailable", "Currency is not available in this application");
        const content = product.publishedContent;
        const display = localizedProduct(content ? { ...product, name: content.name, translations: content.translations } : product, input.locale, app?.defaultLocale);
        const quoteId = randomUUID();
        const expiresAt = new Date(Date.now() + 5 * 60_000).toISOString();
        const { connectionId, providerCode, mode, accountId, capability } = connection;
        const quote = { ...amounts, billingInterval, quoteId, expiresAt, bindingId: binding.bindingId, productCode: product.productCode, providerCode, mode,
            ...(option && { priceOptionId: option.priceOptionId }), display: { ...display, ...(content && { contentRevision: content.revision }) } };
        await this.db.transaction(manager => manager.insert(CommerceQuote, { quoteId, appKey, ...buyer,
            productVersion: product.version, billing: pricing.source === "provider" ? input.billing ?? null : null,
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
            await this.db.transaction(manager => manager.insert(CommerceQuote, quote));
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
        const provider = await this.providerFor(connection);
        await this.assertSalesRelease(connection);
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
