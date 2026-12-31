import { Body, Controller, Delete, Get, Header, Param, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import { Perm } from "../../../shared/decorators/perm.decorator";
import { RequireSuperAdmin } from "../../../shared/decorators/super-admin.decorator";
import { ResultData } from "../../../shared/utils/result";
import { ApplicationDiscoveryService } from "./application-discovery.service";

@Controller("system/application-declarations")
export class ApplicationDiscoveryController {
    constructor(private readonly discovery: ApplicationDiscoveryService) {}

    @Post()
    @Perm("platform:service:write")
    async register(@Body() body: { origin: string; expectedAppKey?: string }, @Req() req: Request) {
        return ResultData.ok(await this.discovery.register(body?.origin, String((req as any).user?.account ?? ""), body?.expectedAppKey));
    }

    @Get(":key")
    @Header("Cache-Control", "no-store")
    @Perm("platform:service:read")
    async status(@Param("key") key: string) {
        return ResultData.ok(await this.discovery.status(key));
    }

    @Get()
    @Header("Cache-Control", "no-store")
    @Perm("platform:service:read")
    async list() {
        return ResultData.ok(await this.discovery.list());
    }

    @Delete(":key")
    @Perm("platform:service:write")
    async remove(@Param("key") key: string, @Body() body: Parameters<ApplicationDiscoveryService["remove"]>[1], @Req() req: Request) {
        return ResultData.ok(await this.discovery.remove(key, body, String((req as any).user?.account ?? "")));
    }

    @Post(":key/approve")
    @Perm("platform:service:write")
    async approve(@Param("key") key: string, @Body() body: Parameters<ApplicationDiscoveryService["approve"]>[1], @Req() req: Request) {
        const user = (req as Request & { user?: { account?: string; type?: number } }).user;
        return ResultData.ok(await this.discovery.approve(key, body, String(user?.account ?? ""), { approveEsmApp: user?.type === 0 }));
    }

    @Post(":key/commerce-impact")
    @Header("Cache-Control", "no-store")
    @Perm("platform:service:write")
    async commerceImpact(@Param("key") key: string, @Body() body: Parameters<ApplicationDiscoveryService["previewCommerceApproval"]>[1]) {
        return ResultData.ok(await this.discovery.previewCommerceApproval(key, body));
    }

    @Post(":key/esmapp/revoke")
    @RequireSuperAdmin()
    async revokeEsmApp(@Param("key") key: string, @Body() body: Parameters<ApplicationDiscoveryService["revokeEsmApp"]>[1], @Req() req: Request) {
        const user = (req as Request & { user?: { account?: string } }).user;
        return ResultData.ok(await this.discovery.revokeEsmApp(key, body, String(user?.account ?? "")));
    }

    @Post(":key/enabled")
    @Perm("platform:service:write")
    async enabled(@Param("key") key: string, @Body() body: { expectedRevision: number; expectedServiceId: number; enabled: boolean }) {
        return ResultData.ok(await this.discovery.setEnabled(key, body, body?.enabled));
    }

    @Post(":key/pages/enabled")
    @Perm("platform:service:write")
    async pagesEnabled(@Param("key") key: string, @Body() body: { expectedRevision: number; expectedServiceId: number; enabled: boolean }) {
        return ResultData.ok(await this.discovery.setPagesEnabled(key, body, body?.enabled));
    }

    @Post(":key/publication")
    @Perm("platform:service:write")
    async publication(@Param("key") key: string, @Body() body: { expectedRevision: number; expectedServiceId: number; publicEnabled: boolean }) {
        return ResultData.ok(await this.discovery.setPublic(key, body, body?.publicEnabled));
    }

    @Post(":key/source")
    @Perm("platform:service:write")
    async source(@Param("key") key: string, @Body() body: { expectedRevision: number; expectedServiceId: number; origin: string }) {
        return ResultData.ok(await this.discovery.changeOrigin(key, body, body?.origin));
    }
}
