import { managedIdentity, managedProofSources, readManagedAccount, validateManagedClaims, mapManagedIdentity, validateManagedEvidence } from "./managed-oidc-identity";
import { validateReviewedIdentityEvidence } from "./reviewed-identity-evidence";
import { oidcLibrary, oauthLibrary } from "./federation-libraries";
import axios from "axios";
import { BadRequestException } from "@nestjs/common";
import {
    AuthProviderBeginResult,
    AuthProviderConnection,
    AuthProviderDriver,
    AuthProviderInput,
    AuthProviderTransaction,
    VerifiedExternalIdentity,
} from "@mosaic-base/auth-provider-contract";
import { JwksResolver, normalizeIssuer, verifyJwtWithJwks } from "./jwt-verifier";
import { auth0GoogleSubject, GOOGLE_DISCOVERY_URL, GOOGLE_ISSUER } from "./google-preset";
import { connectionLoginDomains, loginDomainOfIdentifier } from "../auth-login-domains";

/**
 * 企业 OIDC 域名的邮箱证明源。Connection 声明 loginDomains 时,来自该 IdP 的
 * 邮箱断言(email 域命中声明域)被采信为已验证标识:管理员声明域名 + 试登录护栏
 * (ssoEnforced 开启前置)共同构成信任锚,等价于 SAML JIT 信任自配置 IdP 的语义。
 * Entra ID 等 IdP 常不签发 email_verified,此处不以它为门槛。
 */
export const OIDC_DOMAIN_EMAIL_SOURCE = "oidc-domain-email";

/**
 * IdP 自证邮箱的证明源(slack-oidc-onboarding):IdP 在 id_token/userinfo 显式签发
 * email_verified=true 时采信——信任锚是 IdP 自身的邮箱验证,身份域白名单仍需显式登记。
 * 供管理域等不允许声明 loginDomains 的泳道使用(Slack 等会签发 email_verified 的 IdP)。
 */
export const OIDC_VERIFIED_EMAIL_SOURCE = "oidc-verified-email";

interface OidcContext {
    state: string;
    nonce: string;
    codeVerifier: string;
    redirectUri: string;
    clientId: string;
    issuer: string;
    authorizationEndpoint: string;
    tokenEndpoint: string;
    jwksUrl: string;
    userinfoEndpoint?: string;
    googleIssuerAliasAllowed?: boolean;
}

/** Generic Authorization Code + PKCE Driver used by Auth0 and compatible OIDC providers. */
export class GenericOidcProvider implements AuthProviderDriver {
    readonly driverKey: string = "generic-oidc";
    identityEvidenceSources(connection: AuthProviderConnection) {
        const sources = managedProofSources(connection);
        // 声明了登录域名的企业 IdP 承接待定域名的邮箱证明;未声明的 Connection 不发该源。
        const declaredDomains = connectionLoginDomains(connection.publicConfig);
        return { email: ['google-id-token','auth0-google-social','supabase-google-social', OIDC_VERIFIED_EMAIL_SOURCE,
            ...(declaredDomains.length ? [OIDC_DOMAIN_EMAIL_SOURCE] : []),
            ...(sources.email ? [sources.email] : [])], phone: sources.phone ? [sources.phone] : [] };
    }
    supportsAccountSecurity(connection: AuthProviderConnection) { return managedIdentity(connection); }
    readAccountSecurityState(connection: AuthProviderConnection, subject: string) { return readManagedAccount(connection, subject); }
    validateIdentityEvidence(connection, _transaction, identity) { if (managedIdentity(connection)) validateManagedEvidence(connection, identity); else validateReviewedIdentityEvidence(connection, identity); }

    constructor(private readonly jwks = new JwksResolver()) {}

