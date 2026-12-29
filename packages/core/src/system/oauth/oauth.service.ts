import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import Provider, { errors, type AccessToken, type ClientMetadata, type Configuration, type RefreshToken } from "oidc-provider";
import type { NextFunction, Request, RequestHandler, Response } from "express";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { AuthService } from "../auth/auth.service";
import { OAuthAdapter } from "./oauth.adapter";
import { onAdminCredentialChanged, onAdminSourceChanged } from "../auth/auth-events";
import { OAuthSourceService, OAuthSourceSnapshot } from "./oauth-source.service";

export const CONTENT_SCOPES = [
    "platform:content:read",
    "platform:content:write",
    "platform:content-model:define",
    "platform:content-model:activate",
] as const;
export const SITE_SCOPES = ["platform:site:read", "platform:site:write"] as const;
export const DEPLOY_SCOPES = ["platform:deploy:read", "platform:deploy:write"] as const;
export const DEPLOY_APPROVAL_SCOPE = "platform:deploy:approve";
export const BOOTSTRAP_SCOPES = ["platform:deploy:bootstrap"] as const;
export const AUTH_SETUP_SCOPES = ["platform:auth:read", "platform:auth:write"] as const;
export const SERVICE_SCOPES = ["platform:service:read", "platform:service:write"] as const;
export const SERVICE_ADMIN_SCOPE = "platform:service:admin";
export const MCP_SCOPES = [...CONTENT_SCOPES, ...SITE_SCOPES, ...DEPLOY_SCOPES, DEPLOY_APPROVAL_SCOPE, ...BOOTSTRAP_SCOPES, ...AUTH_SETUP_SCOPES, ...SERVICE_SCOPES, SERVICE_ADMIN_SCOPE] as const;

export interface OAuthAccessContext {
    userId: string;
    credentialVersion: number;
    scopes: string[];
    grantId: string;
    clientId: string;
    expiresAt: number;
}

/** oidc-provider owns protocol state; this service owns deployment and application policy. */
@Injectable()
export class OAuthService implements OnModuleDestroy {
    private readonly logger = new Logger(OAuthService.name);
    private unsubscribeCredentialEvents: () => void = () => {};
    private unsubscribeSourceEvents: () => void = () => {};
    readonly provider: Provider;
    readonly issuer: string;
    readonly resource: string;
    private readonly registrationBuckets = new Map<string, { windowStart: number; count: number }>();

