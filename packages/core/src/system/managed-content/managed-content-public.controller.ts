import { Controller, Get, Header, Param, Query } from "@nestjs/common";
import { AnonymousAuth } from "../../shared/decorators/auth-mode.decorator";
import { ResultData } from "../../shared/utils/result";
import { ManagedContentService } from "./managed-content.service";

/**
 * 匿名只读入口:只返回已启用、公开且可见的生效值。
 *
 * 按语言取值与回退由服务处理:缺少译文时回退到站点默认语言,并在 fieldLocales 里
 * 报告每个字段实际取值的语言。未启用、不公开、不可见、不存在与语言不适用对匿名
 * 调用方是同一个结果({ status: "missing" })——不暴露任何东西的存在性。
 *
 * 匿名放行是刻意的:这个入口不读取也不写入用户数据,只输出站点运营明确设为公开
 * 的内容。参数无效(未启用的语言、不允许的筛选字段、被篡改的游标)返回 400,不带
 * 内部原因。
 */
@AnonymousAuth("external")
@Controller(["public/content/site", "public/content/app/:appKey"])
export class PublicContentController {
    constructor(private readonly content: ManagedContentService) {}

    @Get(":modelKey")
    @Header("Cache-Control", "no-store")
    async read(
        @Param("appKey") appKey?: string,
        @Param("modelKey") modelKey?: string,
        @Query() query?: Record<string, unknown>,
    ): Promise<ResultData> {
        return ResultData.ok(
            await this.content.readPublic(appKey === undefined ? "site" : "app", appKey, modelKey ?? "", query ?? {}),
        );
    }

    @Get(":modelKey/records")
    @Header("Cache-Control", "no-store")
    async list(
        @Param("appKey") appKey?: string,
        @Param("modelKey") modelKey?: string,
        @Query() query?: Record<string, unknown>,
    ): Promise<ResultData> {
        return ResultData.ok(
            await this.content.listPublic(appKey === undefined ? "site" : "app", appKey, modelKey ?? "", query ?? {}),
        );
    }

    @Get(":modelKey/records/:recordKey")
    @Header("Cache-Control", "no-store")
    async readRecord(
        @Param("recordKey") recordKey: string,
        @Param("appKey") appKey?: string,
        @Param("modelKey") modelKey?: string,
        @Query() query?: Record<string, unknown>,
    ): Promise<ResultData> {
        return ResultData.ok(
            await this.content.readPublic(
                appKey === undefined ? "site" : "app",
                appKey,
                modelKey ?? "",
                query ?? {},
                recordKey,
            ),
        );
    }
}
