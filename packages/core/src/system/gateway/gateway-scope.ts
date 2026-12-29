export const GATEWAY_RESERVED_SCOPES = new Set([
    "api", "admin", "internal", "auth", "site-oidc", "system", "health", "metrics-lite", "docs", "public",
    "login", "register", "captcha", "update", "m",
    "dictionary", "i18n", "user-data", "client-user", "category", "form", "document", "site",
    "article", "article-version", "environment", "perm", "role", "user", "service",
    "backups", "hooks", "proxy", "files", "ai", "operation-log", "setup",
    "oss",
    // 平台自己的内容模型管理面(统一内容管理),不是子应用 scope。
    "manage", "messaging",
]);

export function isGatewayScope(scope: string): boolean {
    return /^[a-z][a-z0-9-]{0,49}$/.test(scope) && !GATEWAY_RESERVED_SCOPES.has(scope);
}
