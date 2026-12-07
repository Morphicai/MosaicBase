import { Body, Controller, Get, HttpCode, Post, Req, Res, UnauthorizedException } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { AnonymousAuth } from "../../shared/decorators/auth-mode.decorator";
import { UserService } from "../user/user.service";
import { AdminSessionService } from "../user/admin-session.service";
import { CONTENT_SCOPES, OAuthService } from "./oauth.service";

/** Browser interaction UI. Admin authentication stays in the existing Admin password/SSO boundary. */
@ApiTags("OAuth interactions")
@Controller("oauth/interaction")
export class OAuthLoginController {
    constructor(
        private readonly oauth: OAuthService,
        private readonly users: UserService,
        private readonly sessions: AdminSessionService,
    ) {}

    @Get(":uid")
    @AnonymousAuth("external")
    async page(@Req() req: Request, @Res() res: Response) {
        const details = await this.oauth.provider.interactionDetails(req, res);
        if (details.prompt.name === "login") {
            res.redirect(303, this.oauth.getAdminInteractionUrl(details.uid));
            return;
        }
        const clientId = String(details.params.client_id || "");
        const client = await this.oauth.provider.Client.find(clientId);
        const clientName = String((client as any)?.clientName || clientId);
        const redirectUri = String(details.params.redirect_uri || (client as any)?.redirectUris?.[0] || "");
        const scope = String(details.params.scope || CONTENT_SCOPES[0]);
        res.type("html").send(page("Mosaic Base 授权", `<h1>确认 MCP 授权</h1><p>客户端：<strong>${escapeHtml(clientName)}</strong></p>
<p>Client ID：<code>${escapeHtml(clientId)}</code></p><p>回调地址：<code>${escapeHtml(redirectUri)}</code></p><p>请求权限：</p><p><strong>${escapeHtml(scope)}</strong></p>
<form method="post" action="/oauth/interaction/${escapeHtml(details.uid)}/consent"><button type="submit" name="decision" value="accept">接受授权</button>
<button type="submit" name="decision" value="reject">拒绝</button></form>`));
    }

    /** Admin BFF calls this internally with the browser's existing Admin session. */
    @Post(":uid/session")
    @HttpCode(200)
    @AnonymousAuth("external")
    async session(@Req() req: Request, @Res() res: Response) {
        const details = await this.oauth.provider.interactionDetails(req, res);
        if (details.prompt.name !== "login") throw new UnauthorizedException("invalid_interaction");
        const payload = await this.users.verifyToken(String(req.headers.authorization || ""));
        if (!payload || payload.mosaicEmbed || payload.purpose !== "normal") throw new UnauthorizedException("invalid_admin_session");
        const record = await this.sessions.read(payload);
        if (!record) throw new UnauthorizedException("invalid_admin_session");
        const source = this.oauth.captureSource(record);
        await this.oauth.provider.interactionFinished(req, res, {
            login: { accountId: String(payload.id), amr: [source ? "sso" : "pwd"], mosaicSource: source },
        } as any, { mergeWithLastSubmission: true });
    }

    @Post(":uid/consent")
    @HttpCode(200)
    @AnonymousAuth("external")
    @ApiOperation({ summary: "接受或拒绝 OAuth consent" })
    async consent(@Req() req: Request, @Res() res: Response, @Body() body: { decision?: string }) {
        const details = await this.oauth.provider.interactionDetails(req, res);
        if (details.prompt.name !== "consent") throw new UnauthorizedException("invalid_interaction");
        if (body.decision !== "accept") {
            await this.oauth.provider.interactionFinished(req, res, { error: "access_denied", error_description: "User denied access" });
            return;
        }
        const login = (details.lastSubmission as any)?.login;
        const userId = details.session?.accountId || login?.accountId;
        if (!userId) throw new UnauthorizedException("invalid_interaction");
        const amr = details.session?.amr || login?.amr || [];
        let source = login?.mosaicSource;
        if (amr.includes("sso") && !source) source = await this.oauth.latestSource(String(userId));
        if (amr.includes("sso") && !source) throw new UnauthorizedException("invalid_admin_session_source");
        const scopes = String(details.params.scope || "").split(/\s+/).filter(Boolean);
        const grantId = await this.oauth.createConsentGrant({
            clientId: String(details.params.client_id),
            userId: String(userId),
            scopes,
            source,
        });
        await this.oauth.provider.interactionFinished(req, res, { consent: { grantId } }, { mergeWithLastSubmission: true });
    }
}

function page(title: string, body: string): string {
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>
<style>body{font:16px system-ui;max-width:520px;margin:64px auto;padding:0 20px}code{overflow-wrap:anywhere}button{margin:20px 8px 0 0;padding:10px 18px}</style></head><body>${body}</body></html>`;
}

function escapeHtml(value: string): string {
    return value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[character]!);
}
