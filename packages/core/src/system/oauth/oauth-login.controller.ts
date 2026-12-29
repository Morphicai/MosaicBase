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
        const scopes = String(details.params.scope || CONTENT_SCOPES[0]).split(/\s+/).filter(Boolean);
        res.type("html").send(consentPage({ uid: details.uid, clientName, clientId, redirectUri, scopes }));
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

interface ConsentPageInput {
    uid: string;
    clientName: string;
    clientId: string;
    redirectUri: string;
    scopes: string[];
}

const SCOPE_COPY: Record<string, { title: string; description: string }> = {
    openid: { title: "确认你的身份", description: "读取你的 Mosaic Base 账户标识和基本资料" },
    "platform:content:read": { title: "读取内容", description: "查看内容模型、内容记录和发布状态" },
    "platform:content:write": { title: "管理内容", description: "创建、修改和归档你获准访问的内容记录" },
    "platform:content-model:define": { title: "定义内容模型", description: "创建内容模型，或修改模型的字段与展示配置" },
    "platform:content-model:activate": { title: "更改模型状态", description: "启用或停用已有内容模型" },
    "platform:auth:read": { title: "读取 C 端登录配置", description: "查看认证来源、上次检查结果、登录域和已发布方式" },
    "platform:auth:write": { title: "管理 C 端登录配置", description: "登记与检查来源、创建登录域、发布或停用登录方式，以及撤销该绑定的会话" },
    "platform:service:read": { title: "读取服务与域名配置", description: "查看已登记服务、应用声明候选、域名映射配置与发布历史" },
    "platform:service:write": { title: "管理服务与域名映射", description: "登记与审批应用声明、维护手动服务条目，以及预览、发布、审批、停用或回滚域名映射" },
    "platform:service:admin": { title: "管理域名站点身份与同源管理应用（高风险）", description: "仅限超级管理员：登记或撤回映射域的站点身份（Site Login），以及批准或撤回第一方应用的同源 Admin ESMApp 执行权限" },
    "platform:site:read": { title: "读取站点配置", description: "查看站点名称、首页文案、SEO 和语言策略" },
    "platform:site:write": { title: "修改站点配置", description: "修改站点名称、首页文案、SEO 和导航菜单，并在确认后调整语言策略" },
    "platform:deploy:read": { title: "读取部署资源", description: "查看已授权仓库、部署目标、应用和部署运行状态及环境非秘密配置" },
    "platform:deploy:write": { title: "管理应用部署", description: "注册和同步应用声明，配置环境非秘密值，发起应用密钥登记，授权应用来源，触发部署并启动、停止或重启已有应用实例；仅可按独立 bind 例外绑定已授权仓库" },
    "platform:deploy:approve": { title: "批准应用交付", description: "在当前权限允许时显式批准部署集成和 Portal 应用声明候选，包括明确选择的服务授权" },
    "platform:deploy:bootstrap": { title: "初始化仓库连接和部署目标（高风险）", description: "登记基础设施凭据、配置仓库连接，以及创建、探测和启用部署目标；不包含部署读取或应用部署写权限" },
};

