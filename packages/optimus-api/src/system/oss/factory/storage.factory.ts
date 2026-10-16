import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { IStorageService } from "../interfaces/storage.interface";
import { StorageConfig, isS3StorageProvider } from "../interfaces/config.interface";
import { ConfigLoader, ConfigValidator } from "../config";
import { ConfigurationException } from "../exceptions/storage.exception";
import { S3StorageService } from "../s3-storage.service";
import { AliyunOssService } from "../aliyun-oss.service";
import { MemoryStorageService } from "../memory-storage.service";
import { LocalStorageService } from "../local-storage.service";

function createInstance(config: StorageConfig, service?: ConfigService): IStorageService {
    const validation = ConfigValidator.validateStorageConfig(config);
    if (!validation.isValid) throw new ConfigurationException("Storage configuration: " + validation.errors.join("; "));
    if (isS3StorageProvider(config.provider)) return new S3StorageService(config.s3);
    if (config.provider === "local") return new LocalStorageService(service);
    if (config.provider === "aliyun") return new AliyunOssService(config.aliyun);
    if (config.provider === "memory" && process.env.NODE_ENV !== "production" && (process.env.NODE_ENV === "e2e" || process.env.TEST_MODE === "true")) return new MemoryStorageService();
    throw new ConfigurationException("Selected storage provider is not allowed in this environment");
}

@Injectable()
export class StorageFactory {
    private storageService: IStorageService;
    constructor(private readonly configService: ConfigService) {}
    create(): IStorageService {
        if (!this.storageService) this.storageService = createInstance(ConfigLoader.loadStorageConfig(), this.configService);
        return this.storageService;
    }
    getStorageProvider(): string { return ConfigLoader.getStorageProvider(); }
    isInitialized(): boolean { return !!this.storageService; }
    reset(): void { if (this.storageService instanceof S3StorageService) this.storageService.destroy(); this.storageService = undefined; }
}

export class StaticStorageFactory {
    private static instance: IStorageService;
    static create(): IStorageService {
        if (!this.instance) this.instance = createInstance(ConfigLoader.loadStorageConfig());
        return this.instance;
    }
    static reset(): void { if (this.instance instanceof S3StorageService) this.instance.destroy(); this.instance = undefined; }
}
