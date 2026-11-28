import {
    Body,
    Controller,
    Delete,
    Get,
    HttpCode,
    Param,
    Patch,
    Post,
    Put,
    Query,
    Req,
} from "@nestjs/common";
import { Request } from "express";
import { AllowNoPerm } from "../../shared/decorators/perm.decorator";
import { ResultData } from "../../shared/utils/result";
import { ManagedContentService } from "./managed-content.service";

/**
 * 后台对「应用内容」的管理入口。站内作用域的同名路由在 ManagedContentSiteController，
 * 两份路由表必须保持一致，差别只在权限装饰器和作用域参数。
 *
 * 应用内容的权限来自内容授权，不是平台权限码：作用域键取自路径（已登记的应用），
 * 主体由 ManagedContentService 逐个请求判定——对某个应用没有任何授权的人，这个
 * 作用域下的一切都是 404，与「入口不存在」不可区分。所以这里全部挂 @AllowNoPerm：
 * 一句静态的 @Perm 表达不了「在这个应用里有 define 授权」，而挂一个平台码会让
 * 被委派的应用管理者顺带得到站内内容的管理权。归属只来自路径，请求体里的归属
 * 字段没有入口。
 *
 * 写入统一返回 200：响应体是保存后的最新状态（含修订），不是「创建成功」的空响应；
 * 后台据此刷新表单基线。
 */
@Controller("manage/content/app/:appKey")
@AllowNoPerm()
export class ManagedContentAppController {
    constructor(private readonly content: ManagedContentService) {}

    private async context(request: Request, appKey: string) {
        return { principal: this.content.principalOf((request as any).user), scope: await this.content.managementScope("app", appKey) };
    }

    // ---- 模型：候选、生效与公开范围 ----

    @Get("models")
    async listModels(@Req() request: Request, @Param("appKey") appKey: string): Promise<ResultData> {
        const { principal, scope } = await this.context(request, appKey);
        return ResultData.ok(await this.content.listModels(principal, scope));
    }

    @Post("models")
    @HttpCode(200)
    async createModel(
        @Req() request: Request,
        @Param("appKey") appKey: string,
        @Body() definition: unknown,
    ): Promise<ResultData> {
        const { principal, scope } = await this.context(request, appKey);
        return ResultData.ok(await this.content.createModel(principal, scope, definition));
    }

    @Get("models/:modelKey")
    async getModel(
        @Req() request: Request,
        @Param("appKey") appKey: string,
        @Param("modelKey") modelKey: string,
    ): Promise<ResultData> {
        const { principal, scope } = await this.context(request, appKey);
        return ResultData.ok(await this.content.getModel(principal, scope, modelKey));
    }

    @Put("models/:modelKey/candidate")
    async replaceCandidate(
        @Req() request: Request,
        @Param("appKey") appKey: string,
        @Param("modelKey") modelKey: string,
        @Body() body: unknown,
    ): Promise<ResultData> {
        const { principal, scope } = await this.context(request, appKey);
        return ResultData.ok(await this.content.replaceCandidate(principal, scope, modelKey, body));
    }

    @Post("models/:modelKey/activate")
    @HttpCode(200)
    async activateModel(
        @Req() request: Request,
        @Param("appKey") appKey: string,
        @Param("modelKey") modelKey: string,
        @Body() body: unknown,
    ): Promise<ResultData> {
        const { principal, scope } = await this.context(request, appKey);
        return ResultData.ok(await this.content.activateModel(principal, scope, modelKey, body));
    }

    @Post("models/:modelKey/deactivate")
    @HttpCode(200)
    async deactivateModel(
        @Req() request: Request,
        @Param("appKey") appKey: string,
        @Param("modelKey") modelKey: string,
    ): Promise<ResultData> {
        const { principal, scope } = await this.context(request, appKey);
        return ResultData.ok(await this.content.deactivateModel(principal, scope, modelKey));
    }

    @Put("models/:modelKey/access")
    async setModelAccess(
        @Req() request: Request,
        @Param("appKey") appKey: string,
        @Param("modelKey") modelKey: string,
        @Body() body: unknown,
    ): Promise<ResultData> {
        const { principal, scope } = await this.context(request, appKey);
        return ResultData.ok(await this.content.setModelAccess(principal, scope, modelKey, body));
    }