    async begin(connection: AuthProviderConnection, _transaction: AuthProviderTransaction): Promise<AuthProviderBeginResult> {
        const config = oidcPublicConfig(connection);
        const discovery = await discover(config.issuer, config.discoveryUrl);
        const client = oidcLibrary();
        const state = client.randomState();
        const nonce = client.randomNonce();
        const codeVerifier = client.randomPKCECodeVerifier();
        const challenge = await client.calculatePKCECodeChallenge(codeVerifier);
        const context: OidcContext = {
            state,
            nonce,
            codeVerifier,
            redirectUri: config.redirectUri,
            clientId: config.clientId,
            issuer: discovery.issuer || config.issuer,
            authorizationEndpoint: discovery.authorization_endpoint,
            tokenEndpoint: discovery.token_endpoint,
            jwksUrl: discovery.jwks_uri || config.jwksUrl,
            ...(typeof discovery.userinfo_endpoint === "string" ? { userinfoEndpoint: discovery.userinfo_endpoint } : {}),
            googleIssuerAliasAllowed: config.issuer === GOOGLE_ISSUER && config.discoveryUrl === GOOGLE_DISCOVERY_URL,
        };
        const authorizationParams: Record<string, string> = {
            response_type: "code",
            client_id: context.clientId,
            redirect_uri: context.redirectUri,
            scope: config.scope,
            state,
            nonce,
            code_challenge: challenge,
            code_challenge_method: "S256",
        };
        // Auth0 database/social Connection selection is administrator-owned
        // Connection configuration, never browser input. Generic OIDC providers
        // that do not understand this optional parameter can simply omit it.
        if (config.connection) authorizationParams.connection = config.connection;
        if (config.prompt !== undefined) {
            if (config.prompt !== 'login') throw new Error('OIDC prompt is invalid');
            authorizationParams.prompt = config.prompt;
        }
        if (config.maxAge !== undefined) {
            if (!Number.isInteger(config.maxAge) || config.maxAge < 0 || config.maxAge > 86400) throw new Error("OIDC maxAge is invalid");
            authorizationParams.max_age = String(config.maxAge);
        }
        const oidcConfig = new client.Configuration({ issuer: context.issuer, authorization_endpoint: context.authorizationEndpoint }, context.clientId);
        if (allowDevelopmentHttp(context.authorizationEndpoint)) client.allowInsecureRequests(oidcConfig);
        const url = client.buildAuthorizationUrl(oidcConfig, authorizationParams);
        return { mode: "redirect", authorizationUrl: url.toString(), transactionContext: context as unknown as Record<string, unknown> };
    }