    constructor(
        private readonly adapter: OAuthAdapter,
        private readonly config: ConfigService,
        private readonly auth: AuthService,
        private readonly sources: OAuthSourceService,
    ) {
        const configuredIssuer = config.get<string>("MOSAIC_OAUTH_ISSUER");
        const publicOrigin = configuredIssuer || config.get<string>("MOSAIC_PORTAL_PUBLIC_URL") || config.get<string>("SITE_PUBLIC_URL") || "http://localhost:8084";
        this.issuer = publicOrigin.replace(/\/$/, "");
        this.resource = (config.get<string>("MOSAIC_MCP_RESOURCE_URL") || `${this.issuer}/mcp`).replace(/\/$/, "");
        const adminPublicUrl = config.get<string>("MOSAIC_ADMIN_PUBLIC_URL") || config.get<string>("SITE_DOMAIN") || config.get<string>("MOSAIC_ADMIN_BASE_URL");
        const issuerHostname = new URL(this.issuer).hostname;
        const adminHostname = adminPublicUrl ? new URL(adminPublicUrl).hostname : issuerHostname;
        const configuredCookieDomain = config.get<string>("MOSAIC_OAUTH_INTERACTION_COOKIE_DOMAIN")?.trim().replace(/^\./, "").toLowerCase();
        if (configuredCookieDomain && ![issuerHostname, adminHostname].every(hostname => hostname === configuredCookieDomain || hostname.endsWith(`.${configuredCookieDomain}`))) {
            throw new Error("MOSAIC_OAUTH_INTERACTION_COOKIE_DOMAIN must be a shared parent of the OAuth issuer and Admin public hostnames");
        }
        if (process.env.NODE_ENV === "production" && issuerHostname !== adminHostname && !configuredCookieDomain) {
            throw new Error("MOSAIC_OAUTH_INTERACTION_COOKIE_DOMAIN is required when OAuth issuer and Admin use different hostnames");
        }
        if (process.env.NODE_ENV === "production" && (!configuredIssuer || !config.get<string>("MOSAIC_MCP_RESOURCE_URL"))) {
            throw new Error("MOSAIC_OAUTH_ISSUER and MOSAIC_MCP_RESOURCE_URL are required whenever OAuth/MCP is enabled in production");
        }
        const accessTokenTtl = Number(this.config.get<string>("MOSAIC_OAUTH_ACCESS_TOKEN_TTL") || 3600);
        if (!Number.isSafeInteger(accessTokenTtl) || accessTokenTtl <= 0 || (process.env.NODE_ENV === "production" && accessTokenTtl !== 3600)) {
            throw new Error("OAuth access token TTL must be 3600 seconds in production");
        }
        const configuration: Configuration = {
            adapter: name => this.adapter.forModel(name),
            clients: [],
            scopes: ["openid", ...MCP_SCOPES],
            responseTypes: ["code"],
            clientDefaults: {
                token_endpoint_auth_method: "none",
                grant_types: ["authorization_code", "refresh_token"],
                response_types: ["code"],
                application_type: "native",
            } as any,
            extraClientMetadata: {
                properties: ["mosaic_policy"],
                validator: (_ctx, _key, _value, metadata) => this.validateClientMetadata(metadata),
            },
            routes: {
                authorization: "/oauth/authorize",
                token: "/oauth/token",
                registration: "/oauth/register",
                revocation: "/oauth/revoke",
                introspection: "/oauth/introspect",
                jwks: "/oauth/jwks",
                userinfo: "/oauth/userinfo",
            },
            jwks: { keys: this.loadSigningKeys() },
            cookies: {
                keys: [String(config.get("jwt.secretkey"))],
                long: { httpOnly: true, sameSite: "lax", secure: this.issuer.startsWith("https:") },
                short: { httpOnly: true, sameSite: "lax", secure: this.issuer.startsWith("https:"), domain: configuredCookieDomain || undefined },
            },
            pkce: { required: () => true },
            clockTolerance: 0,
            rotateRefreshToken: async ctx => {
                const token = ctx.oidc.entities.RefreshToken;
                if (token?.grantId && !await this.isGrantCurrent(token.grantId)) {
                    await this.adapter.revokeByGrantId(token.grantId);
                    throw new errors.InvalidGrant("grant is no longer active");
                }
                return true;
            },
            issueRefreshToken: () => true,
            revokeGrantPolicy: () => true,
            ttl: {
                AuthorizationCode: 60,
                IdToken: 3600,
                AccessToken: accessTokenTtl,
                RefreshToken: 30 * 24 * 60 * 60,
                Grant: 30 * 24 * 60 * 60,
                Interaction: 600,
                Session: 24 * 60 * 60,
            },
            interactions: { url: (_ctx, interaction) => `/oauth/interaction/${interaction.uid}` },
            loadExistingGrant: async ctx => {
                const grantId = ctx.oidc.result?.consent?.grantId || ctx.oidc.session.grantIdFor(ctx.oidc.client.clientId);
                if (grantId && await this.isGrantCurrent(grantId)) return ctx.oidc.provider.Grant.find(grantId);
                return undefined;
            },
            findAccount: async (_ctx, sub) => {
                const user = await this.auth.validateUser({ id: sub });
                if (!user || user.mustChangePassword) return undefined;
                return {
                    accountId: String(user.id),
                    claims: async () => ({ sub: String(user.id), email: user.email || undefined, name: user.fullName || user.account }),
                } as any;
            },
            extraTokenClaims: async (_ctx, token) => ({ type: "oauth_access", grant_id: "grantId" in token ? token.grantId : undefined }),
            features: {
                devInteractions: { enabled: false },
                registration: { enabled: true },
                registrationManagement: { enabled: true },
                revocation: {
                    enabled: true,
                    allowedPolicy: async (_ctx, client, token) => client.clientAuthMethod !== "none" || token.clientId === client.clientId,
                },
                introspection: {
                    enabled: true,
                    allowedPolicy: async (ctx, client, token) => {
                        if (client.clientAuthMethod === "none" && token.clientId !== ctx.oidc.client.clientId) return false;
                        if (token.kind === "AccessToken" && (!this.tokenTargetsMcp(token as AccessToken) || token.extra?.type !== "oauth_access")) return false;
                        return this.isGrantCurrent("grantId" in token ? token.grantId : undefined);
                    },
                },
                resourceIndicators: {
                    enabled: true,
                    getResourceServerInfo: (_ctx, resource) => {
                        if (resource !== this.resource) throw new errors.InvalidTarget("Unknown MCP resource");
                        return { scope: MCP_SCOPES.join(" "), audience: this.resource, accessTokenTTL: accessTokenTtl, accessTokenFormat: "opaque" };
                    },
                    defaultResource: () => this.resource,
                    useGrantedResource: () => true,
                },
            },
        };
        this.provider = new Provider(this.issuer, configuration);
        this.provider.on("grant.revoked", (_ctx, grantId) => {
            void this.adapter.revokeGrantState(grantId).catch(error => this.logger.error("OAuth grant-state revocation failed", error));
        });
        this.provider.on("grant.destroyed", grant => {
            void this.adapter.revokeGrantState(grant.jti).catch(error => this.logger.error("OAuth destroyed-grant cleanup failed", error));
        });
        this.provider.on("server_error", (ctx, error) => {
            const rotated = ctx.oidc?.entities?.RotatedRefreshToken;
            if (!rotated?.grantId) {
                this.logger.error("OAuth provider server error", error);
                return;
            }
            void this.adapter.revokeByGrantId(rotated.grantId).catch(revokeError => this.logger.error("OAuth failed-rotation compensation failed", revokeError));
            this.logger.error("OAuth token endpoint failed after refresh rotation; grant revoked", error);
        });
        this.unsubscribeCredentialEvents = onAdminCredentialChanged(({ userId, reason }) => {
            void this.revokeUserGrants(userId).catch(error => this.logger.error(`OAuth grant revocation failed after ${reason}`, error));
        });
        this.unsubscribeSourceEvents = onAdminSourceChanged(selector => {
            void this.revokeSourceGrants(selector).catch(error => this.logger.error("OAuth source grant revocation failed", error));
        });
    }

