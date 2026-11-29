import { BadRequestException, Body, Controller, Get, Header, HttpCode, HttpException, HttpStatus, Optional, Param, Post, Query, Req } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Request } from "express";
import { AnonymousAuth } from "../../shared/decorators/auth-mode.decorator";
import { ResultData } from "../../shared/utils/result";
import { DEFAULT_LOCALE, I18nService } from "./i18n.service";
import { canonicalLanguageTag, isPublicTextReference, PUBLIC_SITE_NAMESPACE } from "@mosaic-base/site-contract";
import { PUBLIC_LABEL_MAX_LENGTH, PublicTextService } from "./public-text.service";

/** C 端/子应用读文案的公开口子。匿名 + IP 限频,与其他公开接口同款内存桶 */
const READ_LIMIT_PER_MINUTE = 120;
const buckets = new Map<string, { windowStart: number; count: number }>();
function checkRate(ip: string): boolean {
    const now = Date.now();
    const b = buckets.get(ip);
    if (!b || now - b.windowStart >= 60000) {
        buckets.set(ip, { windowStart: now, count: 1 });
        return true;
    }
    b.count += 1;
    return b.count <= READ_LIMIT_PER_MINUTE;
}

@ApiTags("C端公开数据")
@AnonymousAuth("external")
@Controller("i18n")
export class PublicI18nController {
    constructor(private readonly i18nService: I18nService, @Optional() private readonly text?: PublicTextService) {}

    @Post("text/resolve")
    @HttpCode(200)
    @Header("Cache-Control", "no-store")
    async resolveText(@Body() input: { values?: unknown; locale?: unknown }, @Req() req: Request): Promise<ResultData> {
        if (!checkRate(req.ip || "unknown")) throw new HttpException("Too many requests", HttpStatus.TOO_MANY_REQUESTS);
        const locale = canonicalLanguageTag(input?.locale);
        const values = input?.values;
        if (!this.text || !locale || !Array.isArray(values) || values.length > 100 || JSON.stringify(values).length > 32_768 ||
            !values.every(value => isPublicTextReference(value, PUBLIC_LABEL_MAX_LENGTH))) {
            throw new BadRequestException("INVALID_PUBLIC_TEXT_REFERENCES");
        }
        return ResultData.ok(await this.text.resolve(values, locale));
    }

    @Get(":namespace")
    @Header("Cache-Control", "no-store")
    @ApiOperation({ summary: "读取命名空间词条；可禁用回退以仅读取指定语言" })
    async read(
        @Param("namespace") namespace: string,
        @Query("locale") locale = DEFAULT_LOCALE,
        @Query("exact") exact: string | undefined,
        @Req() req: Request,
    ): Promise<ResultData> {
        const ip = req.ip || "unknown";
        if (!checkRate(ip)) {
            throw new HttpException("请求太频繁，请稍后再试", HttpStatus.TOO_MANY_REQUESTS);
        }
        const { messages, resolvedLocales } = await this.i18nService.publicReadResolved(namespace, locale, exact === "true");
        return ResultData.ok({ namespace, locale, messages, ...((exact === "true" || namespace === PUBLIC_SITE_NAMESPACE) && { resolvedLocales }) });
    }
}
