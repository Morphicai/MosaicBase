export const S3_STORAGE_PROVIDERS = ["s3", "rustfs", "r2", "supabase", "tos"] as const;
export const FILE_STORAGE_PROVIDERS = ["local", "aliyun", ...S3_STORAGE_PROVIDERS] as const;
export type S3StorageProvider = typeof S3_STORAGE_PROVIDERS[number];
export type FileStorageProvider = typeof FILE_STORAGE_PROVIDERS[number];
export type StorageProvider = FileStorageProvider | "memory";

export function isS3StorageProvider(value: string): value is S3StorageProvider {
    return (S3_STORAGE_PROVIDERS as readonly string[]).includes(value);
}

/** Server-side S3 credentials; never forward this configuration to a browser. */
export interface S3StorageConfig {
    provider: S3StorageProvider;
    endpoint?: string;
    region: string;
    bucket: string;
    accessKeyId: string;
    secretAccessKey: string;
    sessionToken?: string;
    forcePathStyle: boolean;
    /** Explicitly opt in only for creating a new private RustFS bucket. */
    createBucket: boolean;
}

/**
 * 阿里云 OSS 配置接口
 */
export interface AliyunOssConfig {
    /** 区域 */
    region: string;
    /** 访问密钥ID */
    accessKeyId: string;
    /** 访问密钥Secret */
    accessKeySecret: string;
    /** 存储桶名称 */
    bucket: string;
    /** 缩略图存储桶名称 */
    thumbnailBucket: string;
    /** CDN 域名 */
    cdnDomain?: string;
    /** 自定义端点 */
    endpoint?: string;
}

/**
 * 存储提供商类型
 */
/**
 * 存储配置接口
 */
export interface StorageConfig {
    /** 存储提供商 */
    provider: StorageProvider;
    s3?: S3StorageConfig;
    /** 阿里云 OSS 配置 */
    aliyun?: AliyunOssConfig;
}

/**
 * 配置验证结果接口
 */
export interface ValidationResult {
    /** 是否有效 */
    isValid: boolean;
    /** 错误信息列表 */
    errors: string[];
}
