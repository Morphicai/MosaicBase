import { Controller, Get, Req } from "@nestjs/common";
import { ApiTags, ApiOperation } from "@nestjs/swagger";
import { Request } from "express";
import { ClientUserService } from "./client-user.service";
import { ClientUserAuth } from "../../shared/decorators/auth-mode.decorator";
import { RequireClientResource } from "../../shared/decorators/client-resource-policy.decorator";
import { DEFAULT_CLIENT_AUTH_REALM_KEY, DEFAULT_CLIENT_IDENTITY_DOMAIN_KEY } from "../../shared/database/auth-bootstrap-definition";
import { ResultData } from "../../shared/utils/result";
import { ApiResult } from "../../shared/decorators/api-result.decorator";

@ApiTags("客户端用户")
@Controller("client-user")
export class ClientUserController {
    constructor(private readonly clientUserService: ClientUserService) {}

    @Get("profile")
    @ClientUserAuth()
    @RequireClientResource({ realmKeys: [DEFAULT_CLIENT_AUTH_REALM_KEY], identityDomainKeys: [DEFAULT_CLIENT_IDENTITY_DOMAIN_KEY], minimumStrength: 1 })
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
    @RequireClientResource({ realmKeys: [DEFAULT_CLIENT_AUTH_REALM_KEY], identityDomainKeys: [DEFAULT_CLIENT_IDENTITY_DOMAIN_KEY], minimumStrength: 1 })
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
