import { Controller, Get, Req } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Request } from "express";
import { AllowNoPerm } from "../../shared/decorators/perm.decorator";
import { ResultData } from "../../shared/utils/result";
import { WorkbenchService } from "./workbench.service";

/**
 * 工作台聚合。门是"登录的管理端用户"(@AllowNoPerm)——真正的分权在
 * 服务内部逐来源执行:没有某来源读权限,响应里就不出现该来源,
 * 不能用 summary 探测到自己无权模块的存在或数量。
 */
@ApiTags("工作台")
@Controller("system/workbench")
export class WorkbenchController {
    constructor(private readonly workbench: WorkbenchService) {}

    @Get("summary")
    @AllowNoPerm()
    @ApiOperation({ summary: "真实待办聚合:按当前用户逐来源鉴权后汇总草稿/缺译文/存储待处理/异常服务" })
    async summary(@Req() req: Request): Promise<ResultData> {
        const perms: string[] = Array.isArray((req as any).user?.perms) ? (req as any).user.perms : [];
        return ResultData.ok(await this.workbench.summary(perms));
    }
}
