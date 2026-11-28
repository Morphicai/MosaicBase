import { BadRequestException, Body, Controller, Get, Post, Put, Query, Req } from "@nestjs/common";
import { SiteService } from "./site.service";
import { ResultData } from "../../shared/utils/result";
import { PermResource } from "../../shared/decorators/perm.decorator";
import { AllowAnonymous } from "../../shared/decorators/allow-anonymous.decorator";

/** 后台接口：读写的都是存储形状（含各语言 `copy`），供站点设置页使用。 */
@Controller("site")
@PermResource("platform:document")
export class SiteController {
    constructor(private readonly site: SiteService) {}

    @Get()
    async get() {
        return ResultData.ok(await this.site.getManaged());
    }

    @Put()
    async update(@Body() body: unknown, @Req() request: any) {
        return ResultData.ok(await this.site.update(body, request.user.id));
    }

    @Post("language-impact/preview")
    async languageImpact(@Body() body: unknown, @Req() request: any) {
        return ResultData.ok(await this.site.previewLanguageImpact(body, String(request.user.id)));
    }
}

/** 公开接口：按 `?language=` 返回单语言扁平文案。 */
@Controller("public/site")
@AllowAnonymous("external")
export class PublicSiteController {
    constructor(private readonly site: SiteService) {}

    @Get("extensions")
    async extensions() {
        return ResultData.ok(await this.site.publicExtensions());
    }

    @Get()
    async get(@Query("language") language?: string) {
        try {
            return ResultData.ok(await this.site.getResolved(language));
        } catch (error) {
            // 只有「语言未启用」这一类语义错误转 400；存储读取失败等其它异常
            // 照旧向上抛，不在这里被伪装成请求方的问题。
            if (error instanceof Error && /is not enabled/.test(error.message)) {
                throw new BadRequestException(error.message);
            }
            throw error;
        }
    }
}
