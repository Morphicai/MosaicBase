import { BadRequestException, Inject, Injectable, Logger, OnModuleInit, Optional } from "@nestjs/common";
import type { ConnectionRef, PaymentProvider } from "@mosaic-base/commerce-contract";
import { CommerceFederatedProviders } from "../../commerce/commerce-federated-providers";

export const PAYMENT_PROVIDERS = "ORDER_PAYMENT_PROVIDERS";

/**
 * 支付供应商注册表。
 * provider 在模块初始化时注册，调用方始终按 providerCode 显式选择，禁止静默兜底。
 */
@Injectable()
export class PaymentProviderRegistry implements OnModuleInit {
    private readonly logger = new Logger(PaymentProviderRegistry.name);
    private readonly providers = new Map<string, PaymentProvider>();

    constructor(
        @Optional() @Inject(PAYMENT_PROVIDERS) private readonly configuredProviders: PaymentProvider[] = [],
        @Optional() private readonly federated?: CommerceFederatedProviders,
    ) {}

    onModuleInit(): void {
        this.configuredProviders.forEach((provider) => this.registerProvider(provider));
        this.logger.log(`已注册 ${this.providers.size} 个支付供应商`);
    }

    private registerProvider(provider: PaymentProvider): void {
        const providerCode = provider.getProviderCode();
        if (!providerCode || !/^[a-z][a-z0-9-]{0,49}$/.test(providerCode)) {
            throw new Error(`支付供应商 providerCode 无效: ${providerCode}`);
        }
        if (this.providers.has(providerCode)) {
            throw new Error(`支付供应商 providerCode 重复: ${providerCode}`);
        }
        this.providers.set(providerCode, provider);
    }

    private getEnabledProviders(): PaymentProvider[] {
        return Array.from(this.providers.values()).filter((provider) => provider.isAvailable());
    }

    capabilities() {
        return this.getEnabledProviders().map(provider => ({
            providerCode: provider.getProviderCode(), modes: provider.modes ?? [provider.mode],
            priceSources: provider.priceSources ?? [], catalog: Boolean(provider.catalog),
        }));
    }

    getProvider(providerCode: string): PaymentProvider {
        const provider = this.providers.get(providerCode);
        if (!provider) {
            throw new BadRequestException(`支付渠道未注册: ${providerCode}`);
        }
        if (!provider.isAvailable()) {
            throw new BadRequestException(`支付渠道不可用: ${providerCode}`);
        }
        return provider;
    }

    forConnection(connection: ConnectionRef) {
        if (!connection.capability) return this.getProvider(connection.providerCode);
        if (!this.federated) throw new BadRequestException("Dynamic payment providers are unavailable");
        return this.federated.resolve(connection);
    }

    release(connection: ConnectionRef) {
        return this.federated?.release(connection) ?? { selected: null, loaded: null };
    }

    candidates() {
        return this.federated?.candidates() ?? [];
    }

    selectProvider(providerCode?: string): PaymentProvider {
        if (providerCode) {
            return this.getProvider(providerCode);
        }

        const enabledProviders = this.getEnabledProviders();
        if (enabledProviders.length === 1) {
            return enabledProviders[0];
        }
        if (enabledProviders.length === 0) {
            throw new BadRequestException("没有可用的支付渠道");
        }
        throw new BadRequestException("存在多个可用的支付渠道，请明确指定支付渠道");
    }

}
