import { ValidationResult, S3StorageConfig, AliyunOssConfig, StorageConfig, FILE_STORAGE_PROVIDERS, isS3StorageProvider } from "../interfaces/config.interface";

/**
 * 配置验证器
 */
export class ConfigValidator {
    /**
     * 验证存储配置
     * @param config 存储配置
     * @returns 验证结果
     */
    static validateStorageConfig(config: StorageConfig): ValidationResult {
        const errors: string[] = [];

        if (![...FILE_STORAGE_PROVIDERS, "memory"].includes(config.provider as any)) errors.push("Unsupported storage provider");
        if (isS3StorageProvider(config.provider)) {
            if (!config.s3) errors.push("S3 configuration is required");
            else errors.push(...this.validateS3Config(config.s3).errors);
        }

        if (config.provider === "aliyun") {
            if (!config.aliyun) {
                errors.push("Aliyun OSS configuration is required when provider is aliyun");
            } else {
                const aliyunValidation = this.validateAliyunConfig(config.aliyun);
                if (!aliyunValidation.isValid) {
                    errors.push(...aliyunValidation.errors);
                }
            }
        }

        return {
            isValid: errors.length === 0,
            errors,
        };
    }

    static validateS3Config(config: S3StorageConfig): ValidationResult {
        const errors: string[] = [];
        for (const [key, value] of Object.entries({ MOSAIC_S3_ACCESS_KEY_ID: config.accessKeyId, MOSAIC_S3_SECRET_ACCESS_KEY: config.secretAccessKey, MOSAIC_S3_BUCKET: config.bucket, MOSAIC_S3_REGION: config.region })) {
            if (!value?.trim()) errors.push(key + ": required");
        }
        if (config.provider !== "s3" && !config.endpoint) errors.push("MOSAIC_S3_ENDPOINT: required");
        if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(config.bucket || "") || config.bucket.includes("..")) errors.push("MOSAIC_S3_BUCKET: invalid bucket name");
        if (config.createBucket && config.provider !== "rustfs") errors.push("MOSAIC_S3_CREATE_BUCKET: only available for RustFS");
        if (config.endpoint) {
            try {
                const url = new URL(config.endpoint);
                if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw Error();
                if (process.env.NODE_ENV === "production" && config.provider !== "rustfs" && url.protocol !== "https:") throw Error();
                if (config.provider === "supabase" && (!url.pathname.replace(/\/$/, "").endsWith("/storage/v1/s3") || !config.forcePathStyle)) throw Error();
            } catch { errors.push("MOSAIC_S3_ENDPOINT: invalid endpoint or addressing mode"); }
        }
        return { isValid: errors.length === 0, errors };
    }

    /**
     * 验证阿里云 OSS 配置
     * @param config 阿里云 OSS 配置
     * @returns 验证结果
     */
    static validateAliyunConfig(config: AliyunOssConfig): ValidationResult {
        const errors: string[] = [];

        if (!config.region) {
            errors.push("ALIYUN_OSS_REGION is required");
        }

        if (!config.accessKeyId) {
            errors.push("ALIYUN_OSS_ACCESS_KEY_ID is required");
        }

        if (!config.accessKeySecret) {
            errors.push("ALIYUN_OSS_ACCESS_KEY_SECRET is required");
        }

        if (!config.bucket) {
            errors.push("ALIYUN_OSS_BUCKET is required");
        }

        if (!config.thumbnailBucket) {
            errors.push("ALIYUN_OSS_THUMBNAIL_BUCKET is required");
        }

        // 验证区域格式
        if (config.region && !this.isValidAliyunRegion(config.region)) {
            errors.push("ALIYUN_OSS_REGION must be a valid Aliyun region (e.g., cn-beijing)");
        }

        // 验证存储桶名称格式
        if (config.bucket && !this.isValidBucketName(config.bucket)) {
            errors.push(
                "ALIYUN_OSS_BUCKET must be a valid bucket name (3-63 characters, lowercase letters, numbers, and hyphens)",
            );
        }

        if (config.thumbnailBucket && !this.isValidBucketName(config.thumbnailBucket)) {
            errors.push(
                "ALIYUN_OSS_THUMBNAIL_BUCKET must be a valid bucket name (3-63 characters, lowercase letters, numbers, and hyphens)",
            );
        }

        // 验证 CDN 域名格式（如果提供）
        if (config.cdnDomain && !this.isValidUrl(config.cdnDomain)) {
            errors.push("ALIYUN_OSS_CDN_DOMAIN must be a valid URL");
        }

        // 验证自定义端点格式（如果提供）
        if (config.endpoint && !this.isValidUrl(config.endpoint)) {
            errors.push("ALIYUN_OSS_ENDPOINT must be a valid URL");
        }

        return {
            isValid: errors.length === 0,
            errors,
        };
    }

    /**
     * 验证存储桶名称格式
     * @param bucketName 存储桶名称
     * @returns 是否有效
     */
    private static isValidBucketName(bucketName: string): boolean {
        // 存储桶名称规则：3-63个字符，只能包含小写字母、数字和连字符
        const bucketNameRegex = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
        return bucketNameRegex.test(bucketName);
    }

    /**
     * 验证阿里云区域格式
     * @param region 区域
     * @returns 是否有效
     */
    private static isValidAliyunRegion(region: string): boolean {
        // 阿里云区域格式：oss-cn-xxx 或 oss-us-xxx 等
        const regionRegex = /^oss-(cn|us|eu|ap)-[a-z0-9-]+$/;
        return regionRegex.test(region);
    }

    /**
     * 验证URL格式
     * @param url URL字符串
     * @returns 是否有效
     */
    private static isValidUrl(url: string): boolean {
        try {
            new URL(url);
            return true;
        } catch {
            return false;
        }
    }
}
