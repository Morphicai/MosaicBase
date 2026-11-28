import { Body, Controller, Get, Query, Req } from "@nestjs/common";
import { Request } from "express";
import { AllowNoPerm } from "../../shared/decorators/perm.decorator";
import { ResultData } from "../../shared/utils/result";
import { ManagedContentService } from "./managed-content.service";

/**
 * 后台内容管理的工作区级入口(不隶属于某个作用域)。
 *
 * 这里刻意只挂 @AllowNoPerm():同一条路由同时服务站内作用域和应用作用域,而应用作用域
 * 的权限来自内容授权而不是平台权限码,无法写成一句静态的 @Perm。能否进入由
 * ManagedContentService 逐个请求判定:没有可见主体的入口返回 404,与「不存在的入口」
 * 不可区分。菜单可见性不是业务授权——这里的响应只用来决定展示什么,不替代后续
 * 每个请求上的判定。
 */
@Controller("manage/content")
@AllowNoPerm()
export class ManagedContentWorkspaceController {
    constructor(private readonly content: ManagedContentService) {}

    @Get("menus")
    async menus(@Req() request: Request, @Query("locale") locale?: string): Promise<ResultData> {
        return ResultData.ok(await this.content.menus(this.content.principalOf((request as any).user), locale));
    }

    @Get("scopes")
    async scopes(@Req() request: Request): Promise<ResultData> {
        return ResultData.ok(await this.content.scopes(this.content.principalOf((request as any).user)));
    }
}
