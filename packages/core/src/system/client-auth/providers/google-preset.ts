import { BadRequestException } from "@nestjs/common";

export const GOOGLE_ISSUER = "https://accounts.google.com";
export const GOOGLE_DISCOVERY_URL = `${GOOGLE_ISSUER}/.well-known/openid-configuration`;

/** Google-specific protocol fields are platform-owned; only client ID and callback are operator inputs. */
export function googlePublicConfig(input: Record<string, unknown>): Record<string, unknown> {
    const config = { issuer: GOOGLE_ISSUER, discoveryUrl: GOOGLE_DISCOVERY_URL, clientId: input.clientId, redirectUri: input.redirectUri, scope: "openid profile email" };
    assertGoogleConnectionConfig(config);
    return config;
}

export function assertGoogleConnectionConfig(value: unknown): void {
    const config = value as Record<string, unknown> | null | undefined;
    if (!config || config.issuer !== GOOGLE_ISSUER || config.discoveryUrl !== GOOGLE_DISCOVERY_URL || config.scope !== "openid profile email" ||
        typeof config.clientId !== "string" || !config.clientId.trim() || typeof config.redirectUri !== "string") {
        throw new BadRequestException("Google Connection 配置不完整或包含非 Google 协议参数");
    }
    if (Object.keys(config).some((key) => !["issuer", "discoveryUrl", "scope", "clientId", "redirectUri"].includes(key))) {
        throw new BadRequestException("Google Connection 只允许受控 OIDC 配置字段");
    }
    let redirect: URL;
    try { redirect = new URL(config.redirectUri); } catch { throw new BadRequestException("Google callback URL 无效"); }
    if (redirect.pathname !== "/api/auth/callback" || redirect.search || redirect.hash ||
        (redirect.protocol !== "https:" && !(process.env.NODE_ENV !== "production" && redirect.protocol === "http:" && ["localhost", "127.0.0.1"].includes(redirect.hostname)))) {
        throw new BadRequestException("Google callback 必须使用平台固定 /api/auth/callback 路径");
    }
}

/** A reviewed Auth0 Google Social Connection may expose the original Google subject. */
export function assertGoogleMethodConfig(value: unknown): void {
    const config = value as Record<string, unknown> | null | undefined;
    if (config?.connection !== "google-oauth2") {
        assertGoogleConnectionConfig(value);
        return;
    }
    if (typeof config.issuer !== "string" || typeof config.clientId !== "string" || !config.clientId.trim() ||
        typeof config.redirectUri !== "string" || config.scope !== "openid profile email") {
        throw new BadRequestException("Auth0 Google Social Connection 配置不完整");
    }
    let issuer: URL;
    let discovery: URL;
    try {
        issuer = new URL(config.issuer);
        discovery = new URL(typeof config.discoveryUrl === "string" ? config.discoveryUrl : `${issuer.origin}/.well-known/openid-configuration`);
    } catch { throw new BadRequestException("Auth0 Google issuer 无效"); }
    if (issuer.protocol !== "https:" || issuer.pathname !== "/" || issuer.search || issuer.hash ||
        discovery.origin !== issuer.origin || discovery.pathname !== "/.well-known/openid-configuration") {
        throw new BadRequestException("Auth0 Google issuer 或 discovery URL 无效");
    }
    if (Object.keys(config).some((key) => !["issuer", "discoveryUrl", "scope", "clientId", "redirectUri", "connection", "accessTokenAudience"].includes(key))) {
        throw new BadRequestException("Auth0 Google Connection 包含不允许的公开字段");
    }
    assertPlatformCallback(String(config.redirectUri));
}

export function auth0GoogleSubject(value: string): string | null {
    const match = /^google-oauth2\|([0-9]{1,191})$/.exec(value);
    return match ? match[1] : null;
}

function assertPlatformCallback(value: string): void {
    let redirect: URL;
    try { redirect = new URL(value); } catch { throw new BadRequestException("Google callback URL 无效"); }
    if (redirect.pathname !== "/api/auth/callback" || redirect.search || redirect.hash ||
        (redirect.protocol !== "https:" && !(process.env.NODE_ENV !== "production" && redirect.protocol === "http:" && ["localhost", "127.0.0.1"].includes(redirect.hostname)))) {
        throw new BadRequestException("Google callback 必须使用平台固定 /api/auth/callback 路径");
    }
}
