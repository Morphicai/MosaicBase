import { isSensitiveString } from "../../utils/sensitive-string";

const SENSITIVE_KEY = /token|ticket|password|passphrase|credential|^sid$|parentSid|sessionId|^values$|^overrides$|^input$|secret|authorization|cookie|signature|client-sign|email|phone/i;
const OAUTH_KEY = /^(code|state|ticket|code[_-]?verifier|code[_-]?challenge|flow[_-]?id|supabase_oauth_flow)$/i;

function sensitiveKey(key: string): boolean {
    return SENSITIVE_KEY.test(key) || OAUTH_KEY.test(key);
}

/** OAuth callbacks must not leak credentials via the request URL. */
export function sanitizeLogUrl(value: string): string {
    value = value.replace(/(\/(?:auth\/invitations|invite|deploy\/onboarding\/enrollments|deploy\/application-secret-enrollments)\/)[^/?#]+/g, "$1[redacted]");
    const queryStart = value.indexOf("?");
    if (queryStart < 0) return value;
    const params = new URLSearchParams(value.slice(queryStart + 1));
    for (const key of new Set(params.keys())) {
        if (sensitiveKey(key)) params.set(key, "[redacted]");
    }
    return value.slice(0, queryStart + 1) + params.toString();
}

/** 默认日志只保留结构，不记录认证凭据、完整请求体或敏感用户字段。 */
export function sanitizeLogValue(value: unknown, depth = 0): unknown {
    if (depth > 4) return "[truncated]";
    if (value === null || value === undefined) return value;
    if (isSensitiveString(value)) return "[redacted]";
    if (typeof value !== "object") return value;
    if (Array.isArray(value)) return value.slice(0, 20).map((item) => sanitizeLogValue(item, depth + 1));
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
        result[key] = sensitiveKey(key) ? "[redacted]" : sanitizeLogValue(item, depth + 1);
    }
    return result;
}
