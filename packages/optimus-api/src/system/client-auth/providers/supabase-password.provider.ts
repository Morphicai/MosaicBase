import axios from "axios";
import { BadRequestException, ServiceUnavailableException, HttpException } from "@nestjs/common";
import { AuthProviderBeginResult, AuthProviderConnection, AuthProviderDriver, AuthProviderInput, AuthProviderTransaction, ProviderVerificationRequired, VerifiedExternalIdentity, AuthFormSchema } from "@optimus/auth-provider-contract";
import { assertSupabasePublicKey } from "./supabase-public-key";
import { supabaseGoogleConfig } from "./supabase-google.provider";
import { JwksResolver } from "./jwt-verifier";
import { verifySupabaseAccessToken } from "./supabase-social.provider";

/** The adapter owns field semantics; unknown supplier password rules are not invented. */
export function supabasePasswordForm(operations: AuthFormSchema["operations"] = ["signIn"]): AuthFormSchema {
    return {
        version: 1,
        fields: [
            { id: "identifier", type: "text", label: "邮箱", semantic: "identifier", inputMode: "email", required: true, validation: { format: "email", maxLength: 320 } },
            { id: "password", type: "password", label: "密码", semantic: "password", secret: true, required: true },
        ],
        operations,
        submitLabel: "登录",
    };
}

/** Server-only proof. Passwords and Supabase tokens never leave this driver. */
export class SupabasePasswordProvider implements AuthProviderDriver {
    readonly driverKey = "supabase-password";
    constructor(private readonly jwks: JwksResolver = new JwksResolver()) {}

    async begin(_connection: AuthProviderConnection, transaction: AuthProviderTransaction): Promise<AuthProviderBeginResult> {
        const operations = Array.isArray(transaction.context?.allowedOperations) && transaction.context.allowedOperations.includes("signUp")
            ? ["signIn", "signUp"] as const : ["signIn"] as const;
        return { kind: "credential-request", form: supabasePasswordForm([...operations]) };
    }

    async complete(connection: AuthProviderConnection, transaction: AuthProviderTransaction, input: AuthProviderInput): Promise<VerifiedExternalIdentity> {
        const body = await this.authenticate(connection, transaction, input, false);
        return this.identity(connection, body);
    }

    async register(connection: AuthProviderConnection, transaction: AuthProviderTransaction, input: AuthProviderInput): Promise<VerifiedExternalIdentity | ProviderVerificationRequired> {
        const body = await this.authenticate(connection, transaction, input, true);
        if (typeof body?.access_token !== "string") {
            // GoTrue returns a direct User when email confirmation is enabled.
            const user = body?.user || body;
            if (typeof user?.id !== "string" || !user.id) throw new ServiceUnavailableException("供应商未返回有效注册结果");
            return { verificationRequired: true, provider: "supabase", message: "请完成邮箱确认后再登录" };
        }
        // Verify the registration token itself; do not perform a second password login.
        return this.identity(connection, body);
    }

    private async authenticate(connection: AuthProviderConnection, transaction: AuthProviderTransaction, input: AuthProviderInput, registering: boolean): Promise<any> {
        if (transaction.expiresAt.getTime() <= Date.now()) throw new BadRequestException("Auth transaction is expired");
        const config = supabaseGoogleConfig(connection.publicConfig);
        const clientKey = connection.secrets?.clientKey;
        if (!clientKey) throw new ServiceUnavailableException("Supabase public client key is unavailable");
        assertSupabasePublicKey(clientKey);
        const identifier = typeof input.identifier === "string" ? input.identifier : "";
        const password = typeof input.password === "string" ? input.password : "";
        if (!identifier || identifier.length > 320 || !identifier.includes("@") || !password || password.length > 8192) throw new BadRequestException("邮箱或密码输入无效");
        try {
            const response = await axios.post(config.issuer + (registering ? "/signup" : "/token?grant_type=password"), { email: identifier, password }, {
                timeout: 5000, maxRedirects: 0, maxContentLength: 65536, headers: { apikey: clientKey },
            });
            return response.data;
        } catch (error) {
            // Never forward Axios errors: config and response may contain credentials.
            const status = axios.isAxiosError(error) ? error.response?.status : undefined;
            if (status === 429) throw new HttpException({ code: "rate_limited", message: "认证请求过于频繁，请稍后重试" }, 429);
            if (status && status >= 400 && status < 500) throw new BadRequestException({
                code: registering ? "registration_rejected" : "invalid_credentials",
                message: registering ? "无法完成注册，请检查输入或稍后重试" : "邮箱或密码无效",
            });
            throw new ServiceUnavailableException("供应商认证暂时不可用，请稍后重试");
        }
    }

    private async identity(connection: AuthProviderConnection, body: any): Promise<VerifiedExternalIdentity> {
        if (typeof body?.access_token !== "string" || typeof body?.user?.id !== "string") throw new ServiceUnavailableException("供应商未返回有效认证结果");
        const config = supabaseGoogleConfig(connection.publicConfig);
        const clientKey = connection.secrets!.clientKey;
        let verified: Awaited<ReturnType<typeof verifySupabaseAccessToken>>;
        try {
            verified = await verifySupabaseAccessToken(config, clientKey, body.access_token, body.user, this.jwks);
        } catch {
            throw new BadRequestException("供应商身份证明无效");
        }
        if (String(verified.jwt.claims.sub) !== String(verified.user.id)) throw new BadRequestException("供应商身份证明不匹配");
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
}
