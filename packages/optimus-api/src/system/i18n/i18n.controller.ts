import { Body, Controller, Delete, Get, Param, Post, Put, Query, Req } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Perm, PermResource } from "../../shared/decorators/perm.decorator";
import { ResultData } from "../../shared/utils/result";
import { I18nService } from "./i18n.service";
import { ConfirmI18nImportDto, CreateI18nEntryDto, I18nRevisionDto, PreviewI18nImportDto, UpdateI18nEntryDto, WriteI18nTranslationDto } from "./i18n.dto";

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
        @Body() dto: CreateI18nEntryDto,
    ): Promise<ResultData> {
        return ResultData.ok(await this.i18nService.create(dto));
    }

    @Put("entries/:id")
    @ApiOperation({ summary: "更新键(译文/备注)" })
    async update(
        @Param("id") id: string,
        @Body() dto: UpdateI18nEntryDto,
    ): Promise<ResultData> {
        return ResultData.ok(await this.i18nService.update(id, dto));
    }

    @Get("entries/:id")
    @ApiOperation({ summary: "读取用于编辑/冲突比较的当前词条" })
    async entry(@Param("id") id: string): Promise<ResultData> {
        return ResultData.ok(await this.i18nService.findEntry(id));
    }

    @Delete("entries/:id")
    @ApiOperation({ summary: "删除键" })
    async remove(@Param("id") id: string, @Body() dto: I18nRevisionDto): Promise<ResultData> {
        await this.i18nService.remove(id, dto);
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
        @Body() dto: WriteI18nTranslationDto,
    ): Promise<ResultData> {
        return ResultData.ok(await this.i18nService.writeTranslation(dto));
    }

    @Get("export")
    @ApiOperation({ summary: "按 namespace 导出 JSON(管理后台 import 辅助 + 手动备份) " })
    async exportNamespace(@Query("namespace") namespace: string): Promise<ResultData> {
        return ResultData.ok(await this.i18nService.exportNamespace(namespace));
    }

    @Post("import/preview")
    @ApiOperation({ summary: "预览同一命名空间的逐键逐语言导入差异" })
    async previewImport(@Body() dto: PreviewI18nImportDto, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.i18nService.previewImport(dto, String(req.user.id)));
    }

    @Post("import")
    @ApiOperation({ summary: "批量写入 namespace 词条 (merge=只补缺 / replace=整备覆盖) " })
    async importNamespace(@Body() dto: ConfirmI18nImportDto, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.i18nService.importNamespace(dto, String(req.user.id)));
    }

}