    onModuleDestroy(): void {
        this.unsubscribeCredentialEvents();
        this.unsubscribeSourceEvents();
    }

    /** Mount before Express body parsers; only interaction pages return to Nest. */
    protocolMiddleware(): RequestHandler {
        const callback = this.provider.callback();
        const publicOrigin = new URL(this.issuer);
        return (req: Request, res: Response, next: NextFunction) => {
            const path = req.path;
            const serve = () => {
                // oidc-provider builds endpoint URLs from the request origin. Override it only
                // from explicit public configuration, never from Host/X-Forwarded-Host.
                req.headers.host = publicOrigin.host;
                Object.defineProperty(req, "protocol", { value: publicOrigin.protocol.slice(0, -1), configurable: true });
                if (publicOrigin.protocol === "https:") Object.defineProperty(req.socket, "encrypted", { value: true, configurable: true });
                callback(req, res);
            };
            if (path.startsWith("/oauth/interaction/") || path.startsWith("/oauth/clients/") || path === "/.well-known/oauth-protected-resource") return next();
            if (path === "/.well-known/oauth-authorization-server") {
                req.url = "/.well-known/openid-configuration";
                serve();
                return;
            }
            if (path === "/.well-known/openid-configuration" || path.startsWith("/oauth/")) {
                if (path === "/oauth/register" && req.method === "POST") {
                    void (async () => {
                        if (!await this.allowRegistration(req)) {
                            res.status(429).json({ error: "registration_rate_limited" });
                            return;
                        }
                        if (!await this.adapter.reserveClient()) {
                            res.status(429).json({ error: "registration_quota_exceeded" });
                            return;
                        }
                        res.on("finish", () => {
                            if (res.statusCode === 201) return;
                            void this.adapter.releaseClientReservation().catch(error => this.logger.error("OAuth DCR reservation release failed", error));
                        });
                        serve();
                    })().catch(next);
                    return;
                }
                serve();
                return;
            }
            next();
        };
    }

    getMcpResourceUrl(): string {
        return this.resource;
    }

    getAdminInteractionUrl(uid: string): string {
        const configured = this.config.get<string>("MOSAIC_ADMIN_PUBLIC_URL") || this.config.get<string>("SITE_DOMAIN") || this.config.get<string>("MOSAIC_ADMIN_BASE_URL");
        if (!configured) throw new Error("MOSAIC_ADMIN_PUBLIC_URL is required for OAuth interactions");
        const origin = new URL(configured).origin;
        return `${origin}/oauth/interaction/${encodeURIComponent(uid)}`;
    }

