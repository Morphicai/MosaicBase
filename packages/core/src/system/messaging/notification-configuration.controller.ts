import { Body, Controller, Get, Param, Patch, Post, Query, Req } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Perm } from "../../shared/decorators/perm.decorator";
import { ResultData } from "../../shared/utils/result";
import { NotificationConnectionsService } from "./notification-connections.service";
import { NotificationDriverRegistry } from "./notification-driver.registry";
import { NotificationScenesService } from "./notification-scenes.service";
import { NotificationTemplatesService } from "./notification-templates.service";
import { SiteService } from "../site/site.service";
import { NotificationRecordsService } from "./notification-records.service";
import { NotificationHooksService } from "./notification-hooks.service";
import { NotificationDirectService } from "./notification-direct.service";
import type { SecretActor } from "../secrets/secrets.service";

type AdminRequest = { user: SecretActor };

@Controller("system/messaging")
export class NotificationConfigurationController {
    constructor(
        private readonly scenes: NotificationScenesService,
        private readonly templates: NotificationTemplatesService,
        private readonly site: SiteService,
        private readonly connections: NotificationConnectionsService,
        private readonly drivers: NotificationDriverRegistry,
        private readonly records: NotificationRecordsService,
        private readonly hooks: NotificationHooksService,
        private readonly direct: NotificationDirectService,
        private readonly config: ConfigService,
    ) {}

    @Get("scenes")
    @Perm("platform:messaging:read")
    async listScenes() {
        return ResultData.ok(await this.scenes.list());
    }

    @Get("languages")
    @Perm("platform:messaging:read")
    async languages() { return ResultData.ok(await this.site.enabledLanguages()); }

    @Post("scenes")
    @Perm("platform:messaging:scene")
    async createScene(@Body() body: unknown, @Req() req: AdminRequest) {
        return ResultData.ok(await this.scenes.create(body, String(req.user.id)));
    }

    @Patch("scenes/:key")
    @Perm("platform:messaging:scene")
    async updateScene(@Param("key") key: string, @Body() body: unknown, @Req() req: AdminRequest) {
        return ResultData.ok(await this.scenes.update(key, body, String(req.user.id)));
    }

    @Post("scenes/:key/activate")
    @Perm("platform:messaging:scene")
    async activateScene(@Param("key") key: string, @Body() body: unknown, @Req() req: AdminRequest) {
        return ResultData.ok(await this.scenes.activate(key, body, String(req.user.id)));
    }

    @Post("scenes/:key/preview")
    @Perm("platform:messaging:read")
    async preview(@Param("key") key: string, @Body() body: unknown) {
        return ResultData.ok(await this.scenes.preview(key, body));
    }

    @Post("scenes/:key/test")
    @Perm("platform:messaging:test")
    async test(@Param("key") key: string, @Body() body: unknown, @Req() req: AdminRequest) {
        return ResultData.ok(await this.scenes.test(key, body, String(req.user.id)));
    }

    @Get("scenes/:key/grants")
    @Perm("platform:messaging:grant")
    async listGrants(@Param("key") key: string) { return ResultData.ok(await this.scenes.getGrants(key)); }

    @Patch("scenes/:key/grants")
    @Perm("platform:messaging:grant")
    async updateGrants(@Param("key") key: string, @Body() body: unknown, @Req() req: AdminRequest) {
        return ResultData.ok(await this.scenes.updateGrants(key, body, String(req.user.id)));
    }

    @Get("templates")
    @Perm("platform:messaging:read")
    async listTemplates() { return ResultData.ok(await this.templates.listTemplates()); }

    @Post("templates")
    @Perm("platform:messaging:template")
    async createTemplate(@Body() body: unknown, @Req() req: AdminRequest) {
        return ResultData.ok(await this.templates.createTemplate(body, String(req.user.id)));
    }

    @Post("templates/:id/publish")
    @Perm("platform:messaging:publish")
    async publishTemplate(@Param("id") id: string, @Body() body: unknown, @Req() req: AdminRequest) {
        return ResultData.ok(await this.templates.publishTemplate(id, body, String(req.user.id)));
    }

    @Get("layouts")
    @Perm("platform:messaging:read")
    async listLayouts() { return ResultData.ok(await this.templates.listLayouts()); }

    @Post("layouts")
    @Perm("platform:messaging:template")
    async createLayout(@Body() body: unknown, @Req() req: AdminRequest) {
        return ResultData.ok(await this.templates.createLayout(body, String(req.user.id)));
    }

    @Post("layouts/:id/publish")
    @Perm("platform:messaging:publish")
    async publishLayout(@Param("id") id: string, @Req() req: AdminRequest) {
        return ResultData.ok(await this.templates.publishLayout(id, String(req.user.id)));
    }

