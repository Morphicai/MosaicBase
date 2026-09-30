import { createHash, randomBytes } from "crypto";
import axios from "axios";
import {
    AuthProviderBeginResult,
    AuthProviderConnection,
    AuthProviderDriver,
    AuthProviderInput,
    AuthProviderTransaction,
    VerifiedExternalIdentity,
} from "@optimus/auth-provider-contract";
import { JwksResolver, normalizeIssuer, verifyJwtWithJwks } from "./jwt-verifier";
import { auth0GoogleSubject, GOOGLE_DISCOVERY_URL, GOOGLE_ISSUER } from "./google-preset";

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
    googleIssuerAliasAllowed?: boolean;
}

/** Generic Authorization Code + PKCE Driver used by Auth0 and compatible OIDC providers. */
export class GenericOidcProvider implements AuthProviderDriver {
    readonly driverKey = "generic-oidc";

    constructor(private readonly jwks = new JwksResolver()) {}

    async begin(connection: AuthProviderConnection, _transaction: AuthProviderTransaction): Promise<AuthProviderBeginResult> {
        const config = readConfig(connection);
        const discovery = await discover(config.issuer, config.discoveryUrl);
        const state = randomBytes(32).toString("base64url");
        const nonce = randomBytes(32).toString("base64url");
        const codeVerifier = randomBytes(48).toString("base64url");
        const challenge = createHash("sha256").update(codeVerifier).digest("base64url");
        const context: OidcContext = {
            state,
            nonce,
            codeVerifier,
            redirectUri: config.redirectUri,
            clientId: config.clientId,
            issuer: normalizeIssuer(discovery.issuer || config.issuer),
            authorizationEndpoint: discovery.authorization_endpoint,
            tokenEndpoint: discovery.token_endpoint,
            jwksUrl: discovery.jwks_uri || config.jwksUrl,
            googleIssuerAliasAllowed: config.issuer === GOOGLE_ISSUER && config.discoveryUrl === GOOGLE_DISCOVERY_URL,
        };
        const url = new URL(context.authorizationEndpoint);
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
        url.search = new URLSearchParams(authorizationParams).toString();
        return { kind: "redirect", authorizationUrl: url.toString(), transactionContext: context as unknown as Record<string, unknown> };
    }

    async complete(connection: AuthProviderConnection, transaction: AuthProviderTransaction, input: AuthProviderInput): Promise<VerifiedExternalIdentity> {
        assertNotExpired(transaction);
        const context = parseContext(transaction.context);
        if (input.state !== context.state) throw new Error("OIDC state is invalid");
        if (input.redirectUri !== undefined && input.redirectUri !== context.redirectUri) throw new Error("OIDC redirect URI is invalid");
        const code = stringValue(input.code);
        if (!code) throw new Error("OIDC authorization code is required");
        const response = await axios.post(context.tokenEndpoint, new URLSearchParams({
            grant_type: "authorization_code",
            code,
            client_id: context.clientId,
            redirect_uri: context.redirectUri,
            code_verifier: context.codeVerifier,
            ...(connection.secrets?.clientSecret ? { client_secret: connection.secrets.clientSecret } : {}),
        }).toString(), { timeout: 5000, headers: { "content-type": "application/x-www-form-urlencoded" } });
        const idToken = stringValue(response.data?.id_token);
        if (!idToken) throw new Error("OIDC token response has no id_token");
        const verified = await verifyJwtWithJwks(idToken, {
            issuer: context.issuer,
            alternateIssuers: context.googleIssuerAliasAllowed && context.issuer === GOOGLE_ISSUER ? ["accounts.google.com"] : undefined,
            audience: context.clientId,
            jwksUrl: context.jwksUrl,
            algorithms: ["RS256", "ES256"],
            nonce: context.nonce,
        }, this.jwks);
        const authenticatedAt = new Date();
        const googleEmail = stringValue(verified.claims.email);
        const googleHosted = googleEmail && (/@(?:gmail|googlemail)\.com$/i.test(googleEmail) ||
            (typeof verified.claims.hd === "string" && googleEmail.toLowerCase().endsWith(`@${verified.claims.hd.toLowerCase()}`)));
        const auth0Subject = connection.publicConfig.connection === "google-oauth2" && context.issuer !== GOOGLE_ISSUER
            ? auth0GoogleSubject(String(verified.claims.sub)) : null;
        return {
            connectionId: connection.connectionId,
            issuer: context.issuer,
            subject: String(verified.claims.sub),
            authenticatedAt,
            expiresAt: new Date(Number(verified.claims.exp) * 1000),
            evidence: { protocol: "oidc-authorization-code", algorithm: String(verified.header.alg) },
            ...(context.googleIssuerAliasAllowed && context.issuer === GOOGLE_ISSUER ? {
                canonicalIdentity: { issuer: GOOGLE_ISSUER, subject: String(verified.claims.sub), proof: "google-id-token" as const },
            } : {}),
            ...(auth0Subject ? {
                canonicalIdentity: { issuer: GOOGLE_ISSUER, subject: auth0Subject, proof: "trusted-upstream-google" as const },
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
                    value: googleEmail, source: "auth0-google-social", upstreamIssuer: context.issuer,
                    upstreamSubject: String(verified.claims.sub), observedAt: authenticatedAt,
                    method: "auth0-social-email-verified", evidenceRef: "verified-auth0-id-token",
                },
            } : {}),
            profile: pickProfile(verified.claims),
        };
    }

    /** Optional Auth0 SPA exchange: access tokens must target the configured API audience. */
    async completeAccessToken(connection: AuthProviderConnection, transaction: AuthProviderTransaction, input: AuthProviderInput): Promise<VerifiedExternalIdentity> {
        assertNotExpired(transaction);
        const config = readConfig(connection);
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
}

function readConfig(connection: AuthProviderConnection): Required<Pick<OidcPublicConfig, "issuer" | "clientId" | "redirectUri">> & OidcPublicConfig {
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
