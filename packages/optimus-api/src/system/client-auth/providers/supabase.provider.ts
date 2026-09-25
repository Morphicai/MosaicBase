import {
    AuthProviderBeginResult,
    AuthProviderConnection,
    AuthProviderDriver,
    AuthProviderInput,
    AuthProviderTransaction,
    VerifiedExternalIdentity,
} from "@optimus/auth-provider-contract";
import { JwksResolver, normalizeIssuer, verifyJwtWithJwks } from "./jwt-verifier";

export class SupabaseJwksProvider implements AuthProviderDriver {
    readonly driverKey = "supabase-jwks";

    constructor(private readonly jwks = new JwksResolver()) {}

    async begin(): Promise<AuthProviderBeginResult> {
        return { kind: "credential-request", challenge: { tokenType: "Bearer", provider: "supabase" } };
    }

    async complete(connection: AuthProviderConnection, transaction: AuthProviderTransaction, input: AuthProviderInput): Promise<VerifiedExternalIdentity> {
        if (transaction.expiresAt.getTime() <= Date.now()) throw new Error("Auth transaction is expired");
        if (connection.secrets && Object.keys(connection.secrets).some((key) => /secret|signing|jwt/i.test(key))) throw new Error("Supabase shared signing secrets are not supported");
        const config = connection.publicConfig as Record<string, unknown>;
        const issuer = stringValue(config.issuer);
        const jwksUrl = stringValue(config.jwksUrl);
        const audience = stringValue(config.audience) || "authenticated";
        if (!issuer || !jwksUrl) throw new Error("Supabase Connection requires fixed issuer and jwksUrl");
        const token = stringValue(input.accessToken);
        if (!token) throw new Error("Supabase access token is required");
        const verified = await verifyJwtWithJwks(token, {
            issuer: normalizeIssuer(issuer),
            audience,
            jwksUrl,
            // Supabase projects may use legacy RSA signing keys or modern
            // ES256/P-256 keys. Keep the default a fixed, asymmetric allowlist
            // rather than inheriting the generic OIDC RS256-only default.
            // An administrator may still configure `algorithms` to narrow it.
            algorithms: Array.isArray(config.algorithms) ? config.algorithms.filter((value): value is string => typeof value === "string") : ["RS256", "ES256"],
        }, this.jwks);
        const metadata = isRecord(verified.claims.user_metadata) ? verified.claims.user_metadata : {};
        return {
            connectionId: connection.connectionId,
            issuer: normalizeIssuer(issuer),
            subject: String(verified.claims.sub),
            authenticatedAt: new Date(),
            expiresAt: new Date(Number(verified.claims.exp) * 1000),
            evidence: { protocol: "supabase-jwks", algorithm: String(verified.header.alg), accessTokenType: "supabase-access-token" },
            profile: compactProfile({
                email: stringValue(verified.claims.email),
                emailVerified: verified.claims.email_verified === true,
                displayName: stringValue(metadata.full_name) || stringValue(metadata.name),
                avatar: stringValue(metadata.avatar_url) || stringValue(metadata.picture),
                username: stringValue(metadata.preferred_username) || stringValue(metadata.user_name),
            }),
        };
    }
}

function stringValue(value: unknown): string | undefined {
    return typeof value === "string" && value.length > 0 ? value : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === "object" && !Array.isArray(value);
}

function compactProfile(values: Record<string, unknown>): Record<string, unknown> {
    return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined && value !== null && value !== ""));
}
