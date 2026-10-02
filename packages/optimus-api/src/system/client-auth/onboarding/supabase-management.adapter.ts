import { BadRequestException, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ProviderManagementAdapter, ManagementAuthorizeInput, ManagementAuthorizeResult, ManagementCallbackInput, ManagementContext, ManagementResource, ManagementTokenSet, OnboardingDiscoverySnapshot, ProviderManagementError, ProviderSettingsChange, ProviderSettingsSnapshot } from "@optimus/auth-provider-contract";
import { createHmac } from "crypto";
import { settingsProject, supabaseSettingsPatch } from "./supabase-settings";
import { discoverSupabase } from "./provider-management.adapters";

const MANAGEMENT_ORIGIN = "https://api.supabase.com";

@Injectable()
export class SupabaseManagementAdapter implements ProviderManagementAdapter {
    private readonly preparations = new Map<string, Promise<Record<string, string>>>();
    readonly providerKind = "supabase";
    readonly capabilities = ["oauth2", "managed-discovery", "token-refresh"] as const;

    constructor(private readonly config: ConfigService) {}

    async authenticate(credentials: Record<string, string>): Promise<ManagementTokenSet> {
        if (!credentials.accessToken) throw new BadRequestException("Supabase management access token is incomplete");
        const token: ManagementTokenSet = {
            accessToken: credentials.accessToken,
            ...(credentials.refreshToken ? { refreshToken: credentials.refreshToken } : {}),
            ...(credentials.expiresAt ? { expiresAt: credentials.expiresAt } : {}),
            ...(credentials.scopes ? { scopes: credentials.scopes.split(/\s+/).filter(Boolean) } : {}),
            providerScope: { projectRef: credentials.projectRef || null },
        };
        if (token.refreshToken && token.expiresAt && Date.parse(token.expiresAt) <= Date.now() + 30_000) {
            const refreshed = await this.refresh(token);
            return { ...refreshed, providerScope: token.providerScope };
        }
        return token;
    }

    authorize(input: ManagementAuthorizeInput): ManagementAuthorizeResult {
        this.required("SUPABASE_OAUTH_CLIENT_SECRET");
        const url = new URL(`${MANAGEMENT_ORIGIN}/v1/oauth/authorize`);
        url.searchParams.set("response_type", "code");
        url.searchParams.set("client_id", this.required("SUPABASE_OAUTH_CLIENT_ID"));
        url.searchParams.set("redirect_uri", input.redirectUri);
        url.searchParams.set("state", input.state);
        if (input.codeChallenge) {
            url.searchParams.set("code_challenge", input.codeChallenge);
            url.searchParams.set("code_challenge_method", input.codeChallengeMethod || "S256");
        }
        const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
        return { authorizationUrl: url.toString(), providerKind: this.providerKind, expiresAt };
    }

    async exchangeCallback(input: ManagementCallbackInput): Promise<ManagementTokenSet> {
        const clientId = this.required("SUPABASE_OAUTH_CLIENT_ID");
        const clientSecret = this.required("SUPABASE_OAUTH_CLIENT_SECRET");
        const response = await fetch(`${MANAGEMENT_ORIGIN}/v1/oauth/token`, {
            method: "POST",
            headers: {
                "content-type": "application/x-www-form-urlencoded",
                accept: "application/json",
                authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
            },
            body: new URLSearchParams({
                grant_type: "authorization_code", code: input.code, redirect_uri: input.redirectUri,
                ...(input.codeVerifier ? { code_verifier: input.codeVerifier } : {}),
            }),
            signal: AbortSignal.timeout(10_000), redirect: "error",
        });
        const body = await response.json().catch(() => null) as Record<string, unknown> | null;
        if (!response.ok || typeof body?.access_token !== "string") throw new BadRequestException("Supabase OAuth token exchange failed");
        return tokenSet(body);
    }