    // ---- 授权：作用域级（define/manage）或按模型（read/write）----

    @Get("grants")
    async listGrants(
        @Req() request: Request,
        @Param("appKey") appKey: string,
        @Query("modelKey") modelKey?: string,
    ): Promise<ResultData> {
        const { principal, scope } = await this.context(request, appKey);
        return ResultData.ok(await this.content.listGrants(principal, scope, modelKey ?? ""));
    }

    @Put("grants")
    async saveGrant(
        @Req() request: Request,
        @Param("appKey") appKey: string,
        @Body() body: unknown,
    ): Promise<ResultData> {
        const { principal, scope } = await this.context(request, appKey);
        return ResultData.ok(await this.content.saveGrant(principal, scope, body));
    }

    @Delete("grants/:id")
    async removeGrant(
        @Req() request: Request,
        @Param("appKey") appKey: string,
        @Param("id") id: string,
        @Query("modelKey") modelKey?: string,
    ): Promise<ResultData> {
        const { principal, scope } = await this.context(request, appKey);
        return ResultData.ok(await this.content.removeGrant(principal, scope, modelKey ?? "", id));
    }

    // ---- 记录：单条模型用保留键 _singleton，多条模型由服务端生成或调用方显式提供键 ----

    @Get("models/:modelKey/records")
    async listRecords(
        @Req() request: Request,
        @Param("appKey") appKey: string,
        @Param("modelKey") modelKey: string,
        @Query() query: Record<string, unknown>,
    ): Promise<ResultData> {
        const { principal, scope } = await this.context(request, appKey);
        return ResultData.ok(await this.content.listRecords(principal, scope, modelKey, query));
    }

    @Post("models/:modelKey/records")
    @HttpCode(200)
    async createRecord(
        @Req() request: Request,
        @Param("appKey") appKey: string,
        @Param("modelKey") modelKey: string,
        @Body() body: unknown,
    ): Promise<ResultData> {
        const { principal, scope } = await this.context(request, appKey);
        return ResultData.ok(await this.content.saveRecord(principal, scope, modelKey, undefined, body));
    }

    @Get("models/:modelKey/records/:recordKey")
    async getRecord(
        @Req() request: Request,
        @Param("appKey") appKey: string,
        @Param("modelKey") modelKey: string,
        @Param("recordKey") recordKey: string,
        @Query("locale") locale?: string,
    ): Promise<ResultData> {
        const { principal, scope } = await this.context(request, appKey);
        return ResultData.ok(await this.content.getRecord(principal, scope, modelKey, recordKey, locale));
    }

    @Put("models/:modelKey/records/:recordKey")
    async saveRecord(
        @Req() request: Request,
        @Param("appKey") appKey: string,
        @Param("modelKey") modelKey: string,
        @Param("recordKey") recordKey: string,
        @Body() body: unknown,
    ): Promise<ResultData> {
        const { principal, scope } = await this.context(request, appKey);
        return ResultData.ok(await this.content.saveRecord(principal, scope, modelKey, recordKey, body));
    }

    @Patch("models/:modelKey/records/:recordKey/visibility")
    async setRecordVisibility(
        @Req() request: Request,
        @Param("appKey") appKey: string,
        @Param("modelKey") modelKey: string,
        @Param("recordKey") recordKey: string,
        @Body() body: unknown,
    ): Promise<ResultData> {
        const { principal, scope } = await this.context(request, appKey);
        return ResultData.ok(await this.content.setRecordVisibility(principal, scope, modelKey, recordKey, body));
    }

    /** 归档是带修订条件的软删除：首轮没有恢复，也没有物理删除。记录本身保留。 */
    @Delete("models/:modelKey/records/:recordKey")
    async archiveRecord(
        @Req() request: Request,
        @Param("appKey") appKey: string,
        @Param("modelKey") modelKey: string,
        @Param("recordKey") recordKey: string,
        @Body() body: unknown,
    ): Promise<ResultData> {
        const { principal, scope } = await this.context(request, appKey);
        return ResultData.ok(await this.content.archiveRecord(principal, scope, modelKey, recordKey, body));
    }
}
