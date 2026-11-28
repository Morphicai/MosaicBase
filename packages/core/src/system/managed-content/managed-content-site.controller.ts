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
import { AllowNoPerm, Perm } from "../../shared/decorators/perm.decorator";
import { ResultData } from "../../shared/utils/result";
import { ManagedContentService } from "./managed-content.service";

/**
 * 后台对「站内内容」的管理入口。应用作用域的同名路由在 ManagedContentAppController，
 * 两份路由表必须保持一致，差别只在权限装饰器和作用域参数。
 *
 * 站内内容的模型管理权限就是平台权限码，所以这三类动作挂在守卫上静态可查:
 *   platform:content-model:define    新建模型、修改候选定义
 *   platform:content-model:activate 启用、停用、公开范围
 *   platform:content-model:grant    按模型分配记录权限
 * 「启用授权」不等于「分配权限」是两个码——能把模型开放给一批人，不等于能决定是哪些人。
 *
 * 读取结构、读写记录不挂静态码:同一族路由要同时服务两种授权方式——继承模式的
 * 站内模型看既有的 platform:content:read|write，显式模式的站内模型只看该模型的
 * 授权。一句 @Perm 表达不了「或」，所以挂 @AllowNoPerm 并由
 * ManagedContentService 对每个请求独立判定。这不是放行:判定只是换了位置，
 * 没有任何一条路由在判定之前读取内容。
 */
@Controller("manage/content/site")
export class ManagedContentSiteController {
    constructor(private readonly content: ManagedContentService) {}

    private async context(request: Request) {
        return { principal: this.content.principalOf((request as any).user), scope: await this.content.managementScope("site") };
    }

    // ---- 模型：候选、生效与公开范围 ----

    @Get("models")
    @AllowNoPerm()
    async listModels(@Req() request: Request): Promise<ResultData> {
        const { principal, scope } = await this.context(request);
        return ResultData.ok(await this.content.listModels(principal, scope));
    }

    @Post("models")
    @HttpCode(200)
    @Perm("platform:content-model:define")
    async createModel(@Req() request: Request, @Body() definition: unknown): Promise<ResultData> {
        const { principal, scope } = await this.context(request);
        return ResultData.ok(await this.content.createModel(principal, scope, definition));
    }

    @Get("models/:modelKey")
    @AllowNoPerm()
    async getModel(@Req() request: Request, @Param("modelKey") modelKey: string): Promise<ResultData> {
        const { principal, scope } = await this.context(request);
        return ResultData.ok(await this.content.getModel(principal, scope, modelKey));
    }

    @Put("models/:modelKey/candidate")
    @Perm("platform:content-model:define")
    async replaceCandidate(
        @Req() request: Request,
        @Param("modelKey") modelKey: string,
        @Body() body: unknown,
    ): Promise<ResultData> {
        const { principal, scope } = await this.context(request);
        return ResultData.ok(await this.content.replaceCandidate(principal, scope, modelKey, body));
    }

    @Post("models/:modelKey/activate")
    @HttpCode(200)
    @Perm("platform:content-model:activate")
    async activateModel(
        @Req() request: Request,
        @Param("modelKey") modelKey: string,
        @Body() body: unknown,
    ): Promise<ResultData> {
        const { principal, scope } = await this.context(request);
        return ResultData.ok(await this.content.activateModel(principal, scope, modelKey, body));
    }

    @Post("models/:modelKey/deactivate")
    @HttpCode(200)
    @Perm("platform:content-model:activate")
    async deactivateModel(@Req() request: Request, @Param("modelKey") modelKey: string): Promise<ResultData> {
        const { principal, scope } = await this.context(request);
        return ResultData.ok(await this.content.deactivateModel(principal, scope, modelKey));
    }

    @Put("models/:modelKey/access")
    @Perm("platform:content-model:activate")
    async setModelAccess(
        @Req() request: Request,
        @Param("modelKey") modelKey: string,
        @Body() body: unknown,
    ): Promise<ResultData> {
        const { principal, scope } = await this.context(request);
        return ResultData.ok(await this.content.setModelAccess(principal, scope, modelKey, body));
    }

