import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, Req, UseGuards } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Request } from "express";
import { ServiceAuth } from "../../shared/decorators/auth-mode.decorator";
import { RequireGrant } from "../../shared/decorators/require-grant.decorator";
import { ServiceGrantGuard } from "../../shared/guards/service-grant.guard";
import { ResultData } from "../../shared/utils/result";
import { ManagedContentService } from "./managed-content.service";

/**
 * 应用自己管理自己内容的入口(服务身份)。
 *
 * 归属只来自已验证的服务令牌:路径里没有作用域参数,请求体里的归属字段按未知字段
 * 拒绝。应用之间、应用与站内之间的隔离由令牌决定,而不是由某个「只能填自己的」
 * 约定决定。
 *
 * 能力与接口的对应关系刻意保持静态可查,不在处理函数里按 request.service.grants
 * 分支:
 *   content-model:define    提交声明(候选定义),含首次创建
 *   content-record:read     读取记录值
 *   content-record:write    创建与保存记录
 * 写入授权不隐含读取授权:只拿到 write 的应用可以创建记录并凭保存响应里的修订继续
 * 更新自己刚写的内容,但读不到任何记录值;它仍能读取表单结构与修订——不知道当前
 * 生效字段和修订就无法合法写入。
 *
 * 应用身份没有的接口:直接替换候选(应走声明)、启用/停用、公开范围、分配权限、
 * 显隐与归档。这些都是应用管理者或平台管理员在后台完成的动作。
 */
@ApiTags("应用内容管理")
@Controller("manage/content/self")
@UseGuards(ServiceGrantGuard)
export class ManagedContentSelfController {
    constructor(private readonly content: ManagedContentService) {}

    private appKey(request: Request): string {
        return String((request as any).service?.key ?? "");
    }

    @Get("models")
    @ServiceAuth()
    @RequireGrant(["content-model:define", "content-record:read", "content-record:write"])
    @ApiOperation({ summary: "列出本应用的内容模型(生效定义、候选与修订，不含记录值)" })
    async listModels(@Req() request: Request): Promise<ResultData> {
        return ResultData.ok(await this.content.listOwnModels(this.appKey(request)));
    }

    @Get("models/:modelKey")
    @ServiceAuth()
    @RequireGrant(["content-model:define", "content-record:read", "content-record:write"])
    @ApiOperation({ summary: "读取本应用的一个内容模型" })
    async getModel(@Req() request: Request, @Param("modelKey") modelKey: string): Promise<ResultData> {
        return ResultData.ok(await this.content.getOwnModel(this.appKey(request), modelKey));
    }

    @Post("models/:modelKey/declarations")
    @HttpCode(200)
    @ServiceAuth()
    @RequireGrant("content-model:define")
    @ApiOperation({
        summary: "提交带版本号的声明：模型不存在时创建候选，存在时更新候选；不改变生效定义",
    })
    async submitDeclaration(
        @Req() request: Request,
        @Param("modelKey") modelKey: string,
        @Body() body: unknown,
    ): Promise<ResultData> {
        return ResultData.ok(await this.content.submitDeclaration(this.appKey(request), modelKey, body));
    }

    @Get("models/:modelKey/records")
    @ServiceAuth()
    @RequireGrant("content-record:read")
    @ApiOperation({ summary: "按可见状态与允许的筛选条件稳定分页读取记录" })
    async listRecords(
        @Req() request: Request,
        @Param("modelKey") modelKey: string,
        @Query() query: Record<string, unknown>,
    ): Promise<ResultData> {
        return ResultData.ok(await this.content.listOwnRecords(this.appKey(request), modelKey, query));
    }

    @Get("models/:modelKey/records/:recordKey")
    @ServiceAuth()
    @RequireGrant("content-record:read")
    @ApiOperation({ summary: "读取一条记录(单条模型用保留键 _singleton)" })
    async getRecord(
        @Req() request: Request,
        @Param("modelKey") modelKey: string,
        @Param("recordKey") recordKey: string,
    ): Promise<ResultData> {
        return ResultData.ok(await this.content.getOwnRecord(this.appKey(request), modelKey, recordKey));
    }

    @Post("models/:modelKey/records")
    @HttpCode(200)
    @ServiceAuth()
    @RequireGrant("content-record:write")
    @ApiOperation({ summary: "新建一条多条记录(键默认由服务端生成)" })
    async createRecord(
        @Req() request: Request,
        @Param("modelKey") modelKey: string,
        @Body() body: unknown,
    ): Promise<ResultData> {
        return ResultData.ok(await this.content.saveOwnRecord(this.appKey(request), modelKey, undefined, body));
    }

    @Put("models/:modelKey/records/:recordKey")
    @ServiceAuth()
    @RequireGrant("content-record:write")
    @ApiOperation({ summary: "保存一条记录：提交字段补丁与预期修订，不存在且允许时创建" })
    async saveRecord(
        @Req() request: Request,
        @Param("modelKey") modelKey: string,
        @Param("recordKey") recordKey: string,
        @Body() body: unknown,
    ): Promise<ResultData> {
        return ResultData.ok(await this.content.saveOwnRecord(this.appKey(request), modelKey, recordKey, body));
    }
}
