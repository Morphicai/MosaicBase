import axios from "axios";
import { AuthProviderBeginResult, AuthProviderConnection, AuthProviderDriver, AuthProviderInput, AuthProviderTransaction, ProviderVerificationRequired, VerifiedExternalIdentity, AuthFormSchema } from "@optimus/auth-provider-contract";
import { assertSupabasePublicKey } from "./supabase-public-key";
import { supabaseGoogleConfig } from "./supabase-google.provider";
import { JwksResolver } from "./jwt-verifier";
import { verifySupabaseAccessToken } from "./supabase-social.provider";

const emailPasswordForm: AuthFormSchema = {
    version: 1,
    fields: [
        { id: "identifier", type: "text", label: "邮箱", semantic: "identifier", inputMode: "email", required: true, validation: { format: "email", maxLength: 320 } },
        { id: "password", type: "password", label: "密码", semantic: "password", secret: true, required: true, validation: { minLength: 1, maxLength: 1024 } },
    ],
    operations: ["signIn", "signUp"],
    submitLabel: "登录",
};

/** Server-only Supabase email/password proof. Passwords and Supabase tokens never leave this Driver. */
export class SupabasePasswordProvider implements AuthProviderDriver {
    readonly driverKey = "supabase-password";
    constructor(private readonly jwks: JwksResolver = new JwksResolver()) {}

    async begin(_connection: AuthProviderConnection, _transaction: AuthProviderTransaction): Promise<AuthProviderBeginResult> {
        return { kind: "credential-request", form: emailPasswordForm };
    }

    async complete(connection: AuthProviderConnection, transaction: AuthProviderTransaction, input: AuthProviderInput): Promise<VerifiedExternalIdentity> {
        if (transaction.expiresAt.getTime() <= Date.now()) throw new Error("Auth transaction is expired");
        const config = supabaseGoogleConfig(connection.publicConfig);
        const clientKey = connection.secrets?.clientKey;
        if (!clientKey) throw new Error("Supabase public client key is unavailable");
        assertSupabasePublicKey(clientKey);
        const identifier = typeof input.identifier === "string" ? input.identifier : "";
        const password = typeof input.password === "string" ? input.password : "";
        if (!identifier || !password || !identifier.includes("@")) throw new Error("邮箱和密码不能为空");
        const response = await axios.post(config.issuer + "/token?grant_type=password", { email: identifier, password }, {
            timeout: 5000, maxRedirects: 0, maxContentLength: 65536, headers: { apikey: clientKey },
        });
        const body = response.data;
        if (typeof body?.access_token !== "string" || !body.user?.id) throw new Error("Supabase password authentication did not return a user");
        const verified = await verifySupabaseAccessToken(config, clientKey, body.access_token, body.user, this.jwks);
        if (String(verified.jwt.claims.sub) !== String(verified.user.id)) throw new Error("Supabase user does not match the authenticated token");
        return {
            connectionId: connection.connectionId,
            issuer: config.issuer,
            subject: String(verified.jwt.claims.sub),
            authenticatedAt: new Date(),
            expiresAt: new Date(Number(verified.jwt.claims.exp) * 1000),
            evidence: { protocol: "supabase-password", algorithm: String(verified.jwt.header.alg) },
            profile: {
                ...(typeof verified.user.email === "string" ? { email: verified.user.email } : {}),
                ...(verified.user.email_confirmed_at ? { emailVerified: true } : {}),
                ...(typeof verified.user.user_metadata?.full_name === "string" ? { displayName: verified.user.user_metadata.full_name } : {}),
            },
        };
    }

    async register(connection: AuthProviderConnection, transaction: AuthProviderTransaction, input: AuthProviderInput): Promise<VerifiedExternalIdentity | ProviderVerificationRequired> {
        if (transaction.expiresAt.getTime() <= Date.now()) throw new Error("Auth transaction is expired");
        const config = supabaseGoogleConfig(connection.publicConfig);
        const clientKey = connection.secrets?.clientKey;
        if (!clientKey) throw new Error("Supabase public client key is unavailable");
        assertSupabasePublicKey(clientKey);
        const identifier = typeof input.identifier === "string" ? input.identifier : "";
        const password = typeof input.password === "string" ? input.password : "";
        if (!identifier || !password || !identifier.includes("@")) throw new Error("邮箱和密码不能为空");
        const response = await axios.post(config.issuer + "/signup", { email: identifier, password }, {
            timeout: 5000, maxRedirects: 0, maxContentLength: 65536, headers: { apikey: clientKey },
        });
        const body = response.data;
        if (typeof body?.access_token !== "string" || !body.user?.id) return { verificationRequired: true, provider: "supabase", message: "请完成邮箱确认后再登录" };
        return this.complete(connection, transaction, input);
    }
}
