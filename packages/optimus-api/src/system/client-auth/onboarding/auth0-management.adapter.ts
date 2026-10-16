import { BadRequestException, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ManagementContext, ManagementTokenSet, ProviderManagementAdapter, OnboardingDiscoverySnapshot } from "@mosaic-base/auth-provider-contract";
import { discoverAuth0 } from "./provider-management.adapters";

@Injectable()
export class Auth0ManagementAdapter implements ProviderManagementAdapter {
    readonly providerKind = "auth0";
    readonly capabilities = ["m2m-client-credentials", "managed-discovery"] as const;

    constructor(private readonly config: ConfigService) {}

    async authenticate(credentials: Record<string, string>): Promise<ManagementTokenSet> {
        const domain = credentials.domain;
        const clientId = credentials.clientId;
        const clientSecret = credentials.clientSecret;
        if (!domain || !clientId || !clientSecret || !/^[a-z0-9.-]+$/i.test(domain)) throw new BadRequestException("Auth0 management credential is incomplete");
        const base = `https://${domain}`;
        const response = await fetch(`${base}/oauth/token`, {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, audience: `${base}/api/v2/`, grant_type: "client_credentials" }),
            signal: AbortSignal.timeout(10_000), redirect: "error",
        });
        const body = await response.json().catch(() => null) as Record<string, unknown> | null;
        if (!response.ok || typeof body?.access_token !== "string") throw new BadRequestException("Auth0 management credential was rejected");
        const expiresIn = typeof body.expires_in === "number" ? body.expires_in : 86_400;
        return { accessToken: body.access_token, expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString(), providerScope: { tenantDomain: domain } };
    }

    async discover(token: ManagementTokenSet, context: ManagementContext): Promise<OnboardingDiscoverySnapshot> {
        const domain = token.providerScope?.tenantDomain;
        if (!domain) throw new BadRequestException("Auth0 tenant domain is missing from the management grant");
        return discoverAuth0({ domain, accessToken: token.accessToken }, { publicConfig: context.publicConfig });
    }
}