    async complete(connection: AuthProviderConnection, transaction: AuthProviderTransaction, input: AuthProviderInput): Promise<VerifiedExternalIdentity> {
        assertNotExpired(transaction);
        const context = parseContext(transaction.context);
        // 客户端输入错误按 400 语义化拒绝(review 修复 C2):裸 Error 会落 5xx 监控、掩盖真实故障
        if (input.state !== context.state) throw new BadRequestException({ code: "invalid_state", message: "OIDC state is invalid" });
        if (input.redirectUri !== undefined && input.redirectUri !== context.redirectUri) throw new BadRequestException({ code: "invalid_state", message: "OIDC redirect URI is invalid" });
        const code = stringValue(input.code);
        if (!code) throw new Error("OIDC authorization code is required");
        const oauth = oauthLibrary();
        const server = {
            issuer: context.issuer, authorization_endpoint: context.authorizationEndpoint,
            token_endpoint: context.tokenEndpoint, jwks_uri: context.jwksUrl,
            id_token_signing_alg_values_supported: ["RS256", "ES256"],
        };
        const client = { client_id: context.clientId, [oauth.clockTolerance]: 0 };
        const params = new URLSearchParams({ code, state: String(input.state) });
        const authorization = oauth.validateAuthResponse(server, client, params, context.state);
        const response = await oauth.authorizationCodeGrantRequest(server, client,
            connection.secrets?.clientSecret ? oauth.ClientSecretPost(connection.secrets.clientSecret) : oauth.None(),
            authorization, context.redirectUri, context.codeVerifier, {
                [oauth.allowInsecureRequests]: allowDevelopmentHttp(context.tokenEndpoint),
                [oauth.customFetch]: async (url: string, request: RequestInit) => {
                    // Keep the project's bounded HTTP transport, but delegate protocol/claims to the library.
                    const result = await axios.post(url, String(request.body), { timeout: 5000,
                        headers: Object.fromEntries(new Headers(request.headers).entries()) });
                    return new Response(JSON.stringify(result.data), { status: result.status || 200,
                        headers: { "content-type": "application/json" } });
                },
            });
        const tokenResponse = await response.clone().json();
        const idToken = stringValue(tokenResponse.id_token);
        if (!idToken) throw new Error("OIDC token response has no id_token");
        const verified = await verifyJwtWithJwks(idToken, {
            issuer: context.issuer,
            alternateIssuers: context.googleIssuerAliasAllowed && context.issuer === GOOGLE_ISSUER ? ["accounts.google.com"] : undefined,
            audience: context.clientId,
            jwksUrl: context.jwksUrl,
            algorithms: ["RS256", "ES256"],
            nonce: context.nonce,
        }, this.jwks);
        // Google documents two issuer identifiers. Verify against that fixed allowlist before
        // passing the actual verified identifier into the standard claims processor.
        const actualIssuer = String(verified.claims.iss);
        await oauth.processAuthorizationCodeResponse({ ...server, issuer: actualIssuer },
            { ...client, id_token_signed_response_alg: verified.header.alg }, response, {
                expectedNonce: context.nonce, requireIdToken: true,
                ...(typeof connection.publicConfig.maxAge === "number" ? { maxAge: connection.publicConfig.maxAge } : {}),
            });
        if (verified.claims.azp !== undefined && verified.claims.azp !== context.clientId) throw new Error("OIDC authorized party is invalid");
        await this.validateVerifiedClaims(connection, transaction, verified.claims);
        let profileClaims = verified.claims;
        if (context.userinfoEndpoint && typeof tokenResponse.access_token === "string") {
            const profile = await axios.get(context.userinfoEndpoint, { timeout: 5000, maxRedirects: 0,
                headers: { Authorization: `Bearer ${tokenResponse.access_token}` } });
            if (profile.data?.sub !== verified.claims.sub) throw new Error("OIDC UserInfo subject does not match");
            profileClaims = { ...profile.data, ...verified.claims };
        }
        const authenticatedAt = typeof verified.claims.auth_time === "number"
            ? new Date(verified.claims.auth_time * 1000) : transaction.createdAt;
        if (authenticatedAt.getTime() > Date.now() + 60_000) throw new Error("OIDC authentication time is invalid");
        const googleEmail = stringValue(verified.claims.email);
        const googleHosted = googleEmail && (/@(?:gmail|googlemail)\.com$/i.test(googleEmail) ||
            (typeof verified.claims.hd === "string" && googleEmail.toLowerCase().endsWith(`@${verified.claims.hd.toLowerCase()}`)));
        const auth0Subject = connection.publicConfig.connection === "google-oauth2" && context.issuer !== GOOGLE_ISSUER
            ? auth0GoogleSubject(String(verified.claims.sub)) : null;
        // 企业 OIDC(非 Google 预设):邮箱域命中本 Connection 声明的 loginDomains 时,
        // 采信为已验证邮箱证明——信任锚是管理员的域名声明,不要求 IdP 签发 email_verified。
        const declaredEmail = !context.googleIssuerAliasAllowed && typeof profileClaims.email === "string" && connectionLoginDomains(connection.publicConfig).length
            ? (() => {
                const email = String(profileClaims.email);
                const domain = loginDomainOfIdentifier(email);
                return domain && connectionLoginDomains(connection.publicConfig).includes(domain) ? email : null;
            })()
            : null;
        // IdP 自证邮箱(非 Google 预设、无域名声明时):IdP 显式签发 email_verified=true 才产出
        // oidc-verified-email 证明——管理域泳道禁止 loginDomains,此路径是其可用的邮箱证明形态。
        const idpVerifiedEmail = !context.googleIssuerAliasAllowed && !auth0Subject && !declaredEmail
            && typeof profileClaims.email === "string" && verified.claims.email_verified === true
            ? String(profileClaims.email) : null;
        const identity: VerifiedExternalIdentity = {
            connectionId: connection.connectionId,
            issuer: normalizeIssuer(context.issuer),
            subject: String(verified.claims.sub),
            authenticatedAt,
            expiresAt: new Date(Number(verified.claims.exp) * 1000),
            evidence: { protocol: "oidc-authorization-code", algorithm: String(verified.header.alg) },
            ...(context.googleIssuerAliasAllowed && context.issuer === GOOGLE_ISSUER ? {
                autoLinkEligible: true, canonicalIdentity: { issuer: GOOGLE_ISSUER, subject: String(verified.claims.sub), proof: "google-id-token" as const },
            } : {}),
            ...(auth0Subject ? {
                autoLinkEligible: true, canonicalIdentity: { issuer: GOOGLE_ISSUER, subject: auth0Subject, proof: "trusted-upstream-google" as const },
            } : {}),
            ...(context.googleIssuerAliasAllowed && context.issuer === GOOGLE_ISSUER && googleHosted && verified.claims.email_verified === true ? {
                verifiedEmail: {
                    value: googleEmail, source: "google-id-token", upstreamIssuer: GOOGLE_ISSUER,
                    upstreamSubject: String(verified.claims.sub), observedAt: authenticatedAt,
                    method: "oidc-email-verified", evidenceRef: "verified-google-id-token",
                },
            } : {}),
            ...(auth0Subject && googleHosted && verified.claims.email_verified === true ? {
                verifiedEmail: {
                    value: googleEmail, source: "auth0-google-social", upstreamIssuer: normalizeIssuer(context.issuer),
                    upstreamSubject: String(verified.claims.sub), observedAt: authenticatedAt,
                    method: "auth0-social-email-verified", evidenceRef: "verified-auth0-id-token",
                },
            } : {}),
            ...(declaredEmail ? {
                verifiedEmail: {
                    value: declaredEmail, source: OIDC_DOMAIN_EMAIL_SOURCE, upstreamIssuer: normalizeIssuer(context.issuer),
                    upstreamSubject: String(verified.claims.sub), observedAt: authenticatedAt,
                    method: "oidc-email-verified", evidenceRef: "verified-oidc-id-token",
                },
            } : {}),
            ...(idpVerifiedEmail ? {
                verifiedEmail: {
                    value: idpVerifiedEmail, source: OIDC_VERIFIED_EMAIL_SOURCE, upstreamIssuer: normalizeIssuer(context.issuer),
                    upstreamSubject: String(verified.claims.sub), observedAt: authenticatedAt,
                    method: "oidc-email-verified", evidenceRef: "verified-oidc-id-token",
                },
            } : {}),
            profile: pickProfile(profileClaims),
        };
        return mapManagedIdentity(connection, transaction, identity, verified.claims);
    }