    captureSource(record: Parameters<OAuthSourceService["capture"]>[0]): OAuthSourceSnapshot | undefined {
        return this.sources.capture(record);
    }

    async latestSource(userId: string): Promise<OAuthSourceSnapshot | undefined> {
        const serialized = await this.adapter.latestSource(userId);
        if (!serialized) return undefined;
        try { return JSON.parse(serialized); }
        catch { return undefined; }
    }

    async createConsentGrant(input: { clientId: string; userId: string; scopes: string[]; source?: OAuthSourceSnapshot }): Promise<string> {
        const user = await this.auth.validateUser({ id: input.userId });
        if (!user || user.mustChangePassword) throw new Error("invalid_account");
        const scopes = input.scopes.filter(scope => MCP_SCOPES.includes(scope as any) || scope === "openid");
        const grant = new this.provider.Grant({ accountId: String(user.id), clientId: input.clientId });
        const resourceScopes = scopes.filter(scope => MCP_SCOPES.includes(scope as any));
        if (scopes.includes("openid")) grant.addOIDCScope("openid");
        if (resourceScopes.length) {
            // Keep discovery and resource authorization consistent. oidc-provider requires
            // globally advertised scopes in the OIDC grant as well as the resource grant.
            grant.addOIDCScope(resourceScopes.join(" "));
            grant.addResourceScope(this.resource, resourceScopes);
        }
        const grantId = await grant.save();
        await this.adapter.createGrantState({
            grantId,
            clientId: input.clientId,
            userId: String(user.id),
            credentialVersion: user.credentialVersion,
            scopes,
            sourceEpoch: input.source ? JSON.stringify(input.source) : undefined,
        });
        return grantId;
    }

    async verifyAccessToken(rawToken: string): Promise<OAuthAccessContext | null> {
        try {
            const token = await this.provider.AccessToken.find(rawToken.replace(/^Bearer\s+/i, ""));
            if (!token || !token.isValid || !token.grantId || !token.accountId) return null;
            if (!this.tokenTargetsMcp(token)) return null;
            if (token.extra?.type !== "oauth_access") return null;
            if (!await this.provider.Client.find(String(token.clientId))) return null;
            const state = await this.currentGrantState(token.grantId);
            if (!state || String(state.userId) !== String(token.accountId) || String(state.clientId) !== String(token.clientId)) return null;
            return {
                userId: String(token.accountId),
                credentialVersion: state.credentialVersion,
                scopes: String(token.scope || "").split(/\s+/).filter(scope => MCP_SCOPES.includes(scope as any)),
                grantId: token.grantId,
                clientId: String(token.clientId),
                expiresAt: token.exp!,
            };
        } catch {
            return null;
        }
    }

    async revokeUserGrants(userId: string): Promise<void> {
        await this.adapter.revokeUserGrants(userId);
    }

    async revokeClient(clientId: string): Promise<void> {
        await this.adapter.revokeClient(clientId);
    }

    async revokeSourceGrants(selector: { connectionId?: string; realmId?: string; adminIdentityId?: string }): Promise<void> {
        await this.adapter.revokeSourceGrants(selector);
    }

    private tokenTargetsMcp(token: AccessToken): boolean {
        if (token.aud) return (Array.isArray(token.aud) ? token.aud : [token.aud]).includes(this.resource);
        try { return token.resourceServer?.identifier() === this.resource; }
        catch { return false; }
    }

    async isSetupCallbackGrantCurrent(grantId: string, userId: string, clientId: string): Promise<boolean> {
        const state = await this.currentGrantState(grantId);
        if (!state || String(state.userId) !== userId || state.clientId !== clientId) return false;
        try {
            const scopes: unknown = JSON.parse(state.scopes);
            return Array.isArray(scopes) && scopes.includes(BOOTSTRAP_SCOPES[0]);
        } catch { return false; }
    }

    private async isGrantCurrent(grantId?: string): Promise<boolean> {
        return !!(grantId && await this.currentGrantState(grantId));
    }

