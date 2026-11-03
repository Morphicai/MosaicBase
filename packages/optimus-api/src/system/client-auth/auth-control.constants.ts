import { configuredAuthMf } from './auth-mf.config';
/** Runtime Driver allowlist. Historical migration-only keys do not belong here. */
export const AUTH_DRIVER_KEYS = [
    "local-password",
    "generic-oidc",
    "better-auth-oidc",
    "supabase-jwks",
    "supabase-google",
    "supabase-social",
    "supabase-password",
    "supabase-phone-otp",
    "wechat-web",
    "wechat-mini",
    "feishu-web",
    "remote-provider",
] as const;

export type AuthDriverKey = (typeof AUTH_DRIVER_KEYS)[number];

export function isAuthDriverKey(value: unknown): value is AuthDriverKey {
    return typeof value === "string" && (AUTH_DRIVER_KEYS.includes(value as AuthDriverKey) || configuredNpmDriverKeys().includes(value) || configuredAuthMf().some(item => item.driverKey === value));
}

/**
 * Only code already installed into this deployment may be listed here. This value is
 * deliberately a driver-key allowlist, never an npm package name to dynamically require.
 */
export function configuredNpmDriverKeys(): string[] {
    const raw = process.env.AUTH_NPM_PROVIDER_ALLOWLIST || "";
    return Array.from(new Set(raw.split(",").map((value) => value.trim()).filter((value) => /^[a-z][a-z0-9-]{0,63}$/.test(value))));
}

export function allowedAuthDriverKeys(): string[] {
    return Array.from(new Set([...AUTH_DRIVER_KEYS, ...configuredNpmDriverKeys(), ...configuredAuthMf().map(item => item.driverKey)]));
}
