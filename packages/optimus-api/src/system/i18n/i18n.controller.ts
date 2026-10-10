import { Body, Controller, Delete, Get, Param, Post, Put, Query } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Perm, PermResource } from "../../shared/decorators/perm.decorator";
import { ResultData } from "../../shared/utils/result";
import { I18nService } from "./i18n.service";

/** 多语言键值管理。权限码 I18nManagement,与菜单同源 */
@ApiTags("多语言管理")
@PermResource("platform:i18n")
@Controller("system/i18n")
export class I18nController {
    constructor(private readonly i18nService: I18nService) {}

    @Get("namespaces")
    @ApiOperation({ summary: "namespace 列表(含键数)" })
    async namespaces(): Promise<ResultData> {
        return ResultData.ok(await this.i18nService.listNamespaces());
    }

    @Get("entries")
    @ApiOperation({ summary: "键值分页" })
    async entries(
        @Query("namespace") namespace: string,
        @Query("page") page = "1",
        @Query("pageSize") pageSize = "50",
        @Query("keyword") keyword?: string,
    ): Promise<ResultData> {
        return ResultData.ok(
            await this.i18nService.listEntries(namespace, Number(page), Number(pageSize), keyword),
        );
    }

    @Post("entries")
    @ApiOperation({ summary: "创建键" })
    async create(
        @Body() dto: { namespace: string; key: string; translations: Record<string, string>; remark?: string },
    ): Promise<ResultData> {
        return ResultData.ok(await this.i18nService.create(dto));
    }

    @Put("entries/:id")
    @ApiOperation({ summary: "更新键(译文/备注)" })
    async update(
        @Param("id") id: string,
        @Body() dto: { translations?: Record<string, string>; remark?: string },
    ): Promise<ResultData> {
        return ResultData.ok(await this.i18nService.update(id, dto));
    }

    @Delete("entries/:id")
    @ApiOperation({ summary: "删除键" })
    async remove(@Param("id") id: string): Promise<ResultData> {
        await this.i18nService.remove(id);
        return ResultData.ok(null);
    }

    @Get("missing")
    @ApiOperation({ summary: "列出某 locale 缺译文的键(agent 工具端点)" })
    async missing(
        @Query("namespace") namespace: string,
        @Query("locale") locale: string,
    ): Promise<ResultData> {
        return ResultData.ok(await this.i18nService.listMissing(namespace, locale));
    }

    @Put("translation")
    @ApiOperation({ summary: "按 namespace+key 写单条译文,只补缺失(agent 工具端点)" })
    async writeTranslation(
        @Body() dto: { namespace: string; key: string; locale: string; text: string },
    ): Promise<ResultData> {
        return ResultData.ok(await this.i18nService.writeTranslation(dto.namespace, dto.key, dto.locale, dto.text));
    }

    @Get("export")
    @ApiOperation({ summary: "按 namespace 导出 JSON(管理后台 import 辅助 + 手动备份) " })
    async exportNamespace(@Query("namespace") namespace: string): Promise<ResultData> {
        return ResultData.ok(await this.i18nService.exportNamespace(namespace));
    }

    @Post("import")
    @ApiOperation({ summary: "批量写入 namespace 词条 (merge=只补缺 / replace=整备覆盖) " })
    async importNamespace(@Body() dto: { namespace: string; entries: Record<string, { translations: Record<string, string>; remark?: string }>; mode: "merge" | "replace" }): Promise<ResultData> {
        return ResultData.ok(await this.i18nService.importNamespace(dto.namespace, dto.entries, dto.mode ?? "merge"));
    }

}
