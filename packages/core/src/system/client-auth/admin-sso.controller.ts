import { Body, Controller, Get, HttpCode, Post, Query, Req, Res } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Response } from "express";
import { AnonymousAuth } from "../../shared/decorators/auth-mode.decorator";
import { AdminSessionAccess } from "../../shared/decorators/admin-session.decorator";
import { ResultData } from "../../shared/utils/result";
import { AuthProviderRuntimeService } from "./providers/auth-provider-runtime.service";
import { AdminSsoCompletionService } from "./admin-sso-completion.service";
import { AdminSessionService } from "../user/admin-session.service";
import { AdminSsoExchangeDto, AdminSsoLinkDto } from "./dto/auth-provider.dto";

/**
 * 管理端 SSO 公开入口(P2/统一链):begin 已收敛进统一链 `POST /auth/realms/:realmKey/begin`
 * (applicationKey=admin-app,旧平行端点零兼容删除、不留别名);exchange 保留为 BFF 部署边界,
 * 只认一次性 60 秒票据;真正的管理会话由管理端 BFF 写入自己的 Cookie。
 */
@ApiTags("管理端SSO")
@Controller("auth/admin")
export class AdminSsoController {
    constructor(
        private readonly runtime: AuthProviderRuntimeService,
        private readonly adminCompletion: AdminSsoCompletionService,
        private readonly adminSessions: AdminSessionService,
    ) {}

    @Get("public-config")
    @AnonymousAuth("external")
    @ApiOperation({ summary: "管理域 SSO 登录方式(只含展示名与跳转入口,无任何配置细节)" })
    async publicConfig(@Query("applicationKey") applicationKey?: string, @Query("locale") locale?: string): Promise<ResultData> {
        // applicationKey 缺省 admin-app;第三应用(admin-prebind 泳道)传自己的 key 列自己的方式(D11)。
        return ResultData.ok(await this.runtime.adminPublicConfig(applicationKey?.trim() || undefined, locale));
    }

    @Post("sso/exchange")
    @AnonymousAuth("external")
    @HttpCode(200)
    @ApiOperation({ summary: "一次性票据换管理会话令牌(管理端 BFF 服务端调用)" })
    async exchange(@Body() dto: AdminSsoExchangeDto, @Res({ passthrough: true }) response: Response): Promise<ResultData> {
        noStore(response);
        return ResultData.ok(await this.adminCompletion.exchangeTicket(dto.ticket));
    }

    @Post("sso/link/complete")
    @AdminSessionAccess("link")
    @HttpCode(200)
    @ApiOperation({ summary: "首次登录绑定:当前管理会话(密码再认证)完成外部身份绑定" })
    async completeLink(@Body() dto: AdminSsoLinkDto, @Req() request: any, @Res({ passthrough: true }) response: Response): Promise<ResultData> {
        noStore(response);
        // 会话来源从服务端会话册读出(守卫已验签的 payload),不由请求声明;
        // completeLink 侧 fail-closed 要求密码来源会话。
        const record = await this.adminSessions.read(request.adminSession);
        return ResultData.ok(await this.adminCompletion.completeLink(dto.link, String(request.user?.id ?? ""), request.ip, record));
    }
}

function noStore(response: Response): void {
    response.setHeader("Cache-Control", "private, no-store, max-age=0");
    response.setHeader("Pragma", "no-cache");
}
