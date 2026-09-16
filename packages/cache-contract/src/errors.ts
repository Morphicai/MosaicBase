/**
 * Requirement 9.7：配置的 Cache_Provider 在 CacheProviderRegistry 中未注册。
 * 与 Requirement 6.2（配置值格式不合法，静默回退 memory）是两种独立的失败
 * 模式，不应合并处理——本异常必须被抛出，不能静默吞掉。
 */
export class ConfigurationException extends Error {
    constructor(message: string) {
        super(message);
        this.name = "ConfigurationException";
    }
}

/**
 * Requirement 8.2：写入的值不可 JSON 序列化（如包含循环引用）。
 */
export class CacheSerializationError extends Error {
    readonly cause?: unknown;

    constructor(namespace: string, key: string, cause: unknown) {
        super(
            `Cache value for namespace="${namespace}" key="${key}" is not JSON-serializable: ${String(cause)}`,
        );
        this.name = "CacheSerializationError";
        this.cause = cause;
    }
}
