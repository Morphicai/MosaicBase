/**
 * Clean-install Auth topology. This module intentionally contains only stable,
 * non-secret configuration and has no NestJS or TypeORM imports, so it can be
 * reviewed as data and consumed by setup and migrations alike.
 *
 * Auth0/Supabase/WeChat/phone/remote Connections are tenant-owned operator
 * configuration. They, credential references and all credential payloads must
 * never be added here.
 */
export const AUTH_BOOTSTRAP_DEFINITION = {
    identityDomain: {
        domainKey: "legacy-client-users",
        name: "Legacy C端用户目录",
        ownerScope: "system",
        enabled: true,
    },
    localPasswordConnection: {
        connectionKey: "legacy-local-password",
        driverKey: "local-password",
        ownerScope: "system",
        credentialRef: null,
        credentialVersion: 1,
        publicConfig: null,
        enabled: true,
    },
    realm: {
        realmKey: "legacy-client",
        name: "Legacy C端认证入口",
        publicConfig: null,
        sessionPolicy: null,
        enabled: true,
    },
    defaultBinding: {
        enabled: true,
        isDefault: true,
        displayOrder: 0,
        bindingConfig: null,
    },
} as const;
