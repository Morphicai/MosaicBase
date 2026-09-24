export interface Auth0ConnectionPresetOptions {
    domain: string;
    clientId: string;
    redirectUri: string;
    audience?: string;
    scope?: string;
    connection?: string;
}

/** Auth0 is deliberately a preset over generic-oidc, not a second protocol implementation. */
export function createAuth0ConnectionPreset(options: Auth0ConnectionPresetOptions): {
    driverKey: "generic-oidc";
    publicConfig: Record<string, unknown>;
} {
    const domain = options.domain.replace(/^https?:\/\//, "").replace(/\/+$/, "");
    if (!domain || !options.clientId || !options.redirectUri) throw new Error("Auth0 preset requires domain, clientId and redirectUri");
    const issuer = `https://${domain}/`;
    return {
        driverKey: "generic-oidc",
        publicConfig: {
            issuer,
            discoveryUrl: `${issuer}.well-known/openid-configuration`,
            clientId: options.clientId,
            redirectUri: options.redirectUri,
            scope: options.scope || "openid profile email",
            ...(options.audience ? { accessTokenAudience: options.audience } : {}),
            ...(options.connection ? { connection: options.connection } : {}),
        },
    };
}
