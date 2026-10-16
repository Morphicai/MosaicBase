import { Injectable } from "@nestjs/common";
import { IStorageService } from "../interfaces/storage.interface";
import { StorageProvider, FILE_STORAGE_PROVIDERS } from "../interfaces/config.interface";
import { StorageFactory } from "../factory/storage.factory";
import { ConfigLoader, ConfigValidator } from "../config";
import { ConfigurationException } from "../exceptions/storage.exception";

@Injectable()
export class StorageProviderResolver {
    constructor(private readonly storageFactory: StorageFactory) {}
    resolveProvider(requested?: string): string {
        const configured = this.getDefaultProvider();
        if (requested && (!this.validateProvider(requested) || requested !== configured)) throw new ConfigurationException("Requested storage provider does not match active configuration");
        return configured;
    }
    getStorageService(provider: string): IStorageService { this.resolveProvider(provider); return this.storageFactory.create(); }
    validateProvider(provider: string): boolean { return ([...FILE_STORAGE_PROVIDERS, "memory"] as readonly string[]).includes(provider); }
    getDefaultProvider(): string { return this.storageFactory.getStorageProvider(); }
    getSupportedProviders(): StorageProvider[] { return [...FILE_STORAGE_PROVIDERS]; }
    isProviderConfigured(provider: string): boolean {
        try { const config = ConfigLoader.loadStorageConfig(); return provider === config.provider && ConfigValidator.validateStorageConfig(config).isValid; }
        catch { return false; }
    }
    getProviderStatus(): Record<string, { configured: boolean; active: boolean }> {
        return Object.fromEntries(this.getSupportedProviders().map(provider => [provider, { configured: this.isProviderConfigured(provider), active: provider === this.getDefaultProvider() }]));
    }
}