    private async currentGrantState(grantId: string) {
        const state = await this.adapter.grantState(grantId);
        if (!state || state.revoked || (state.expiresAt && Number(state.expiresAt) <= Date.now())) return null;
        const user = await this.auth.validateUser({ id: String(state.userId) });
        if (!user || user.mustChangePassword || user.credentialVersion !== state.credentialVersion) return null;
        if (state.sourceEpoch) {
            let source: OAuthSourceSnapshot;
            try { source = JSON.parse(state.sourceEpoch); }
            catch { return null; }
            if (!await this.sources.isCurrent(source, String(state.userId))) return null;
        }
        return state;
    }

    private validateClientMetadata(metadata: ClientMetadata): void {
        delete (metadata as any).mosaic_policy;
        if (metadata.token_endpoint_auth_method && metadata.token_endpoint_auth_method !== "none") throw new errors.InvalidClientMetadata("Only public clients are supported");
        if (metadata.grant_types && (metadata.grant_types.length !== 2 || !metadata.grant_types.includes("authorization_code") || !metadata.grant_types.includes("refresh_token"))) {
            throw new errors.InvalidClientMetadata("Unsupported grant_types");
        }
        if (metadata.response_types && (metadata.response_types.length !== 1 || metadata.response_types[0] !== "code")) throw new errors.InvalidClientMetadata("Only response_type=code is supported");
        const requestedScopes = typeof metadata.scope === "string" ? metadata.scope.split(/\s+/).filter(Boolean) : [];
        if (requestedScopes.some(scope => scope !== "openid" && !MCP_SCOPES.includes(scope as any))) throw new errors.InvalidClientMetadata("Unsupported scope");
        // oidc-provider validates client metadata scopes against global AS scopes. Content scopes are
        // resource-specific, so retain the allowlist check but do not misclassify them as OIDC scopes.
        delete metadata.scope;
        const redirectUris = metadata.redirect_uris || [];
        if (!redirectUris.length || !redirectUris.every(isAllowedRedirect)) throw new errors.InvalidClientMetadata("Invalid redirect_uris");
    }

    private async allowRegistration(req: Request): Promise<boolean> {
        const now = Date.now();
        const forwarded = req.headers["x-mosaic-client-ip"];
        const trustedPortal = this.config.get<string>("MOSAIC_OAUTH_TRUST_PORTAL_CLIENT_IP") === "true" && typeof forwarded === "string" && /^[0-9a-fA-F:.,]{3,64}$/.test(forwarded);
        const key = trustedPortal ? forwarded : req.ip || "unknown";
        const bucket = this.registrationBuckets.get(key);
        if (!bucket || now - bucket.windowStart >= 60 * 60 * 1000) this.registrationBuckets.set(key, { windowStart: now, count: 1 });
        else {
            bucket.count += 1;
            if (bucket.count > 20) return false;
        }
        return true;
    }

    private loadSigningKeys(): any[] {
        const configured = this.config.get<string>("MOSAIC_OAUTH_JWKS_PATH");
        const identityRoot = this.config.get<string>("MOSAIC_BOOTSTRAP_IDENTITY_DIR");
        const path = configured || (identityRoot ? join(identityRoot, "oauth-jwks.json") : process.env.NODE_ENV === "test" || process.env.NODE_ENV === "e2e" || process.env.TEST_MODE === "true"
            ? join(tmpdir(), `mosaic-oauth-jwks-${process.pid}.json`)
            : join(process.cwd(), "data", "oauth", "jwks.json"));
        if (existsSync(path)) {
            const parsed = JSON.parse(readFileSync(path, "utf8"));
            if (!Array.isArray(parsed.keys) || !parsed.keys.length) throw new Error("MOSAIC_OAUTH_JWKS_PATH contains no signing keys");
            chmodSync(path, 0o600);
            return parsed.keys;
        }
        const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
        const jwk = { ...privateKey.export({ format: "jwk" }), kid: randomUUID(), use: "sig", alg: "RS256" };
        mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
        const temporary = `${path}.${process.pid}.tmp`;
        writeFileSync(temporary, JSON.stringify({ keys: [jwk] }), { mode: 0o600, flag: "wx" });
        renameSync(temporary, path);
        chmodSync(path, 0o600);
        return [jwk];
    }
}

function isAllowedRedirect(value: string): boolean {
    try {
        const url = new URL(value);
        if (url.username || url.password || url.hash) return false;
        if (url.protocol === "https:") return true;
        return url.protocol === "http:" && ["127.0.0.1", "::1", "localhost"].includes(url.hostname);
    } catch { return false; }
}
