import { Body, Controller, Get, HttpCode, Post, Query, Res } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Response } from "express";
import { AnonymousAuth } from "../../shared/decorators/auth-mode.decorator";
import { AdminSessionService } from "../user/admin-session.service";
import { UserService } from "../user/user.service";
import { OAuthService } from "./oauth.service";

/**
 * OAuth 授权码流程的登录桥接。
 *
 * 复用现有管理员登录（用户名密码 → 管理员会话），登录成功后
 * 签发 OAuth 授权码，重定向回 client 的 redirect_uri。
 *
 * 流程：
 *   1. agent → GET /oauth/authorize → 重定向到 /oauth/login?client_id=...
 *   2. 用户在浏览器提交用户名密码 → POST /oauth/login/authorize
 *   3. 登录成功 → 签发授权码 → 重定向 redirect_uri?code=...&state=...
 *   4. agent → POST /oauth/token（code + code_verifier）→ access_token
 */
@ApiTags("OAuth 登录桥接")
@Controller("oauth/login")
export class OAuthLoginController {
    constructor(
        private readonly oauth: OAuthService,
        private readonly adminSessions: AdminSessionService,
        private readonly users: UserService,
    ) {}

    /** 浏览器登录与授权确认页；密码只提交到本站 OAuth 端点。 */
    @Get()
    @AnonymousAuth("external")
    loginPage(@Query() query: Record<string, string>, @Res() res: Response) {
        const hidden = ["client_id", "redirect_uri", "scope", "state", "code_challenge", "code_challenge_method"]
            .filter(key => query[key] !== undefined)
            .map(key => `<input type="hidden" name="${key}" value="${escapeHtml(query[key])}">`)
            .join("");
        res.type("html").send(`<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Mosaic Base 授权</title><style>body{font:16px system-ui;max-width:420px;margin:64px auto;padding:0 20px}label{display:block;margin:16px 0 6px}input{width:100%;padding:10px;box-sizing:border-box}button{margin-top:20px;padding:10px 18px}small{color:#666}</style></head>
<body><h1>授权 MCP 访问</h1><p>使用 Mosaic Base 管理员账号登录。授权范围：</p><p><strong>${escapeHtml(query.scope || "platform:content:read")}</strong></p>
<form method="post" action="/oauth/login/authorize">${hidden}<label>账号</label><input name="account" autocomplete="username" required>
<label>密码</label><input name="password" type="password" autocomplete="current-password" required>
<button type="submit">登录并授权</button></form><small>授权将在浏览器中完成；Agent 不会收到管理员密码。</small></body></html>`);
    }

    /** 登录并授权（POST，浏览器表单提交）。 */
    @Post("authorize")
    @HttpCode(200)
    @AnonymousAuth("external")
    @ApiOperation({ summary: "OAuth 登录并授权（签发授权码）" })
    async loginAndAuthorize(
        @Body() body: { account: string; password: string; client_id: string; redirect_uri: string; scope?: string; state?: string; code_challenge: string; code_challenge_method: string },
        @Res() res: Response,
    ) {
        const { account, password, client_id, redirect_uri, scope, state, code_challenge, code_challenge_method } = body;

        // 校验授权请求
        if (!client_id || !redirect_uri || !code_challenge || code_challenge_method !== "S256") {
            res.status(400).json({ error: "invalid_request" });
            return;
        }

        // 复用管理员登录（验证用户名密码）
        const loginResult = await this.users.login({ account, password } as any);
        const user = (loginResult as any)?.data?.user;
        if (!user) {
            res.status(401).json({ error: "invalid_credentials" });
            return;
        }

        // 签发授权码
        const code = await this.oauth.createAuthorizationCode({
            clientId: client_id,
            redirectUri: redirect_uri,
            userId: user.id,
            credentialVersion: (user as any).credentialVersion || 0,
            scopes: (scope || "platform:content:read").split(/\s+/),
            codeChallenge: code_challenge,
            codeChallengeMethod: "S256",
            grantId: `grant_${randomUUID()}`,
        });

        // 重定向回 client 的 redirect_uri（含授权码 + state）
        const params = new URLSearchParams({ code });
        if (state) params.set("state", state);
        res.redirect(`${redirect_uri}?${params.toString()}`);
    }
}

function randomUUID(): string {
    return require("node:crypto").randomUUID();
}

function escapeHtml(value: string): string {
    return value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[character]!);
}
