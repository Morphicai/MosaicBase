export const GATEWAY_SCOPE_RE = /^[a-z][a-z0-9-]{0,49}$/;

export const GATEWAY_RESERVED_SCOPES = new Set([
    "api", "admin", "internal", "auth", "site-oidc", "system", "health", "metrics-lite", "docs", "public",
    "login", "register", "captcha", "update", "m",
    "dictionary", "i18n", "user-data", "client-user", "category", "form", "document", "site",
    "article", "article-version", "environment", "perm", "role", "user", "service",
    "backups", "hooks", "proxy", "files", "ai", "operation-log", "setup",
    "oss",
    "manage", "messaging",
]);

export function isGatewayScope(scope: string): boolean {
    return GATEWAY_SCOPE_RE.test(scope) && !GATEWAY_RESERVED_SCOPES.has(scope);
}
