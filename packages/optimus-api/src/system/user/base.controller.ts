import { Body, Controller, Post, Get, Req, HttpCode } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags, ApiExtraModels } from "@nestjs/swagger";

import { ResultData } from "../../shared/utils/result";
import { AllowAnonymous } from "../../shared/decorators/allow-anonymous.decorator";
import { AllowNoPerm, Perm } from "../../shared/decorators/perm.decorator";
import { ApiResult } from "../../shared/decorators/api-result.decorator";

import { UserEntity } from "./user.entity";
import { UserService } from "./user.service";
import { LoginProtectionService } from "./login-protection.service";

import { LoginUser, LoginChallengeDto } from "./dto/login-user.dto";
import { ChangePasswordDto } from "./dto/change-password.dto";
import { CreateUserDto } from "./dto/create-user.dto";
import { CreateTokenDto } from "./dto/create-token.dto";
import { AdminSessionAccess } from "../../shared/decorators/admin-session.decorator";
import { RecoveryPasswordDto } from "./dto/recovery-password.dto";

@ApiTags("登录注册")
@ApiExtraModels(ResultData, UserEntity, CreateTokenDto)
@Controller()
export class BaseController {
    constructor(private readonly userService: UserService, private readonly protection: LoginProtectionService) {}

    @Post("register")
    @ApiOperation({ summary: "创建运营账号" })
    @ApiResult(UserEntity)
    @Perm("platform:user:write")
    create(@Body() user: CreateUserDto): Promise<ResultData> {
        return this.userService.create(user);
    }

    @Post("login")
    @ApiOperation({ summary: "登录" })
    @ApiResult(CreateTokenDto)
    @AllowAnonymous("external")
    login(@Body() user: LoginUser, @Req() req): Promise<ResultData> {
        return this.userService.login(user, req.socket.remoteAddress || "unknown");
    }

    @Post("login/challenge")
    @ApiOperation({ summary: "获取登录计算挑战" })
    @ApiResult()
    @AllowAnonymous("external")
    createLoginChallenge(@Body() body: LoginChallengeDto, @Req() req): Promise<ResultData> {
        return this.protection.challenge(body.account, req.socket.remoteAddress || "unknown");
    }

    @Post("changePassword")
    @ApiOperation({ summary: "根据旧密码，更改新密码" })
    @HttpCode(200)
    @AllowNoPerm()
    @ApiBearerAuth()
    @ApiResult()
    changePassword(@Body() dto: ChangePasswordDto, @Req() req): Promise<ResultData> {
        return this.userService.changePasswordByOldPassword(req.user.id, dto.password, dto.newPassword);
    }

    @Post("/update/token")
    @ApiOperation({ summary: "刷新token" })
    @ApiResult(CreateTokenDto)
    @AllowNoPerm()
    @ApiBearerAuth()
    updateToken(@Req() req): Promise<ResultData> {
        return this.userService.updateToken(req.adminSession);
    }

    @Get("auth/admin/session")
    @AdminSessionAccess("status")
    status(@Req() req): Promise<ResultData> { return this.userService.sessionStatus(req.adminSession); }

    @Post("auth/admin/logout")
    @HttpCode(200)
    @AdminSessionAccess("logout")
    logout(@Req() req): Promise<ResultData> { return this.userService.logout(req.adminSession); }

    @Post("auth/admin/logout-all")
    @HttpCode(200)
    @AllowNoPerm()
    logoutAll(@Req() req): Promise<ResultData> { return this.userService.logoutAll(req.adminSession); }

    @Post("auth/admin/recovery")
    @HttpCode(200)
    @AdminSessionAccess("recover")
    recover(@Body() dto: RecoveryPasswordDto, @Req() req): Promise<ResultData> {
        return this.userService.completePasswordRecovery(req.adminSession, dto.newPassword);
    }
}
