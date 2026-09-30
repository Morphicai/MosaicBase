import axios from "axios";
import { AuthProviderConnection, AuthProviderDriver, AuthProviderTransaction, AuthProviderInput, VerifiedExternalIdentity } from "@optimus/auth-provider-contract";
import { oidcLibrary } from "./federation-libraries";
import { GOOGLE_ISSUER } from "./google-preset";
import { JwksResolver, normalizeIssuer, verifyJwtWithJwks } from "./jwt-verifier";

/** Server-owned Supabase PKCE flow: browser never supplies a Supabase or Google token pair. */
export class SupabaseGoogleProvider implements AuthProviderDriver {
    readonly driverKey = "supabase-google";
    constructor(private readonly jwks: JwksResolver = new JwksResolver()) {}
    async begin(connection: AuthProviderConnection) {
        const config = supabaseGoogleConfig(connection.publicConfig);
        const oidc = oidcLibrary(), state = oidc.randomState(), codeVerifier = oidc.randomPKCECodeVerifier();
        const redirect = new URL(config.redirectUri); redirect.searchParams.set("state", state);
        const url = new URL(config.issuer + "/authorize");
        url.searchParams.set("provider", "google");url.searchParams.set("redirect_to", redirect.toString());
        url.searchParams.set("code_challenge", await oidc.calculatePKCECodeChallenge(codeVerifier));url.searchParams.set("code_challenge_method", "s256");
        return { kind: "redirect" as const, authorizationUrl: url.toString(), transactionContext: { state, codeVerifier, issuer: config.issuer, redirectUri: config.redirectUri } };
    }
    async complete(connection: AuthProviderConnection, transaction: AuthProviderTransaction, input: AuthProviderInput): Promise<VerifiedExternalIdentity> {
        const config = supabaseGoogleConfig(connection.publicConfig);
        if (transaction.expiresAt.getTime() <= Date.now()) throw new Error("Auth transaction is expired");
        if (!input.code || typeof input.code !== "string" || input.state !== transaction.context.state ||
            transaction.context.issuer !== config.issuer || transaction.context.redirectUri !== config.redirectUri || typeof transaction.context.codeVerifier !== "string") throw new Error("Supabase Google transaction is invalid");
        const apikey = connection.secrets?.publishableKey;
        if (!apikey) throw new Error("Supabase publishable key is unavailable");
        const response = await axios.post(config.issuer+"/token?grant_type=pkce", { auth_code: input.code, code_verifier: transaction.context.codeVerifier },
            { timeout: 5000, maxRedirects: 0, headers: { apikey }, maxContentLength: 65536 });
        const body = response.data;
        if (typeof body?.access_token !== "string" || typeof body.provider_token !== "string") throw new Error("Supabase did not return the current Google provider proof");
        const verified = await verifyJwtWithJwks(body.access_token, { issuer: config.issuer, audience: "authenticated", jwksUrl: config.jwksUrl, algorithms: ["RS256","ES256"] }, this.jwks);
        if (body.user?.id !== verified.claims.sub || !Array.isArray(body.user?.identities)) throw new Error("Supabase authenticated user does not match the token");
        const googleResponse = await axios.get("https://openidconnect.googleapis.com/v1/userinfo", { timeout: 5000, maxRedirects: 0,
            headers: { Authorization: `Bearer ${body.provider_token}` }, maxContentLength: 16384 });
        const google = googleResponse.data;
        if (typeof google?.sub !== "string" || !google.sub || google.sub.length > 191 || !body.user.identities.some(identity => identity.provider === "google" &&
            (identity.identity_data?.sub === google.sub || identity.provider_id === google.sub || identity.id === google.sub))) {
            throw new Error("Current Google identity is not the authenticated Supabase identity");
        }
        const authenticatedAt = new Date();
        const email = typeof google.email === "string" ? google.email : undefined;
        const hosted = email && (/@(?:gmail|googlemail)\.com$/i.test(email) || typeof google.hd === "string" && email.toLowerCase().endsWith("@"+google.hd.toLowerCase()));
        return { connectionId: connection.connectionId, issuer: config.issuer, subject: String(verified.claims.sub), authenticatedAt,
            expiresAt: new Date(Number(verified.claims.exp)*1000), evidence: { protocol: "supabase-google-pkce", algorithm: String(verified.header.alg) },
            canonicalIdentity: { issuer: GOOGLE_ISSUER, subject: google.sub, proof: "supabase-google-userinfo" },
            ...(hosted && google.email_verified === true ? { verifiedEmail: { value: email, source: "supabase-google-social", upstreamIssuer: config.issuer,
                upstreamSubject: String(verified.claims.sub), observedAt: authenticatedAt, method: "supabase-google-userinfo", evidenceRef: "verified-supabase-google-pkce" } } : {}),
            profile: Object.fromEntries(Object.entries({ email, emailVerified: google.email_verified === true, displayName: typeof google.name === "string" ? google.name : undefined,
                avatar: typeof google.picture === "string" ? google.picture : undefined }).filter(([,value])=>value!==undefined)) };
    }
}
export function supabaseGoogleConfig(value: Record<string,unknown>): { issuer: string; redirectUri: string; jwksUrl: string } {
    if (typeof value.issuer !== "string" || typeof value.redirectUri !== "string") throw new Error("Supabase Google requires issuer and callback");
    const issuer = normalizeIssuer(value.issuer), url = new URL(issuer), redirect = new URL(value.redirectUri);
    const safe = (target:URL) => target.protocol === "https:" || process.env.NODE_ENV !== "production" && target.protocol === "http:" && ["localhost","127.0.0.1"].includes(target.hostname);
    if (!safe(url) || !safe(redirect) || !url.pathname.endsWith("/auth/v1") || redirect.pathname !== "/api/auth/callback" ||
        [url,redirect].some(target=>target.username||target.password||target.hash||target.search)) throw new Error("Supabase Google source/callback is invalid");
    return { issuer, redirectUri: value.redirectUri, jwksUrl: typeof value.jwksUrl === "string" ? value.jwksUrl : issuer+"/.well-known/jwks.json" };
}