function consentPage(input: ConsentPageInput): string {
    const scopes = input.scopes.map(scope => {
        const copy = SCOPE_COPY[scope] || { title: scope, description: "客户端请求的自定义权限" };
        return `<li class="scope-item"><span class="scope-check" aria-hidden="true">✓</span><div><strong>${escapeHtml(copy.title)}</strong><p>${escapeHtml(copy.description)}</p><code>${escapeHtml(scope)}</code></div></li>`;
    }).join("");
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>授权 ${escapeHtml(input.clientName)} · Mosaic Base</title><style>${CONSENT_STYLES}</style></head>
<body><main class="shell"><div class="brand"><span class="brand-mark" aria-hidden="true">M</span><span>Mosaic Base</span></div><section class="card" aria-labelledby="consent-title">
<header class="card-header"><div class="eyebrow"><span class="lock" aria-hidden="true">◆</span> 安全授权</div><h1 id="consent-title">授权 ${escapeHtml(input.clientName)} 访问</h1><p class="intro">此应用请求代表你使用 Mosaic Base。请核对应用身份和以下权限，仅在你信任它时继续。</p></header>
<div class="client-section"><div class="client-avatar" aria-hidden="true">${escapeHtml(input.clientName.trim().charAt(0).toUpperCase() || "A")}</div><div class="client-copy"><span class="label">请求访问的应用</span><strong>${escapeHtml(input.clientName)}</strong><details><summary>查看 Client ID</summary><code>${escapeHtml(input.clientId)}</code></details></div></div>
<div class="redirect-section"><span class="label">授权完成后返回</span><div class="redirect-value"><span class="status-dot" aria-hidden="true"></span><code>${escapeHtml(input.redirectUri)}</code></div></div>
<div class="permission-section"><div class="permission-heading"><h2>申请以下权限</h2><span>${input.scopes.length} 项</span></div><ul class="scope-list">${scopes}</ul></div>
<form class="actions" method="post" action="/oauth/interaction/${escapeHtml(input.uid)}/consent"><button class="primary" type="submit" name="decision" value="accept">接受授权</button><button class="secondary" type="submit" name="decision" value="reject">拒绝</button></form>
</section><p class="footer"><span aria-hidden="true">◆</span> 授权仅对上方列出的客户端和权限生效</p></main></body></html>`;
}

const CONSENT_STYLES = `
:root{font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;color:#182230;background:#f5f7fb;font-synthesis:none}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:40px 20px;background:radial-gradient(circle at 12% 0%,#e9edff 0,transparent 34%),radial-gradient(circle at 95% 90%,#e8f7f2 0,transparent 30%),#f6f8fc}
.shell{width:min(100%,620px)}.brand{display:flex;align-items:center;justify-content:center;gap:10px;margin:0 0 20px;font-size:15px;font-weight:700;letter-spacing:-.01em;color:#344054}
.brand-mark{width:34px;height:34px;display:grid;place-items:center;border-radius:11px;color:#fff;background:linear-gradient(145deg,#6366f1,#4338ca);box-shadow:0 6px 16px #4338ca30;font-size:17px}
.card{overflow:hidden;background:#ffffffed;border:1px solid #e4e7ec;border-radius:24px;box-shadow:0 24px 70px #26345d14,0 3px 12px #26345d08;backdrop-filter:blur(12px)}
.card-header{padding:34px 36px 28px;border-bottom:1px solid #eef0f4}.eyebrow{display:flex;align-items:center;gap:7px;margin-bottom:14px;color:#4f46e5;font-size:12px;font-weight:700;letter-spacing:.08em}.lock{font-size:10px}
h1{margin:0;color:#101828;font-size:30px;line-height:1.25;letter-spacing:-.035em}.intro{margin:13px 0 0;color:#667085;font-size:14px;line-height:1.75}
.client-section{display:flex;gap:15px;align-items:flex-start;padding:25px 36px;border-bottom:1px solid #eef0f4}.client-avatar{flex:0 0 auto;width:44px;height:44px;display:grid;place-items:center;border:1px solid #e0e7ff;border-radius:13px;background:#eef2ff;color:#4f46e5;font-size:19px;font-weight:750}
.client-copy{min-width:0;display:grid;gap:5px}.label{color:#667085;font-size:12px;line-height:1.5}.client-copy>strong{font-size:16px;color:#1d2939}details{margin-top:2px}summary{width:max-content;cursor:pointer;color:#667085;font-size:12px;outline-offset:4px}details code{display:block;margin-top:9px;overflow-wrap:anywhere;color:#475467;font-size:11px;line-height:1.6}
.redirect-section{padding:20px 36px;border-bottom:1px solid #eef0f4}.redirect-value{display:flex;align-items:flex-start;gap:9px;margin-top:8px;padding:11px 13px;border:1px solid #e4e7ec;border-radius:10px;background:#f9fafb}.redirect-value code{overflow-wrap:anywhere;color:#344054;font-size:12px;line-height:1.55}.status-dot{flex:0 0 auto;width:7px;height:7px;margin-top:5px;border-radius:50%;background:#12b76a;box-shadow:0 0 0 3px #12b76a16}
.permission-section{padding:25px 36px 10px}.permission-heading{display:flex;align-items:center;justify-content:space-between;margin-bottom:15px}.permission-heading h2{margin:0;font-size:14px;color:#344054}.permission-heading>span{padding:3px 8px;border-radius:999px;background:#f2f4f7;color:#667085;font-size:11px}
.scope-list{list-style:none;display:grid;gap:19px;margin:0;padding:0}.scope-item{display:grid;grid-template-columns:25px minmax(0,1fr);gap:11px}.scope-check{width:23px;height:23px;display:grid;place-items:center;margin-top:1px;border-radius:50%;background:#ecfdf3;color:#039855;font-size:12px;font-weight:800}.scope-item strong{display:block;color:#344054;font-size:14px}.scope-item p{margin:4px 0 6px;color:#667085;font-size:12px;line-height:1.55}.scope-item code{color:#98a2b3;font-size:10px;overflow-wrap:anywhere}
.actions{display:flex;gap:12px;padding:25px 36px 32px}button{min-height:46px;padding:0 22px;border-radius:11px;font:inherit;font-size:14px;font-weight:650;cursor:pointer;transition:background .15s,border-color .15s,box-shadow .15s,transform .15s}button:focus-visible{outline:3px solid #6366f140;outline-offset:3px}button:active{transform:translateY(1px)}.primary{flex:1;border:1px solid #4f46e5;background:#4f46e5;color:#fff;box-shadow:0 4px 10px #4f46e526}.primary:hover{background:#4338ca;border-color:#4338ca}.secondary{border:1px solid #d0d5dd;background:#fff;color:#344054}.secondary:hover{background:#f9fafb;border-color:#98a2b3}
.footer{display:flex;justify-content:center;align-items:center;gap:7px;margin:18px 0 0;color:#98a2b3;font-size:11px}.footer span{font-size:8px}
@media(max-width:560px){body{padding:22px 12px}.card{border-radius:19px}.card-header{padding:27px 23px 23px}h1{font-size:25px}.client-section,.redirect-section{padding-left:23px;padding-right:23px}.permission-section{padding:22px 23px 8px}.actions{padding:23px}.actions button{padding:0 16px}.brand{margin-bottom:15px}}
@media(prefers-reduced-motion:reduce){button{transition:none}}
`;

function escapeHtml(value: string): string {
    return value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[character]!);
}
