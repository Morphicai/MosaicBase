import { Body, Controller, Get, Param, Post, Put, Query, Req } from "@nestjs/common";
import { AllowAnonymous } from "../../shared/decorators/allow-anonymous.decorator";
import { Perm, PermResource } from "../../shared/decorators/perm.decorator";
import { ResultData } from "../../shared/utils/result";
import { PromotionService } from "./promotion.service";

@Controller("system/content/promotions")
@PermResource("platform:content")
export class PromotionController {
    constructor(private readonly promotions: PromotionService) {}

    @Get()
    async list() { return ResultData.ok(await this.promotions.list()); }

    @Get("home")
    async home() { return ResultData.ok(await this.promotions.readHome()); }

    @Put("home")
    @Perm("platform:dictionary:write")
    async bind(@Body() body: unknown) { return ResultData.ok(await this.promotions.bindHome(body)); }

    @Get(":key")
    async read(@Param("key") key: string) { return ResultData.ok(await this.promotions.read(key)); }

    @Put(":key/draft")
    async draft(@Param("key") key: string, @Body() body: unknown, @Req() request: { user: { id: string } }) {
        return ResultData.ok(await this.promotions.write("draft", key, body, String(request.user.id)));
    }

    @Post(":key/publish")
    @Perm("platform:content:publish")
    async publish(@Param("key") key: string, @Body() body: unknown, @Req() request: { user: { id: string } }) {
        return ResultData.ok(await this.promotions.write("publish", key, body, String(request.user.id)));
    }

    @Post(":key/withdraw")
    @Perm("platform:content:publish")
    async withdraw(@Param("key") key: string, @Body() body: unknown, @Req() request: { user: { id: string } }) {
        return ResultData.ok(await this.promotions.write("withdraw", key, body, String(request.user.id)));
    }
}

@Controller("public/content/promotions")
@AllowAnonymous("external")
export class PublicPromotionController {
    constructor(private readonly promotions: PromotionService) {}

    @Get("home")
    async home(@Query("language") language?: string) { return ResultData.ok(await this.promotions.publicHome(language)); }
}
