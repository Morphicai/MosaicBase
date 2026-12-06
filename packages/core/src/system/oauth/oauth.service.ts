import { Injectable } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { ConfigService } from "@nestjs/config";
import { randomBytes, createHash } from "node:crypto";
import { OAuthAdapter } from "./oauth.adapter";
import { AuthService } from "../auth/auth.service";

/**
 * OAuth 2.1 Authorization Server 主服务。
 *
 * 编排授权码流程：客户端注册 → 授权（复用管理员登录）→ 授权码 → token 签发。
 * Token 类型隔离（P0-1）：OAuth access_token 用独立 audience + type，
 * 与管理员会话 JWT 三处双向拒收。
 */

/** Token profile 表（P0-1）。 */
export const TOKEN_PROFILES = {
    /** 管理员会话 JWT。 */
    admin: {
        issuer: "cms",
        audience: "admin",
        type: "admin",
        tokenUse: "access",
        entry: "/api/*",
    },
    /** 管理员 embed token。 */
    embed: {
        issuer: "cms",
        audience: (serviceKey: string) => `mosaic-embed:${serviceKey}`,
        type: "admin",
        tokenUse: "access",
        entry: "/api/auth/embed/*",
    },
    /** OAuth access token（MCP）。 */
    oauthAccess: {
        issuer: "cms",
        audience: (resource: string) => resource, // 固定 MCP resource identifier
        type: "oauth_access",
        tokenUse: "access",
        entry: "/mcp",
    },
    /** OAuth refresh token。 */
    oauthRefresh: {
        issuer: "cms",
        audience: "",
        type: "oauth_refresh",
        tokenUse: "refresh",
        entry: "/oauth/token",
    },
    /** OIDC ID token。 */
    idToken: {
        issuer: "cms",
        audience: (clientId: string) => clientId,
        type: "id",
        tokenUse: "id",
        entry: "userinfo",
    },
} as const;

export interface TokenResponse {
    access_token: string;
    token_type: "Bearer";
    expires_in: number;
    refresh_token?: string;
    scope: string;
}

export interface AuthorizationCodeParams {
    clientId: string;
    redirectUri: string;
    userId: string;
    credentialVersion: number;
    scopes: string[];
    codeChallenge: string;
    codeChallengeMethod: "S256";
    grantId: string;
    sourceEpoch?: string;
}

@Injectable()
export class OAuthService {
    constructor(
        private readonly adapter: OAuthAdapter,
        private readonly jwt: JwtService,
        private readonly config: ConfigService,
        private readonly auth: AuthService,
    ) {}

    /** 创建授权码（authorization_code + PKCE）。 */
    async createAuthorizationCode(params: AuthorizationCodeParams): Promise<string> {
        const code = randomBytes(32).toString("base64url");
        await this.adapter.upsert(code, {
            code,
            ...params,
        }, 60); // 60 秒过期
        return code;
    }

    /** 授权码 → token（验证 PKCE + 一次性使用）。 */
    async exchangeCode(params: {
        code: string;
        clientId: string;
        redirectUri: string;
        codeVerifier: string;
    }): Promise<TokenResponse> {
        const { code, clientId, redirectUri, codeVerifier } = params;

        // 查找授权码
        const authCode = await this.adapter.find(code);
        if (!authCode) throw new Error("invalid_grant");

        // 授权码重放撤销整个 grant，避免已签发的 refresh token 继续可用。
        if (authCode.used) {
            if (authCode.grantId) await this.adapter.revokeByGrantId(authCode.grantId as string);
            throw new Error("invalid_grant");
        }
        if (Date.now() > Number(authCode.expiresAt)) throw new Error("invalid_grant");

        // 校验 client_id 和 redirect_uri
        if (authCode.clientId !== clientId) throw new Error("invalid_grant");
        if (authCode.redirectUri !== redirectUri) throw new Error("invalid_grant");

        // 校验 PKCE
        if (!this.verifyPkce(authCode.codeChallenge as string, codeVerifier)) {
            throw new Error("invalid_grant");
        }

        // 原子消费授权码：两个并发交换只能一个成功。
        if (!await this.adapter.consume(code)) throw new Error("invalid_grant");

        // 签发 token 对
        return this.issueTokens({
            clientId,
            userId: authCode.userId as string,
            credentialVersion: authCode.credentialVersion as number,
            scopes: authCode.scopes as string[],
            grantId: authCode.grantId as string,
            sourceEpoch: authCode.sourceEpoch as string | undefined,
        });
    }

