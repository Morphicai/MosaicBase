import { Body, Controller, Get, HttpCode, Param, Post, Req } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Request } from "express";
import { AnonymousAuth } from "../../shared/decorators/auth-mode.decorator";
import { ResultData } from "../../shared/utils/result";
import { AdminInvitationService } from "./admin-invitation.service";
import { ActivateAdminInvitationLocalDto, ConfirmAdminInvitationVerifyDto } from "./dto/auth-control.dto";

/**
 * 管理端邀请的受邀人公开入口。所有端点匿名可达,token 即凭据;
 * 失效/不存在/已撤销/已使用一律返回同一 404 文案(防枚举),token 不回显、不进日志。
 */
@ApiTags("管理端邀请")
@Controller("auth/invitations")
export class AdminInvitationController {
    constructor(private readonly invitations: AdminInvitationService) {}

    @Get(":token")
    @AnonymousAuth("external")
    @ApiOperation({ summary: "读取邀请公开形态(邮箱掩码/激活路径/有效期)" })
    async shape(@Param("token") token: string): Promise<ResultData> {
        return ResultData.ok(await this.invitations.getPublicShape(token));
    }

    @Post(":token/begin-verify")
    @AnonymousAuth("external")
    @HttpCode(200)
    @ApiOperation({ summary: "向受邀邮箱发送验证码" })
    async beginVerify(@Param("token") token: string): Promise<ResultData> {
        return ResultData.ok(await this.invitations.beginVerify(token));
    }

    @Post(":token/confirm-verify")
    @AnonymousAuth("external")
    @HttpCode(200)
    @ApiOperation({ summary: "确认受邀邮箱验证码" })
    async confirmVerify(@Param("token") token: string, @Body() dto: ConfirmAdminInvitationVerifyDto): Promise<ResultData> {
        return ResultData.ok(await this.invitations.confirmVerify(token, dto.code));
    }

    @Post(":token/activate-local")
    @AnonymousAuth("external")
    @HttpCode(200)
    @ApiOperation({ summary: "本地密码激活(降级路径)" })
    async activateLocal(@Param("token") token: string, @Body() dto: ActivateAdminInvitationLocalDto, @Req() request: Request): Promise<ResultData> {
        return ResultData.ok(await this.invitations.activateLocal(token, dto.password, request.ip));
    }
}
