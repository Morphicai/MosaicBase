import { Controller, Get, Post, Body, Req } from "@nestjs/common";
import { ApiTags, ApiOperation } from "@nestjs/swagger";
import { PermService } from "./perm.service";
import { ResultData } from "../../shared/utils/result";
import { AllowNoPerm } from "../../shared/decorators/perm.decorator";
import { Perm, PermResource } from "../../shared/decorators/perm.decorator";
import { matches } from "@mosaic-base/permission";

@ApiTags("权限管理")
@PermResource("platform:permission")
@Controller("perm")
export class PermController {
    constructor(private readonly permService: PermService) {}

    /**
     * 获取用户权限编码列表（简化版本）
     */
    @Get("user/codes")
    @AllowNoPerm()
    @ApiOperation({ summary: "获取用户权限编码列表" })
    async getUserPermissionCodes(@Req() req): Promise<ResultData> {
        try {
            const permissionCodes = await this.permService.findUserPermissionCodes(req.user.id, req.user.type);
            return ResultData.ok(permissionCodes);
        } catch (error) {
            return ResultData.fail(500, "获取权限失败", error.message);
        }
    }

    /**
     * 批量验证权限
     */
    @Post("user/verify")
    @AllowNoPerm()
    @ApiOperation({ summary: "批量验证权限" })
    async verifyPermissions(@Req() req, @Body() body: { permissions: string[] }): Promise<ResultData> {
        try {
            const userPermissions = await this.permService.findUserPermissionCodes(req.user.id, req.user.type);

            // 判定走 @mosaic-base/permission,不能用 includes:用户持有的多半是通配码
            // (platform:content:*),字符串相等永远比不中。这个接口是前端问
            // "我能不能干这件事"的依据,比错了会让页面按钮全部消失
            const result = {};
            body.permissions.forEach((permission) => {
                result[permission] = userPermissions.some((held) => matches(held, permission));
            });

            return ResultData.ok(result);
        } catch (error) {
            return ResultData.fail(500, "权限验证失败", error.message);
        }
    }

    /**
     * 检查单个权限
     */
    @Get("user/check/:permission")
    @AllowNoPerm()
    @ApiOperation({ summary: "检查单个权限" })
    async checkPermission(@Req() req): Promise<ResultData> {
        try {
            const permission = req.params.permission;
            const userPermissions = await this.permService.findUserPermissionCodes(req.user.id, req.user.type);

            const hasPermission = userPermissions.some((held) => matches(held, permission));
            return ResultData.ok(hasPermission);
        } catch (error) {
            return ResultData.fail(500, "权限检查失败", error.message);
        }
    }
}
