import { Controller, Post, Get, Req, Res, HttpCode } from "@nestjs/common";
import { ApiTags, ApiOperation } from "@nestjs/swagger";
import { Request, Response } from "express";
import { ConfigService } from "@nestjs/config";
import { ClientUserService } from "./client-user.service";
import { ClientUserAuth } from "../../shared/decorators/auth-mode.decorator";
import { ResultData } from "../../shared/utils/result";
import { ApiResult } from "../../shared/decorators/api-result.decorator";

@ApiTags("客户端用户")
@Controller("client-user")
export class ClientUserController {
    constructor(
        private readonly clientUserService: ClientUserService,
        private readonly configService: ConfigService,
    ) {}

    @Post("logout")
    @ClientUserAuth()
    @HttpCode(200)
    @ApiOperation({ summary: "用户退出登录" })
    @ApiResult()
    async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<ResultData> {
        const sessionId = (req as any).clientUser?.sessionId;
        if (sessionId) {
            await this.clientUserService.revokeSession(sessionId);
        }
        // 清除 Cookie
        const cookieOptions = {
            httpOnly: true,
            secure: this.configService.get('NODE_ENV') === 'production',
            sameSite: 'lax' as const,
            domain: this.configService.get('COOKIE_DOMAIN'),
        };

        res.clearCookie('clientAccessToken', cookieOptions);
        res.clearCookie('clientRefreshToken', cookieOptions);

        return ResultData.ok(null, "退出成功");
    }

    @Get("profile")
    @ClientUserAuth()
    @ApiOperation({ summary: "获取当前用户信息" })
    @ApiResult()
    async getProfile(@Req() req: Request): Promise<ResultData> {
        const { userId } = (req as any).clientUser;
        const user = await this.clientUserService.findProfileViewById(userId);

        if (!user) {
            return ResultData.fail(404, "用户不存在");
        }

        return ResultData.ok(user);
    }

    @Get("me")
    @ClientUserAuth()
    @ApiOperation({ summary: "获取当前登录用户基本信息（从JWT解析）" })
    @ApiResult()
    async getCurrentUser(@Req() req: Request): Promise<ResultData> {
        // 直接从JWT解析的用户信息中获取
        const clientUser = (req as any).clientUser;
        
        // 返回JWT中解析的基本信息
        const userInfo = {
            userId: clientUser.userId,
            username: clientUser.username,
            userSource: clientUser.userSource,
        };

        // 如果需要完整信息，可以从数据库获取
        const profile = await this.clientUserService.findProfileViewById(clientUser.userId);
        return ResultData.ok(profile || userInfo, profile ? "获取用户信息成功" : "获取用户基本信息成功");
    }

}
