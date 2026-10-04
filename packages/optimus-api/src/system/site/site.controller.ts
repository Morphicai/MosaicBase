import { Body, Controller, Get, Put, Req } from "@nestjs/common";
import { PermResource } from "../../shared/decorators/perm.decorator";
import { AllowAnonymous } from "../../shared/decorators/allow-anonymous.decorator";
import { ResultData } from "../../shared/utils/result";
import { SiteService } from "./site.service";
@Controller("site")
@PermResource("platform:document")
export class SiteController {
    constructor(private readonly site: SiteService) {}
    @Get() async get() {
        return ResultData.ok(await this.site.get());
    }
    @Put() async update(@Body() body: unknown, @Req() request) {
        return ResultData.ok(await this.site.update(body, request.user.id));
    }
}
@Controller("public/site")
@AllowAnonymous("external")
export class PublicSiteController {
    constructor(private readonly site: SiteService) {}
    @Get() async get() {
        return ResultData.ok(await this.site.get());
    }
}
