import { Controller, Get, Query, Param, Put, Body, Req } from "@nestjs/common";
import { ApiTags, ApiOperation } from "@nestjs/swagger";
import { Request } from "express";
import { ClientUserService } from "./client-user.service";
import { ClientUserAuth } from "../../shared/decorators/auth-mode.decorator";
import { RequireClientResource } from "../../shared/decorators/client-resource-policy.decorator";
import { Perm, PermResource } from "../../shared/decorators/perm.decorator";
import { DEFAULT_CLIENT_AUTH_REALM_KEY, DEFAULT_CLIENT_IDENTITY_DOMAIN_KEY } from "../../shared/database/auth-bootstrap-definition";
import { ResultData } from "../../shared/utils/result";
import { ApiResult } from "../../shared/decorators/api-result.decorator";
import { UserStatus } from "./enums/user-status.enum";

@ApiTags("客户端用户")
@PermResource("platform:client-user")
@Controller("client-user")
export class ClientUserController {
    constructor(private readonly clientUserService: ClientUserService) {}

    // ── 管理面（T08）。管理路由必须声明在 profile/me 之前，避免被通配吞掉 ──

    @Get("admin/list")
    @ApiOperation({ summary: "C 端用户分页列表（管理）" })
    @ApiResult()
    async adminList(
        @Query("page") page?: string,
        @Query("size") size?: string,
        @Query("keyword") keyword?: string,
        @Query("status") status?: string,
    ): Promise<ResultData> {
        return ResultData.ok(await this.clientUserService.findList({ page: Number(page), size: Number(size), keyword, status }));
    }

    @Get("admin/:id")
    @ApiOperation({ summary: "C 端用户详情与外部身份绑定（管理）" })
    @ApiResult()
    async adminDetail(@Param("id") id: string): Promise<ResultData> {
        const detail = await this.clientUserService.findAdminDetail(id);
        if (!detail) return ResultData.fail(404, "用户不存在");
        return ResultData.ok(detail);
    }

    @Put("admin/:id/status")
    @ApiOperation({ summary: "启用/停用 C 端用户（停用后其受保护访问失效）" })
    @ApiResult()
    async adminUpdateStatus(@Param("id") id: string, @Body() body: { status?: string }): Promise<ResultData> {
        const status = body?.status;
        if (status !== UserStatus.ACTIVE && status !== UserStatus.BANNED) {
            return ResultData.fail(400, "status 仅支持 active / banned");
        }
        const result = await this.clientUserService.updateStatus(id, status);
        if (!result) return ResultData.fail(404, "用户不存在");
        return ResultData.ok(result, status === "active" ? "已启用" : "已停用");
    }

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
