import { Body, Controller, ForbiddenException, Get, Header, HttpCode, Param, Post, Req, UseGuards } from "@nestjs/common";
import { InjectConnection } from "@nestjs/typeorm";
import { Request } from "express";
import { Connection } from "typeorm";
import { serializeSqliteTransaction } from "../../shared/database/transaction";
import { ServiceAuth } from "../../shared/decorators/auth-mode.decorator";
import { RequireGrant } from "../../shared/decorators/require-grant.decorator";
import { ServiceGrantGuard } from "../../shared/guards/service-grant.guard";
import { ResultData } from "../../shared/utils/result";
import { ServiceRegistryEntity } from "../service-ops/service-registry.entity";
import { messageObject, messageText } from "./notification-render";
import { NotificationRecordsService } from "./notification-records.service";
import { DIRECT_MESSAGE_GRANT, NotificationDirectService } from "./notification-direct.service";
import { NotificationScenesService } from "./notification-scenes.service";

type CallerRequest = Request & { service?: { key: string } };

@Controller("manage/messaging/self")
@UseGuards(ServiceGrantGuard)
export class NotificationApplicationController {
    constructor(@InjectConnection() private readonly db: Connection, private readonly scenes: NotificationScenesService,
        private readonly records: NotificationRecordsService, private readonly direct: NotificationDirectService) {}

    @Post("messages")
    @HttpCode(200)
    @ServiceAuth()
    @RequireGrant("messaging:send")
    async send(@Req() request: CallerRequest, @Body() raw: unknown) {
        const caller = await this.caller(request, "messaging:send");
        const body = messageObject(raw, ["sceneKey", "recipient", "variables", "locale", "idempotencyKey"]);
        const variables = messageObject(body.variables);
        return ResultData.ok(await this.scenes.dispatch({
            origin: "service", sourceId: String(caller.id), sceneKey: messageText(body.sceneKey, 64),
            recipient: messageText(body.recipient, 254), locale: body.locale === undefined ? undefined : messageText(body.locale, 63),
            variables: Object.fromEntries(Object.entries(variables).map(([key, value]) => [key, messageText(value, 1000, false, true)])),
            idempotencyKey: messageText(body.idempotencyKey, 256), deadlineAtMs: Date.now() + 8000,
        }, caller.id));
    }

    @Post("direct/:channel")
    @HttpCode(200)
    @ServiceAuth()
    @RequireGrant(DIRECT_MESSAGE_GRANT)
    async sendDirect(@Req() request: CallerRequest, @Param("channel") channel: string, @Body() raw: unknown) {
        const caller = await this.caller(request, DIRECT_MESSAGE_GRANT);
        return ResultData.ok(await this.direct.send(channel, raw, { origin: "service", sourceId: String(caller.id) }));
    }

    @Get("messages/:id")
    @Header("Cache-Control", "private, no-store")
    @ServiceAuth()
    @RequireGrant("messaging:read")
    async message(@Req() request: CallerRequest, @Param("id") id: string) {
        const caller = await this.caller(request, "messaging:read");
        return ResultData.ok(await this.records.readOwn(messageText(id, 36), String(caller.id)));
    }

    private async caller(request: CallerRequest, required: string) {
        if (!request.service?.key || request.headers["x-mosaic-audience"] !== "mosaic-internal") {
            throw new ForbiddenException("MESSAGE_SERVICE_FORBIDDEN");
        }
        const key = request.service.key;
        const row = await serializeSqliteTransaction(this.db, () =>
            this.db.manager.findOne(ServiceRegistryEntity, { key, enabled: true }));
        if (!row?.grants?.includes(required)) throw new ForbiddenException("MESSAGE_SERVICE_FORBIDDEN");
        return row;
    }
}
