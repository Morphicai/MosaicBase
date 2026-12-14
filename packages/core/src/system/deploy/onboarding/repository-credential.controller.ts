import { Body, Controller, Get, Param, Post, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { Perm } from "../../../shared/decorators/perm.decorator";
import { RequireSuperAdmin } from "../../../shared/decorators/super-admin.decorator";
import { onboardingRequest } from "./onboarding-audit";
import { callbackResponse } from "./onboarding-callback.service";
import { enrollmentFormCsp, renderSecretEnrollmentForm } from "./secret-enrollment-form";
import { RepositoryCredentialService } from "../repositories/repository-credential.service";

@Controller("system/deploy/repository-credentials")
export class RepositoryCredentialController {
    constructor(private readonly credentials: RepositoryCredentialService) {}

    @Get(":ticket")
    @Perm("platform:deploy:bootstrap")
    @RequireSuperAdmin()
    async form(@Param("ticket") ticket: string, @Req() request: Request, @Res() response: Response): Promise<void> {
        protect(response);
        const form = await callbackResponse(response, this.credentials.form(String((request as any).user.id), ticket)) as { expired: boolean; csrfToken?: string };
        response.setHeader("Referrer-Policy", form.expired ? "no-referrer" : "strict-origin");
        response.setHeader("Content-Security-Policy", enrollmentFormCsp);
        const language = request.headers["accept-language"];
        const theme = request.headers["x-mosaic-admin-theme"];
        if (form.expired) {
            const chinese = typeof language === "string" && language.toLowerCase().startsWith("zh");
            response.status(410).type("html").send(expiredPage(chinese));
            return;
        }
        response.type("html").send(renderSecretEnrollmentForm(String(form.csrfToken), null, language, typeof theme === "string" ? theme : undefined));
    }

    @Post(":ticket")
    @Perm("platform:deploy:bootstrap")
    @RequireSuperAdmin()
    async submit(@Param("ticket") ticket: string, @Req() request: Request, @Body() body: Record<string, unknown>, @Res() response: Response): Promise<void> {
        protect(response);
        const result = await callbackResponse(response, this.credentials.submit((request as any).user, ticket, {
            csrfToken: body?.csrfToken, credential: body?.credential, origin: request.headers.origin,
        }));
        response.redirect(303, result.redirectUrl);
    }
}

function protect(response: Response): void {
    response.setHeader("Cache-Control", "no-store, max-age=0");
    response.setHeader("Pragma", "no-cache");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("X-Content-Type-Options", "nosniff");
}

// 链接是一次性票据。过期或已用时只说明下一步,不提供重试。
function expiredPage(chinese: boolean): string {
    const title = chinese ? "链接已失效" : "Link no longer valid";
    const body = chinese
        ? "这个凭据登记链接已使用或已过期。请检查连接状态；如需重新登记，请让 Agent 使用新的命令获取链接。"
        : "This credential enrollment link was used or has expired. Check the connection status; to enroll again, ask the Agent for a link using a new command.";
    const back = chinese ? "返回仓库页" : "Back to repositories";
    return '<!doctype html><html lang="' + (chinese ? "zh-CN" : "en") + '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
        + "<title>" + title + "</title></head><body><main><h1>" + title + "</h1><p>" + body + "</p>"
        + '<p><a href="/repositories">' + back + "</a></p></main></body></html>";
}