    /** Deployed OIDC adapters can enforce additional signed claims after standard verification. */
    protected async validateVerifiedClaims(connection: AuthProviderConnection, _transaction: AuthProviderTransaction, claims: Record<string, unknown>): Promise<void> { await validateManagedClaims(connection, claims); }

    /** Optional Auth0 SPA exchange: access tokens must target the configured API audience. */
    async completeAccessToken(connection: AuthProviderConnection, transaction: AuthProviderTransaction, input: AuthProviderInput): Promise<VerifiedExternalIdentity> {
        assertNotExpired(transaction);
        const config = oidcPublicConfig(connection);
        const token = stringValue(input.accessToken);
        if (!token || !config.accessTokenAudience) throw new Error("OIDC access-token exchange is not configured");
        const verified = await verifyJwtWithJwks(token, {
            issuer: config.issuer,
            audience: config.accessTokenAudience,
            jwksUrl: config.jwksUrl || `${normalizeIssuer(config.issuer)}/.well-known/jwks.json`,
            algorithms: ["RS256", "ES256"],
        }, this.jwks);
        return {
            connectionId: connection.connectionId,
            issuer: normalizeIssuer(config.issuer),
            subject: String(verified.claims.sub),
            authenticatedAt: new Date(),
            expiresAt: new Date(Number(verified.claims.exp) * 1000),
            evidence: { protocol: "oidc-access-token-exchange", algorithm: String(verified.header.alg), accessTokenType: "access_token" },
            profile: pickProfile(verified.claims),
        };
    }
}

