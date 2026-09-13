const SENSITIVE_KEY = /token|password|secret|authorization|cookie|signature|client-sign|email|phone/i;

/** 默认日志只保留结构，不记录认证凭据、完整请求体或敏感用户字段。 */
export function sanitizeLogValue(value: unknown, depth = 0): unknown {
    if (depth > 4) return "[truncated]";
    if (value === null || value === undefined) return value;
    if (typeof value !== "object") return value;
    if (Array.isArray(value)) return value.slice(0, 20).map((item) => sanitizeLogValue(item, depth + 1));
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
        result[key] = SENSITIVE_KEY.test(key) ? "[redacted]" : sanitizeLogValue(item, depth + 1);
    }
    return result;
}
