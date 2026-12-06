import { Body, Controller, Get, HttpCode, Post, Req, Res } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { AnonymousAuth } from "../../shared/decorators/auth-mode.decorator";
import { UserService } from "../user/user.service";
import { CONTENT_SCOPES, OAuthService } from "./oauth.service";

/** Browser interaction UI. Passwords stay in the browser-to-Core authentication boundary. */
@ApiTags("OAuth interactions")
@Controller("oauth/interaction")
export class OAuthLoginController {
    constructor(private readonly oauth: OAuthService, private readonly users: UserService) {}

    @Get(":uid")
    @AnonymousAuth("external")
    async page(@Req() req: Request, @Res() res: Response) {
        const details = await this.oauth.provider.interactionDetails(req, res);
        const clientId = String(details.params.client_id || "");
        const scope = String(details.params.scope || CONTENT_SCOPES[0]);
        if (details.prompt.name === "login") {
            res.type("html").send(page("Mosaic Base 登录", `<h1>登录以继续授权</h1><p>客户端：<strong>${escapeHtml(clientId)}</strong></p>
<form method="post" action="/oauth/interaction/${escapeHtml(details.uid)}/login"><label>账号</label><input name="account" autocomplete="username" required>
<label>密码</label><input name="password" type="password" autocomplete="current-password" required><button type="submit">登录</button></form>
<p><small>密码只提交给 Mosaic Base，不会提供给 Agent。</small></p>`));
            return;
        }
        res.type("html").send(page("Mosaic Base 授权", `<h1>确认 MCP 授权</h1><p>客户端：<strong>${escapeHtml(clientId)}</strong></p><p>请求权限：</p><p><strong>${escapeHtml(scope)}</strong></p>
<form method="post" action="/oauth/interaction/${escapeHtml(details.uid)}/consent"><button type="submit" name="decision" value="accept">接受授权</button>
<button type="submit" name="decision" value="reject">拒绝</button></form>`));
    }

    @Post(":uid/login")
    @HttpCode(200)
    @AnonymousAuth("external")
    async login(@Req() req: Request, @Res() res: Response, @Body() body: { account: string; password: string }) {
        const details = await this.oauth.provider.interactionDetails(req, res);
        if (details.prompt.name !== "login") throw new Error("invalid_interaction");
        const loginResult = await this.users.login({ account: body.account, password: body.password } as any);
        const user = (loginResult as any)?.data?.user;
        if (!user) throw new Error("invalid_credentials");
        await this.oauth.provider.interactionFinished(req, res, { login: { accountId: String(user.id) } }, { mergeWithLastSubmission: true });
    }

    @Post(":uid/consent")
    @HttpCode(200)
    @AnonymousAuth("external")
    @ApiOperation({ summary: "接受或拒绝 OAuth consent" })
    async consent(@Req() req: Request, @Res() res: Response, @Body() body: { decision?: string }) {
        const details = await this.oauth.provider.interactionDetails(req, res);
        if (details.prompt.name !== "consent") throw new Error("invalid_interaction");
        if (body.decision !== "accept") {
            await this.oauth.provider.interactionFinished(req, res, { error: "access_denied", error_description: "User denied access" });
            return;
        }
        const login = (details.lastSubmission as any)?.login;
        const userId = details.session?.accountId || login?.accountId;
        if (!userId) throw new Error("invalid_interaction");
        const scopes = String(details.params.scope || "").split(/\s+/).filter(Boolean);
        const grantId = await this.oauth.createConsentGrant({
            clientId: String(details.params.client_id),
            userId: String(userId),
            scopes,
        });
        await this.oauth.provider.interactionFinished(req, res, { consent: { grantId } }, { mergeWithLastSubmission: true });
    }
}

function page(title: string, body: string): string {
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>
<style>body{font:16px system-ui;max-width:460px;margin:64px auto;padding:0 20px}label{display:block;margin:16px 0 6px}input{width:100%;padding:10px;box-sizing:border-box}button{margin:20px 8px 0 0;padding:10px 18px}small{color:#666}</style></head><body>${body}</body></html>`;
}

function escapeHtml(value: string): string {
    return value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[character]!);
}