    /** 签发 access_token + refresh_token。 */
    async issueTokens(params: {
        clientId: string;
        userId: string;
        credentialVersion: number;
        scopes: string[];
        grantId: string;
        sourceEpoch?: string;
    }): Promise<TokenResponse> {
        const { clientId, userId, credentialVersion, scopes, grantId, sourceEpoch } = params;

        // access_token：JWT，独立 audience + type
        const accessToken = this.jwt.sign(
            {
                id: userId,
                sub: userId,
                grantId,
                credentialVersion,
                purpose: "normal",
                type: TOKEN_PROFILES.oauthAccess.type,
                aud: TOKEN_PROFILES.oauthAccess.audience(this.getMcpResourceUrl()),
                scp: scopes.join(" "),
            },
            { expiresIn: "1h" },
        );

        // refresh_token：随机串，存储到 DB
        const refreshToken = randomBytes(32).toString("base64url");
        await this.adapter.upsert(refreshToken, {
            refreshToken,
            clientId,
            userId,
            credentialVersion,
            scopes,
            grantId,
            sourceEpoch,
        }, 30 * 24 * 60 * 60); // 30 天

        // 保存 grant（含 credentialVersion + 来源纪元快照）
        await this.adapter.upsert(grantId, {
            grantId,
            clientId,
            userId,
            credentialVersion,
            scopes,
            sourceEpoch,
        }, 30 * 24 * 60 * 60);

        return {
            access_token: accessToken,
            token_type: "Bearer",
            expires_in: 3600,
            refresh_token: refreshToken,
            scope: scopes.join(" "),
        };
    }

    /** refresh_token → 新 token（轮换：旧 refresh_token 失效）。 */
    async refreshTokens(refreshToken: string, clientId: string): Promise<TokenResponse> {
        const record = await this.adapter.find(refreshToken);
        if (!record) throw new Error("invalid_grant");
        if (record.revoked) {
            // refresh token 重放：撤销整个 grant（含后续 access token）。
            await this.adapter.revokeByGrantId(record.grantId as string);
            throw new Error("invalid_grant");
        }
        if (Date.now() > (record.expiresAt as number)) throw new Error("invalid_grant");
        if (record.clientId !== clientId) throw new Error("invalid_grant");

        // 校验 credentialVersion（改密码后失效）
        const currentUser = await this.getCurrentUser(record.userId as string);
        if (!currentUser || currentUser.credentialVersion !== record.credentialVersion) {
            await this.adapter.revokeByGrantId(record.grantId as string);
            throw new Error("invalid_grant");
        }

        // 正常轮换只作废旧 refresh token，不撤销 grant；重放由上方分支撤销整个 grant。
        if (!await this.adapter.consumeRefreshToken(refreshToken)) {
            await this.adapter.revokeByGrantId(record.grantId as string);
            throw new Error("invalid_grant");
        }

        // 签发新 token 对
        return this.issueTokens({
            clientId,
            userId: record.userId as string,
            credentialVersion: record.credentialVersion as number,
            scopes: record.scopes as string[],
            grantId: record.grantId as string,
            sourceEpoch: record.sourceEpoch as string | undefined,
        });
    }

    /** 撤销 token。 */
    async revokeToken(token: string): Promise<void> {
        const record = await this.adapter.find(token);
        if (record) {
            await this.adapter.revokeByGrantId(record.grantId as string);
        }
    }

    /** 校验 access_token（MCP Resource Server 调用）。 */
    async verifyAccessToken(token: string): Promise<{ userId: string; credentialVersion: number; scopes: string[]; grantId: string } | null> {
        try {
            const payload = this.jwt.verify(token);

            // Token 类型隔离：只接受 oauth_access 类型
            if (payload.type !== TOKEN_PROFILES.oauthAccess.type) return null;

            // 校验 audience（MCP resource identifier）
            if (payload.aud !== this.getMcpResourceUrl()) return null;

            // 校验 grant 状态（未撤销）
            const grant = await this.adapter.find(payload.grantId);
            if (!grant || grant.revoked || (grant.expiresAt && Date.now() > Number(grant.expiresAt))) return null;

            // 校验 credentialVersion（改密码后失效）
            const currentUser = await this.getCurrentUser(payload.id);
            if (!currentUser || currentUser.credentialVersion !== payload.credentialVersion) return null;

            return {
                userId: payload.id,
                credentialVersion: payload.credentialVersion,
                scopes: (payload.scp || "").split(/\s+/).filter(Boolean),
                grantId: payload.grantId,
            };
        } catch {
            return null;
        }
    }

    /** 校验 PKCE code_verifier（S256）。 */
    private verifyPkce(codeChallenge: string, codeVerifier: string): boolean {
        const computed = createHash("sha256").update(codeVerifier).digest("base64url");
        return computed === codeChallenge;
    }

    /** 获取 MCP resource URL（固定 resource identifier，必须与公开入口一致）。 */
    getMcpResourceUrl(): string {
        const configured = this.config.get<string>("MOSAIC_MCP_RESOURCE_URL");
        if (configured) return configured.replace(/\/$/, "");
        const origin = this.config.get<string>("MOSAIC_PORTAL_PUBLIC_URL") || this.config.get<string>("SITE_PUBLIC_URL") || "http://localhost:8084";
        return `${origin.replace(/\/$/, "")}/mcp`;
    }

    /** 获取当前用户（校验 credentialVersion、账号状态和密码变更状态）。 */
    private async getCurrentUser(userId: string): Promise<{ credentialVersion: number } | null> {
        const user = await this.auth.validateUser({ id: userId });
        if (!user || user.mustChangePassword) return null;
        return { credentialVersion: user.credentialVersion };
    }
}