    @Get("drivers")
    @Perm("platform:messaging:read")
    listDrivers() {
        return ResultData.ok(this.drivers.list());
    }

    @Get("connections")
    @Perm("platform:messaging:read")
    async listConnections() {
        const origin = this.connections.receiptBaseUrl();
        const rows = await this.connections.list();
        const prefix = (this.config.get<string>("app.prefix") ?? "api").replace(/^\/+|\/+$/g, "");
        const supported = new Set(this.drivers.list().filter(driver => driver.signedReceipt).map(driver => driver.key));
        return ResultData.ok(rows.map(row => ({
            ...row, receiptUrl: origin && supported.has(row.driverKey) ? `${origin}/${prefix}/messaging/receipts/${row.id}` : null,
        })));
    }

    @Get("direct/routes")
    @Perm("platform:messaging:read")
    async directRoutes() { return ResultData.ok(await this.direct.routes()); }

    @Patch("direct/routes/:channel")
    @Perm("platform:messaging:connection")
    async configureDirectRoute(@Param("channel") channel: string, @Body() body: unknown, @Req() req: AdminRequest) {
        return ResultData.ok(await this.direct.configure(channel, body, String(req.user.id)));
    }

    @Post("direct/test/:channel")
    @Perm("platform:messaging:test")
    async directTest(@Param("channel") channel: string, @Body() body: unknown, @Req() req: AdminRequest) {
        return ResultData.ok(await this.direct.send(channel, body, { origin: "test", sourceId: String(req.user.id) }));
    }

    @Post("connections")
    @Perm("platform:messaging:connection")
    async createConnection(@Body() body: unknown, @Req() req: AdminRequest) {
        return ResultData.ok(await this.connections.create(body, String(req.user.id)));
    }

    @Patch("connections/:id")
    @Perm("platform:messaging:connection")
    async updateConnection(@Param("id") id: string, @Body() body: unknown, @Req() req: AdminRequest) {
        return ResultData.ok(await this.connections.update(id, body, String(req.user.id)));
    }

    @Post("connections/:id/check")
    @Perm("platform:messaging:connection")
    async checkConnection(@Param("id") id: string, @Body() body: unknown, @Req() req: AdminRequest) {
        return ResultData.ok(await this.connections.check(id, body, String(req.user.id)));
    }

    @Post("connections/:id/credentials")
    @Perm("platform:messaging:credential")
    async rotateCredentials(@Param("id") id: string, @Body() body: unknown, @Req() req: AdminRequest) {
        return ResultData.ok(await this.connections.rotate(id, body, String(req.user.id), req.user));
    }

    @Post("connections/:id/receipt")
    @Perm("platform:messaging:credential")
    async configureReceipt(@Param("id") id: string, @Body() body: unknown, @Req() req: AdminRequest) {
        return ResultData.ok(await this.connections.configureReceipt(id, body, String(req.user.id), req.user));
    }


    @Get("records")
    @Perm("platform:messaging:records")
    async listRecords(@Query() query: unknown) { return ResultData.ok(await this.records.list(query)); }

    @Get("records/:id")
    @Perm("platform:messaging:records")
    async record(@Param("id") id: string) { return ResultData.ok(await this.records.detail(id)); }

    @Post("records/:id/refresh")
    @Perm("platform:messaging:records")
    async refreshRecord(@Param("id") id: string) { return ResultData.ok(await this.records.refresh(id)); }

    @Get("hooks")
    @Perm("platform:messaging:hook")
    async listHooks() {
        const origin = this.connections.receiptBaseUrl();
        const prefix = (this.config.get<string>("app.prefix") ?? "api").replace(/^\/+|\/+$/g, "");
        return ResultData.ok((await this.hooks.list()).map(row => ({
            ...row, publicUrl: origin ? `${origin}/${prefix}/messaging/hooks/${row.id}` : null,
        })));
    }

    @Post("hooks")
    @Perm("platform:messaging:hook")
    async createHook(@Body() body: unknown, @Req() req: AdminRequest) {
        return ResultData.ok(await this.hooks.create(body, String(req.user.id)));
    }

    @Patch("hooks/:id")
    @Perm("platform:messaging:hook")
    async updateHook(@Param("id") id: string, @Body() body: unknown, @Req() req: AdminRequest) {
        return ResultData.ok(await this.hooks.update(id, body, String(req.user.id)));
    }

    @Post("hooks/:id/signing-secret")
    @Perm("platform:messaging:credential")
    async rotateHook(@Param("id") id: string, @Body() body: unknown, @Req() req: AdminRequest) {
        return ResultData.ok(await this.hooks.rotate(id, body, String(req.user.id)));
    }
}
