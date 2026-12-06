import { Body, Controller, Get, HttpCode, Post, Query, Redirect, Req, Res, Headers } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Request, Response } from "express";
import { AnonymousAuth } from "../../shared/decorators/auth-mode.decorator";
import { ResultData } from "../../shared/utils/result";
import { OAuthService, TOKEN_PROFILES } from "./oauth.service";

/**
 * OAuth 2.1 Authorization Server 端点（node-oidc-provider 集成）。
 *
 * 端点：
 *   GET  /.well-known/oauth-authorization-server   AS Metadata（RFC 8414）
 *   GET  /.well-known/oauth-protected-resource     Protected Resource Metadata（RFC 9728）
 *   GET  /oauth/authorize                          授权码 + PKCE（复用管理员登录页）
 *   POST /oauth/token                              authorization_code / refresh_token
 *   POST /oauth/register                           Dynamic Client Registration（RFC 7591）
 *   POST /oauth/revoke                             token 撤销
 */
@ApiTags("OAuth")
@Controller()
export class OAuthController {
    constructor(private readonly oauth: OAuthService) {}

    /** AS Metadata（RFC 8414）。 */
    @Get(".well-known/oauth-authorization-server")
    @AnonymousAuth("external")
    @ApiOperation({ summary: "OAuth Authorization Server Metadata（RFC 8414）" })
    async asMetadata(@Req() req: Request): Promise<any> {
        const base = this.baseUrl(req);
        return {
            issuer: base,
            authorization_endpoint: `${base}/oauth/authorize`,
            token_endpoint: `${base}/oauth/token`,
            registration_endpoint: `${base}/oauth/register`,
            revocation_endpoint: `${base}/oauth/revoke`,
            response_types_supported: ["code"],
            grant_types_supported: ["authorization_code", "refresh_token"],
            code_challenge_methods_supported: ["S256"],
            scopes_supported: ["openid", "platform:content:read", "platform:content:write", "platform:content-model:define", "platform:content-model:activate"],
            token_endpoint_auth_methods_supported: ["none", "client_secret_basic", "client_secret_post"],
            subject_types_supported: ["public"],
            claims_supported: ["sub", "iss", "aud", "exp", "iat", "scp"],
        };
    }

    /** Protected Resource Metadata（RFC 9728）。 */
    @Get(".well-known/oauth-protected-resource")
    @AnonymousAuth("external")
    @ApiOperation({ summary: "OAuth Protected Resource Metadata（RFC 9728）" })
    async resourceMetadata(@Req() req: Request): Promise<any> {
        const base = this.baseUrl(req);
        return {
            resource: this.oauth.getMcpResourceUrl(),
            authorization_servers: [base],
            scopes_supported: ["platform:content:read", "platform:content:write", "platform:content-model:define", "platform:content-model:activate"],
        };
    }

    /** 授权端点（授权码 + PKCE）。重定向到管理员登录页，登录后授权。 */
    @Get("oauth/authorize")
    @AnonymousAuth("external")
    @ApiOperation({ summary: "OAuth 授权（授权码 + PKCE S256）" })
    async authorize(
        @Query("client_id") clientId: string,
        @Query("redirect_uri") redirectUri: string,
        @Query("response_type") responseType: string,
        @Query("scope") scope: string | undefined,
        @Query("state") state: string | undefined,
        @Query("code_challenge") codeChallenge: string,
        @Query("code_challenge_method") codeChallengeMethod: string,
        @Req() req: Request,
        @Res() res: Response,
    ) {
        // 校验授权请求
        if (!clientId || !redirectUri || responseType !== "code" || !codeChallenge || codeChallengeMethod !== "S256") {
            res.status(400).json({ error: "invalid_request" });
            return;
        }

        // 重定向到管理员登录页（带授权参数，登录后回调完成授权）
        const authorizeParams = new URLSearchParams({
            client_id: clientId,
            redirect_uri: redirectUri,
            scope: scope || "platform:content:read",
            ...(state && { state }),
            code_challenge: codeChallenge,
            code_challenge_method: "S256",
        });

        // 登录后由 /oauth/login/authorize 完成授权码签发
        res.redirect(`/oauth/login?${authorizeParams.toString()}`);
    }

    /** Token 端点（authorization_code / refresh_token）。 */
    @Post("oauth/token")
    @HttpCode(200)
    @AnonymousAuth("external")
    @ApiOperation({ summary: "OAuth token 签发（authorization_code / refresh_token）" })
    async token(
        @Body() body: {
            grant_type: string;
            code?: string;
            redirect_uri?: string;
            code_verifier?: string;
            refresh_token?: string;
            client_id: string;
        },
        @Res() res: Response,
    ): Promise<void> {
        const { grant_type, client_id } = body;
        try {
            if (grant_type === "authorization_code") {
                const tokens = await this.oauth.exchangeCode({
                    code: body.code!,
                    clientId: client_id,
                    redirectUri: body.redirect_uri!,
                    codeVerifier: body.code_verifier!,
                });
                res.status(200).json(tokens);
                return;
            }

            if (grant_type === "refresh_token") {
                const tokens = await this.oauth.refreshTokens(body.refresh_token!, client_id);
                res.status(200).json(tokens);
                return;
            }

            res.status(400).json({ error: "unsupported_grant_type" });
        } catch (error) {
            const code = (error as Error).message;
            const known = ["invalid_grant", "invalid_request", "invalid_client"].includes(code) ? code : "server_error";
            res.status(known === "server_error" ? 500 : 400).json({ error: known });
        }
    }

    /** 动态客户端注册（RFC 7591）。 */
    @Post("oauth/register")
    @HttpCode(201)
    @AnonymousAuth("external")
    @ApiOperation({ summary: "OAuth 动态客户端注册（RFC 7591）" })
    async register(@Body() body: {
        client_name?: string;
        redirect_uris?: string[];
        grant_types?: string[];
        response_types?: string[];
        scope?: string;
        token_endpoint_auth_method?: string;
        application_type?: string;
    }): Promise<any> {
        // DCR 安全策略：public client + PKCE S256 + 受控 redirect URI
        const redirectUris = body.redirect_uris || [];
        if (!redirectUris.every(uri => uri.startsWith("http://127.0.0.1:") || uri.startsWith("https://"))) {
            throw new Error("invalid_redirect_uri");
        }

        return {
            client_id: `client_${randomBytes(16).toString("base64url")}`,
            client_name: body.client_name || "Unnamed Client",
            redirect_uris: redirectUris,
            grant_types: body.grant_types || ["authorization_code", "refresh_token"],
            response_types: body.response_types || ["code"],
            scope: body.scope || "platform:content:read",
            token_endpoint_auth_method: body.token_endpoint_auth_method || "none",
            application_type: body.application_type || "native",
        };
    }

    /** Token 撤销。 */
    @Post("oauth/revoke")
    @HttpCode(200)
    @AnonymousAuth("external")
    @ApiOperation({ summary: "OAuth token 撤销" })
    async revoke(@Body() body: { token: string }): Promise<any> {
        await this.oauth.revokeToken(body.token);
        return { revoked: true };
    }

    private baseUrl(req: Request): string {
        const proto = (req.headers["x-forwarded-proto"] as string) || req.protocol;
        const host = req.headers["x-forwarded-host"] || req.headers.host;
        return `${proto}://${host}`;
    }
}

function randomBytes(length: number): Buffer {
    return require("node:crypto").randomBytes(length);
}
