import axios from "axios";
import { AuthProviderConnection, AuthProviderDriver, AuthProviderTransaction, AuthProviderInput, VerifiedExternalIdentity } from "@mosaic-base/auth-provider-contract";
import { joseLibrary, oidcLibrary } from "./federation-libraries";
import { JwksResolver, VerifiedJwt, verifyJwtWithJwks } from "./jwt-verifier";
import { assertSupabasePublicKey } from "./supabase-public-key";
import { supabaseGoogleConfig } from "./supabase-google.provider";

/** Generic server-owned Supabase OAuth flow for configured redirect providers. */
export class SupabaseSocialProvider implements AuthProviderDriver {
    readonly driverKey = "supabase-social";
    constructor(private readonly jwks: JwksResolver = new JwksResolver()) {}

    async begin(connection: AuthProviderConnection) {
        const config = supabaseGoogleConfig(connection.publicConfig);
        const provider = providerValue(connection.publicConfig.provider);
        const oidc = oidcLibrary(), state = oidc.randomState(), codeVerifier = oidc.randomPKCECodeVerifier();
        const redirect = new URL(config.redirectUri); redirect.searchParams.set("state", state);
        const url = new URL(config.issuer + "/authorize");
        url.searchParams.set("provider", provider); url.searchParams.set("redirect_to", redirect.toString());
        if (provider === "azure") url.searchParams.set("scopes", "email");
        url.searchParams.set("code_challenge", await oidc.calculatePKCECodeChallenge(codeVerifier)); url.searchParams.set("code_challenge_method", "s256");
        return { mode: "redirect" as const, authorizationUrl: url.toString(), transactionContext: { state, codeVerifier, issuer: config.issuer, redirectUri: config.redirectUri, provider } };
    }

    async complete(connection: AuthProviderConnection, transaction: AuthProviderTransaction, input: AuthProviderInput): Promise<VerifiedExternalIdentity> {
        const config = supabaseGoogleConfig(connection.publicConfig), provider = providerValue(connection.publicConfig.provider);
        if (transaction.expiresAt.getTime() <= Date.now()) throw new Error("Auth transaction is expired");
        if (!input.code || typeof input.code !== "string" || input.state !== transaction.context.state || transaction.context.provider !== provider ||
            transaction.context.issuer !== config.issuer || transaction.context.redirectUri !== config.redirectUri || typeof transaction.context.codeVerifier !== "string") throw new Error("Supabase social transaction is invalid");
        const clientKey = connection.secrets?.clientKey;
        if (!clientKey) throw new Error("Supabase public client key is unavailable");
        assertSupabasePublicKey(clientKey);
        const response = await axios.post(config.issuer + "/token?grant_type=pkce", { auth_code: input.code, code_verifier: transaction.context.codeVerifier },
            { timeout: 5000, maxRedirects: 0, headers: { apikey: clientKey }, maxContentLength: 65536 });
        const body = response.data;
        if (typeof body?.access_token !== "string" || !body.user || body.user.id === undefined) throw new Error("Supabase did not return the authenticated user");
        const verified = await verifySupabaseAccessToken(config, clientKey, body.access_token, body.user, this.jwks);
        const user = verified.user;
        if (String(user.id) !== String(verified.jwt.claims.sub) || !Array.isArray(user.identities) || !user.identities.some(identity => identity.provider === provider)) throw new Error("Supabase social identity does not match the selected provider");
        const authenticatedAt = new Date();
        const profile = Object.fromEntries(Object.entries({
            email: typeof user.email === "string" ? user.email : undefined,
            emailVerified: user.email_confirmed_at !== undefined && user.email_confirmed_at !== null,
            displayName: typeof user.user_metadata?.full_name === "string" ? user.user_metadata.full_name : typeof user.user_metadata?.name === "string" ? user.user_metadata.name : undefined,
            avatar: typeof user.user_metadata?.avatar_url === "string" ? user.user_metadata.avatar_url : typeof user.user_metadata?.picture === "string" ? user.user_metadata.picture : undefined,
        }).filter(([, value]) => value !== undefined));
        return { connectionId: connection.connectionId, issuer: config.issuer, subject: String(verified.jwt.claims.sub), authenticatedAt,
            expiresAt: new Date(Number(verified.jwt.claims.exp) * 1000), evidence: { protocol: "supabase-social-pkce", algorithm: String(verified.jwt.header.alg) }, profile };
    }
}

export function providerValue(value: unknown): string {
    const supported = ["apple", "azure", "bitbucket", "discord", "facebook", "figma", "fly", "github", "gitlab", "keycloak", "kakao", "linkedin", "linkedin_oidc", "notion", "snapchat", "spotify", "slack", "slack_oidc", "twitch", "twitter", "workos", "zoom"];
    if (typeof value !== "string" || !supported.includes(value)) throw new Error("Supabase social provider is invalid");
    return value;
}

export async function verifySupabaseAccessToken(config: { issuer: string; jwksUrl: string }, clientKey: string, token: string, exchangedUser: any, jwks: JwksResolver): Promise<{ jwt: VerifiedJwt; user: any }> {
    const jose = joseLibrary(), header = jose.decodeProtectedHeader(token);
    if (header.alg === "HS256") {
        if (header.jku || header.x5u || header.jwk || header.crit) throw new Error("Supabase JWT header is not allowed");
        const claims = jose.decodeJwt(token), now = Math.floor(Date.now() / 1000), audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
        if (claims.iss !== config.issuer || !audiences.includes("authenticated") || typeof claims.sub !== "string" || !claims.sub || !Number.isSafeInteger(claims.exp) || claims.exp <= now || claims.nbf !== undefined && (!Number.isSafeInteger(claims.nbf) || claims.nbf > now)) throw new Error("Supabase JWT claims are invalid");
        let user: any;
        try { user = (await axios.get(config.issuer + "/user", { timeout: 5000, maxRedirects: 0, maxContentLength: 65536, headers: { apikey: clientKey, Authorization: `Bearer ${token}` } })).data; }
        catch { throw new Error("Supabase Auth server did not verify the current user"); }
        return { jwt: { header, claims }, user };
    }
    const jwt = await verifyJwtWithJwks(token, { issuer: config.issuer, audience: "authenticated", jwksUrl: config.jwksUrl, algorithms: ["RS256", "ES256"] }, jwks);
    return { jwt, user: exchangedUser };
}
