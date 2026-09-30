/**
 * Clean-install Auth topology. This module intentionally contains only stable,
 * non-secret configuration and has no NestJS or TypeORM imports, so it can be
 * reviewed as data and consumed by setup and migrations alike.
 *
 * Auth0/Supabase/WeChat/phone/remote Connections are tenant-owned operator
 * configuration. They, credential references and all credential payloads must
 * never be added here.
 */
/** Canonical identifiers used by new SDKs, Portal builds and session claims. */
export const DEFAULT_CLIENT_AUTH_REALM_KEY = "default-client";
export const DEFAULT_CLIENT_IDENTITY_DOMAIN_KEY = "default-client-users";
export const USERNAME_PASSWORD_CONNECTION_KEY = "username-password";

export interface AuthBootstrapDefinition {
    identityDomain: { domainKey: string; name: string; ownerScope: string; enabled: boolean };
    realm: { realmKey: string; name: string; publicConfig: null; sessionPolicy: null; enabled: boolean };
    localPasswordConnection?: { connectionKey: string; driverKey: "local-password"; ownerScope: string; credentialRef: null; credentialVersion: number; publicConfig: null; enabled: boolean };
    defaultBinding?: { enabled: boolean; isDefault: boolean; displayOrder: number; bindingConfig: null };
}

/** A fresh installation has a default C-end boundary but no mandatory login method. */
export const AUTH_BOOTSTRAP_DEFINITION: AuthBootstrapDefinition = {
    identityDomain: {
        domainKey: DEFAULT_CLIENT_IDENTITY_DOMAIN_KEY,
        name: "默认 C端用户目录",
        ownerScope: "system",
        enabled: true,
    },
    realm: {
        realmKey: DEFAULT_CLIENT_AUTH_REALM_KEY,
        name: "默认 C端认证入口",
        publicConfig: null,
        sessionPolicy: null,
        enabled: true,
    },
};
