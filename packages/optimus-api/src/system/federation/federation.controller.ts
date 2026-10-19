import { Body, Controller, Delete, Get, Header, Param, Post, Put, Req, UseGuards } from "@nestjs/common";
import { Perm } from "../../shared/decorators/perm.decorator";
import { AnonymousAuth, ServiceAuth } from "../../shared/decorators/auth-mode.decorator";
import { RequireGrant } from "../../shared/decorators/require-grant.decorator";
import { ServiceGrantGuard } from "../../shared/guards/service-grant.guard";
import { ResultData } from "../../shared/utils/result";
import { FederationService } from "./federation.service";

@Controller("system/federation")
export class FederationController {
    constructor(private readonly federation: FederationService) {}
    @Get("modules")
    @Perm("platform:service:read")
    async modules() {
        return ResultData.ok(await this.federation.listModules());
    }
    @Get("modules/:key")
    @Perm("platform:service:read")
    async module(@Param("key") key: string) {
        return ResultData.ok(await this.federation.getModule(key));
    }
    @Post("modules")
    @Perm("platform:service:write")
    async create(@Body() body: any) {
        return ResultData.ok(await this.federation.saveModule(body?.key, body, true));
    }
    @Put("modules/:key")
    @Perm("platform:service:write")
    async update(@Param("key") key: string, @Body() body: unknown) {
        return ResultData.ok(await this.federation.saveModule(key, body));
    }
    @Delete("modules/:key")
    @Perm("platform:service:write")
    async remove(@Param("key") key: string, @Body() body: unknown) {
        return ResultData.ok(await this.federation.removeModule(key, body));
    }
    @Get("applications")
    @Perm("platform:service:read")
    async applications() {
        return ResultData.ok(await this.federation.listApplications());
    }
    @Get("applications/:appId")
    @Perm("platform:service:read")
    async application(@Param("appId") appId: string) {
        return ResultData.ok(await this.federation.getApplication(appId));
    }
    @Put("applications/:appId")
    @Perm("platform:service:write")
    async saveApplication(@Param("appId") appId: string, @Body() body: unknown) {
        return ResultData.ok(await this.federation.saveApplication(appId, body));
    }
    @Delete("applications/:appId")
    @Perm("platform:service:write")
    async removeApplication(@Param("appId") appId: string, @Body() body: unknown) {
        return ResultData.ok(await this.federation.removeApplication(appId, body));
    }
}
@Controller("public/shell")
@AnonymousAuth("external")
export class BrowserShellController {
    constructor(private readonly federation: FederationService) {}
    @Get(":appId/bootstrap")
    @Header("Cache-Control", "no-store")
    async bootstrap(@Param("appId") appId: string) {
        return ResultData.ok(await this.federation.browserBootstrap(appId));
    }
}
@Controller("internal/shell")
@UseGuards(ServiceGrantGuard)
export class NodeShellController {
    constructor(private readonly federation: FederationService) {}
    @Get(":appId/bootstrap")
    @ServiceAuth()
    @RequireGrant("shell-config:read")
    @Header("Cache-Control", "no-store")
    async bootstrap(@Param("appId") appId: string, @Req() request: any) {
        return ResultData.ok(await this.federation.nodeBootstrap(appId, request.service.key));
    }
}