    async refresh(token: ManagementTokenSet): Promise<ManagementTokenSet> {
        if (!token.refreshToken) throw new BadRequestException("Supabase OAuth refresh token is unavailable");
        const clientId = this.required("SUPABASE_OAUTH_CLIENT_ID");
        const clientSecret = this.required("SUPABASE_OAUTH_CLIENT_SECRET");
        const response = await fetch(`${MANAGEMENT_ORIGIN}/v1/oauth/token`, {
            method: "POST",
            headers: {
                "content-type": "application/x-www-form-urlencoded",
                accept: "application/json",
                authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
            },
            body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: token.refreshToken }),
            signal: AbortSignal.timeout(10_000), redirect: "error",
        });
        const body = await response.json().catch(() => null) as Record<string, unknown> | null;
        if (!response.ok || typeof body?.access_token !== "string") throw new ProviderManagementError(response.status === 400 || response.status === 401 ? "reauthorization_required" : "provider_management_unavailable");
        return tokenSet(body);
    }

    async listResources(token: ManagementTokenSet): Promise<ManagementResource[]> {
        const response = await fetch(`${MANAGEMENT_ORIGIN}/v1/projects`, {
            headers: { authorization: `Bearer ${token.accessToken}` }, signal: AbortSignal.timeout(10_000), redirect: "error",
        });
        const body = await response.json().catch(() => null);
        if (!response.ok || !Array.isArray(body)) throw new BadRequestException("Supabase project list request failed");
        return body.filter((item: any) => typeof item?.ref === "string").map((item: any) => ({
            key: item.ref,
            displayName: typeof item.name === "string" ? item.name : item.ref,
            scope: { projectRef: item.ref, organizationId: typeof item.organization_id === "string" ? item.organization_id : null },
            metadata: Object.fromEntries(Object.entries({ organizationSlug: item.organization_slug, region: item.region, status: item.status }).filter(([, value]) => typeof value === "string")) as Record<string, string>,
        }));
    }

    async getPublishableKey(token: ManagementTokenSet, projectRef: string): Promise<string | null> {
        let response: Response;
        try {
            response = await fetch(`${MANAGEMENT_ORIGIN}/v1/projects/${encodeURIComponent(projectRef)}/api-keys?reveal=true`, {
                headers: { authorization: `Bearer ${token.accessToken}` }, signal: AbortSignal.timeout(10_000), redirect: "error",
            });
        } catch { throw new ProviderManagementError("provider_management_unavailable"); }
        if (response.status === 401) throw new ProviderManagementError("reauthorization_required");
        if (response.status === 403) throw new ProviderManagementError("scope_insufficient", "secrets:read");
        const body = await response.json().catch(() => null);
        if (!response.ok || !Array.isArray(body)) throw new ProviderManagementError("provider_management_unavailable");
        const row = body.find((item: any) => item?.type === "publishable" && typeof item.api_key === "string" && item.api_key.startsWith("sb_publishable_"));
        if (!row && body.some((item: any) => item?.type === "publishable")) throw new ProviderManagementError("provider_management_unavailable");
        return row?.api_key || null;
    }

    prepareRuntimeCredential(token: ManagementTokenSet, context: ManagementContext): Promise<Record<string, string>> {
        const projectRef = settingsProject(context);
        // Deduplicate only the same project AND authorization. Never borrow
        // another grant's permission through an in-flight preparation.
        const pendingKey = projectRef + ":" + token.accessToken;
        const pending = this.preparations.get(pendingKey);
        if (pending) return pending;
        const preparation = this.preparePublishableKey(token, projectRef).finally(() => this.preparations.delete(pendingKey));
        this.preparations.set(pendingKey, preparation);
        return preparation;
    }

    private async preparePublishableKey(token: ManagementTokenSet, projectRef: string): Promise<Record<string, string>> {
        const existing = await this.getPublishableKey(token, projectRef);
        if (existing) return { publishableKey: existing };
        if (token.scopes?.length && !token.scopes.includes("secrets:write")) throw new ProviderManagementError("scope_insufficient", "secrets:write");
        let response: Response;
        try {
            response = await fetch(`${MANAGEMENT_ORIGIN}/v1/projects/${encodeURIComponent(projectRef)}/api-keys?reveal=true`, {
                method: "POST", headers: { authorization: `Bearer ${token.accessToken}`, "content-type": "application/json" },
                body: JSON.stringify({ type: "publishable", name: "Optimus Auth", description: "Public authentication client for Optimus" }),
                signal: AbortSignal.timeout(10_000), redirect: "error",
            });
        } catch { throw new ProviderManagementError("provider_management_unavailable"); }
        if (response.status === 401) throw new ProviderManagementError("reauthorization_required");
        if (response.status === 403) throw new ProviderManagementError("scope_insufficient", "secrets:write");
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new ProviderManagementError("provider_management_unavailable");
        if (body?.type === "publishable" && typeof body.api_key === "string" && body.api_key.startsWith("sb_publishable_")) return { publishableKey: body.api_key };
        // A creation response may omit the revealed value. Read the existing
        // list again; never issue another create on an uncertain outcome.
        const created = await this.getPublishableKey(token, projectRef);
        if (!created) throw new ProviderManagementError("provider_management_unavailable");
        return { publishableKey: created };
    }

    async discover(token: ManagementTokenSet, context: ManagementContext): Promise<OnboardingDiscoverySnapshot> {
        const projectRef = context.providerScope?.projectRef || context.publicConfig.projectRef;
        if (typeof projectRef !== "string" || !projectRef) throw new BadRequestException("Supabase projectRef is required for discovery");
        return discoverSupabase({ projectRef, accessToken: token.accessToken });
    }

    dashboardUrl(context: ManagementContext): string {
        return `https://supabase.com/dashboard/project/${settingsProject(context)}/auth/providers`;
    }

    async readSettings(token: ManagementTokenSet, context: ManagementContext): Promise<ProviderSettingsSnapshot> {
        const body = await this.settingsRequest(token, context);
        if (typeof body.external_google_enabled !== "boolean" || typeof body.uri_allow_list !== "string" ||
            [body.external_google_client_id, body.external_google_secret].some(value => value != null && typeof value !== "string")) throw new ProviderManagementError("provider_management_unavailable");
        const google = { enabled: body.external_google_enabled, clientId: body.external_google_client_id || "", secret: body.external_google_secret || "" };
        const revision = (value: unknown) => createHmac("sha256", this.required("AUTH_SECRET_ENCRYPTION_KEY")).update(JSON.stringify(value)).digest("hex");
        return { revision: revision({ google, redirects: body.uri_allow_list }), observedAt: new Date().toISOString(),
            methodRevisions: { google: revision(google) }, values: { googleEnabled: google.enabled, googleClientId: google.clientId,
                googleSecretConfigured: !!google.secret, redirects: body.uri_allow_list.split(",").map((value: string) => value.trim()).filter(Boolean) } };
    }

    validateSettingsChange(context: ManagementContext, current: ProviderSettingsSnapshot, change: ProviderSettingsChange) {
        return supabaseSettingsPatch(context, current, change).preview;
    }

    async updateSettings(token: ManagementTokenSet, context: ManagementContext, current: ProviderSettingsSnapshot, change: ProviderSettingsChange): Promise<void> {
        const { patch } = supabaseSettingsPatch(context, current, change);
        if (Object.keys(patch).length) await this.settingsRequest(token, context, patch);
    }

    private async settingsRequest(token: ManagementTokenSet, context: ManagementContext, patch?: Record<string, unknown>): Promise<Record<string, any>> {
        const project = settingsProject(context);
        let response: Response;
        try {
            response = await fetch(`${MANAGEMENT_ORIGIN}/v1/projects/${project}/config/auth`, {
                method: patch ? "PATCH" : "GET", headers: { authorization: `Bearer ${token.accessToken}`, ...(patch ? { "content-type": "application/json" } : {}) },
                ...(patch ? { body: JSON.stringify(patch) } : {}), signal: context.signal || AbortSignal.timeout(10_000), redirect: "error",
            });
        } catch { throw new ProviderManagementError("provider_management_unavailable"); }
        if (!response.ok) throw new ProviderManagementError(response.status === 401 ? "reauthorization_required" : response.status === 403 ? "scope_insufficient" : "provider_management_unavailable");
        const body = await response.json().catch(() => null);
        if (!body || typeof body !== "object" || Array.isArray(body)) throw new ProviderManagementError("provider_management_unavailable");
        return body;
    }

    private required(key: string): string {
        const value = this.config.get<string>(key);
        if (!value) throw new BadRequestException(`${key} is not configured`);
        return value;
    }
}

function tokenSet(body: Record<string, unknown>): ManagementTokenSet {
    const expiresIn = typeof body.expires_in === "number" ? body.expires_in : 3600;
    return {
        accessToken: String(body.access_token),
        ...(typeof body.refresh_token === "string" ? { refreshToken: body.refresh_token } : {}),
        ...(typeof body.token_type === "string" ? { tokenType: body.token_type } : {}),
        expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString(),
        ...(typeof body.scope === "string" ? { scopes: body.scope.split(/\s+/).filter(Boolean) } : {}),
    };
}
