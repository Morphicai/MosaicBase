import { StorageConfig, S3StorageConfig, S3StorageProvider, AliyunOssConfig, StorageProvider, FILE_STORAGE_PROVIDERS, isS3StorageProvider } from "../interfaces/config.interface";

/**
 * 配置加载器 - 从环境变量读取配置
 */
export class ConfigLoader {
    /**
     * 加载存储配置
     * @returns 存储配置对象
     */
    static loadStorageConfig(): StorageConfig {
        const provider = this.getStorageProvider();

        return {
            provider,
            s3: isS3StorageProvider(provider) ? this.loadS3Config(provider) : undefined,
            aliyun: provider === "aliyun" ? this.loadAliyunConfig() : undefined,
        };
    }

    static loadS3Config(provider: S3StorageProvider): S3StorageConfig {
        for (const key of ["MOSAIC_S3_ACCESS_KEY_ID", "MOSAIC_S3_SECRET_ACCESS_KEY", "MOSAIC_S3_BUCKET"]) {
            if (!process.env[key]?.trim()) throw new Error(key + " is required");
        }
        const pathStyle = process.env.MOSAIC_S3_FORCE_PATH_STYLE || undefined;
        const createBucket = process.env.MOSAIC_S3_CREATE_BUCKET || undefined;
        for (const [key, value] of [["MOSAIC_S3_FORCE_PATH_STYLE", pathStyle], ["MOSAIC_S3_CREATE_BUCKET", createBucket]]) {
            if (value !== undefined && value !== "true" && value !== "false") throw new Error(key + " must be true or false");
        }
        return {
            provider,
            endpoint: process.env.MOSAIC_S3_ENDPOINT || undefined,
            region: provider === "r2" ? "auto" : process.env.MOSAIC_S3_REGION || (provider === "rustfs" ? "us-east-1" : ""),
            bucket: process.env.MOSAIC_S3_BUCKET,
            accessKeyId: process.env.MOSAIC_S3_ACCESS_KEY_ID,
            secretAccessKey: process.env.MOSAIC_S3_SECRET_ACCESS_KEY,
            sessionToken: process.env.MOSAIC_S3_SESSION_TOKEN || undefined,
            forcePathStyle: pathStyle === undefined ? ["rustfs", "r2", "supabase"].includes(provider) : pathStyle === "true",
            createBucket: createBucket === "true",
        };
    }

    /**
     * 加载阿里云 OSS 配置
     * @returns 阿里云 OSS 配置对象
     */
    static loadAliyunConfig(): AliyunOssConfig {
        if (!process.env.ALIYUN_OSS_ACCESS_KEY_ID) {
            throw new Error("ALIYUN_OSS_ACCESS_KEY_ID environment variable is required");
        }
        if (!process.env.ALIYUN_OSS_ACCESS_KEY_SECRET) {
            throw new Error("ALIYUN_OSS_ACCESS_KEY_SECRET environment variable is required");
        }
        if (!process.env.ALIYUN_OSS_BUCKET) {
            throw new Error("ALIYUN_OSS_BUCKET environment variable is required");
        }
        if (!process.env.ALIYUN_OSS_THUMBNAIL_BUCKET) {
            throw new Error("ALIYUN_OSS_THUMBNAIL_BUCKET environment variable is required");
        }

        return {
            region: process.env.ALIYUN_OSS_REGION || "cn-beijing",
            accessKeyId: process.env.ALIYUN_OSS_ACCESS_KEY_ID,
            accessKeySecret: process.env.ALIYUN_OSS_ACCESS_KEY_SECRET,
            bucket: process.env.ALIYUN_OSS_BUCKET,
            thumbnailBucket: process.env.ALIYUN_OSS_THUMBNAIL_BUCKET,
            cdnDomain: process.env.ALIYUN_OSS_CDN_DOMAIN,
            endpoint: process.env.ALIYUN_OSS_ENDPOINT,
        };
    }

    /**
     * 获取当前存储提供商
     * @returns 存储提供商类型
     */
    static getStorageProvider(): StorageProvider {
        const value = process.env.STORAGE_PROVIDER || "local";
        if (![...FILE_STORAGE_PROVIDERS, "memory"].includes(value as any)) throw new Error("Unsupported STORAGE_PROVIDER");
        return value as StorageProvider;
    }

    /**
     * 检查是否为开发环境
     * @returns 是否为开发环境
     */
    static isDevelopment(): boolean {
        return process.env.NODE_ENV === "development";
    }

    /**
     * 检查是否为生产环境
     * @returns 是否为生产环境
     */
    static isProduction(): boolean {
        return process.env.NODE_ENV === "production";
    }
}