export interface OidcPublicConfig {
    issuer: string;
    discoveryUrl?: string;
    jwksUrl?: string;
    clientId: string;
    redirectUri: string;
    scope?: string;
    accessTokenAudience?: string;
    /** Optional provider-side connection name, e.g. an Auth0 database connection. */
    connection?: string;
    /** Force a current IdP authentication for paths requiring reauthentication. */
    maxAge?: number;
    prompt?: 'login';
}

export function oidcPublicConfig(connection: AuthProviderConnection): Required<Pick<OidcPublicConfig, "issuer" | "clientId" | "redirectUri">> & OidcPublicConfig {
    const config = connection.publicConfig as Partial<OidcPublicConfig>;
    if (!stringValue(config.issuer) || !stringValue(config.clientId) || !stringValue(config.redirectUri)) throw new Error("OIDC Connection config is incomplete");
    if (Object.keys(config).some((key) => /(^|_)(client[_-]?secret|app[_-]?secret|signing[_-]?secret|jwt[_-]?secret|api[_-]?key|private[_-]?key|password|credential[_-]?ref|access[_-]?token|refresh[_-]?token)($|_)/i.test(key))) {
        throw new Error("OIDC secret must use credentialRef");
    }
    if (config.connection !== undefined && !stringValue(config.connection)) throw new Error("OIDC provider connection is invalid");
    return { issuer: config.issuer, clientId: config.clientId, redirectUri: config.redirectUri, scope: config.scope || "openid profile email", ...config } as any;
}

async function discover(issuer: string, discoveryUrl?: string): Promise<any> {
    const url = discoveryUrl || `${normalizeIssuer(issuer)}/.well-known/openid-configuration`;
    const response = await axios.get(url, { timeout: 5000 });
    const data = response.data;
    if (!data?.authorization_endpoint || !data?.token_endpoint || !data?.jwks_uri) throw new Error("OIDC discovery is incomplete");
    if (data.issuer && normalizeIssuer(data.issuer) !== normalizeIssuer(issuer)) throw new Error("OIDC discovery issuer is not trusted");
    return data;
}

function parseContext(value: Record<string, unknown>): OidcContext {
    const context = value as Partial<OidcContext>;
    for (const key of ["state", "nonce", "codeVerifier", "redirectUri", "clientId", "issuer", "authorizationEndpoint", "tokenEndpoint", "jwksUrl"] as const) {
        if (!stringValue(context[key])) throw new Error("OIDC transaction context is incomplete");
    }
    return context as OidcContext;
}

function assertNotExpired(transaction: AuthProviderTransaction): void {
    if (transaction.expiresAt.getTime() <= Date.now()) throw new Error("Auth transaction is expired");
}

function pickProfile(claims: Record<string, unknown>): Record<string, unknown> {
    return compactProfile({
        email: stringValue(claims.email),
        emailVerified: claims.email_verified === true,
        displayName: stringValue(claims.name) || stringValue(claims.nickname),
        avatar: stringValue(claims.picture),
        username: stringValue(claims.preferred_username),
    });
}

function compactProfile(values: Record<string, unknown>): Record<string, unknown> {
    return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined && value !== null && value !== ""));
}

function stringValue(value: unknown): string | undefined {
    return typeof value === "string" && value.length > 0 ? value : undefined;
}

function allowDevelopmentHttp(value: string): boolean {
    const url = new URL(value);
    return process.env.NODE_ENV !== "production" && url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
}