    // ---- 授权：按模型分配记录权限 ----

    @Get("grants")
    @Perm("platform:content-model:grant")
    async listGrants(@Req() request: Request, @Query("modelKey") modelKey?: string): Promise<ResultData> {
        const { principal, scope } = await this.context(request);
        return ResultData.ok(await this.content.listGrants(principal, scope, modelKey ?? ""));
    }

    @Put("grants")
    @Perm("platform:content-model:grant")
    async saveGrant(@Req() request: Request, @Body() body: unknown): Promise<ResultData> {
        const { principal, scope } = await this.context(request);
        return ResultData.ok(await this.content.saveGrant(principal, scope, body));
    }

    @Delete("grants/:id")
    @Perm("platform:content-model:grant")
    async removeGrant(
        @Req() request: Request,
        @Param("id") id: string,
        @Query("modelKey") modelKey?: string,
    ): Promise<ResultData> {
        const { principal, scope } = await this.context(request);
        return ResultData.ok(await this.content.removeGrant(principal, scope, modelKey ?? "", id));
    }

    // ---- 记录：单条模型用保留键 _singleton，多条模型由服务端生成或调用方显式提供键 ----

    @Get("models/:modelKey/records")
    @AllowNoPerm()
    async listRecords(
        @Req() request: Request,
        @Param("modelKey") modelKey: string,
        @Query() query: Record<string, unknown>,
    ): Promise<ResultData> {
        const { principal, scope } = await this.context(request);
        return ResultData.ok(await this.content.listRecords(principal, scope, modelKey, query));
    }

    @Post("models/:modelKey/records")
    @HttpCode(200)
    @AllowNoPerm()
    async createRecord(
        @Req() request: Request,
        @Param("modelKey") modelKey: string,
        @Body() body: unknown,
    ): Promise<ResultData> {
        const { principal, scope } = await this.context(request);
        return ResultData.ok(await this.content.saveRecord(principal, scope, modelKey, undefined, body));
    }

    @Get("models/:modelKey/records/:recordKey")
    @AllowNoPerm()
    async getRecord(
        @Req() request: Request,
        @Param("modelKey") modelKey: string,
        @Param("recordKey") recordKey: string,
        @Query("locale") locale?: string,
    ): Promise<ResultData> {
        const { principal, scope } = await this.context(request);
        return ResultData.ok(await this.content.getRecord(principal, scope, modelKey, recordKey, locale));
    }

    @Put("models/:modelKey/records/:recordKey")
    @AllowNoPerm()
    async saveRecord(
        @Req() request: Request,
        @Param("modelKey") modelKey: string,
        @Param("recordKey") recordKey: string,
        @Body() body: unknown,
    ): Promise<ResultData> {
        const { principal, scope } = await this.context(request);
        return ResultData.ok(await this.content.saveRecord(principal, scope, modelKey, recordKey, body));
    }

    @Patch("models/:modelKey/records/:recordKey/visibility")
    @AllowNoPerm()
    async setRecordVisibility(
        @Req() request: Request,
        @Param("modelKey") modelKey: string,
        @Param("recordKey") recordKey: string,
        @Body() body: unknown,
    ): Promise<ResultData> {
        const { principal, scope } = await this.context(request);
        return ResultData.ok(await this.content.setRecordVisibility(principal, scope, modelKey, recordKey, body));
    }

    /** 归档是带修订条件的软删除：首轮没有恢复，也没有物理删除。记录本身保留。 */
    @Delete("models/:modelKey/records/:recordKey")
    @AllowNoPerm()
    async archiveRecord(
        @Req() request: Request,
        @Param("modelKey") modelKey: string,
        @Param("recordKey") recordKey: string,
        @Body() body: unknown,
    ): Promise<ResultData> {
        const { principal, scope } = await this.context(request);
        return ResultData.ok(await this.content.archiveRecord(principal, scope, modelKey, recordKey, body));
    }
}
