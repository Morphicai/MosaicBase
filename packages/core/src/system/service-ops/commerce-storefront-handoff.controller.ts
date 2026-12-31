import { Body, Controller, ForbiddenException, Header, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import { RequireSuperAdmin } from "../../shared/decorators/super-admin.decorator";
import { ResultData } from "../../shared/utils/result";
import { ServiceTokenService } from "../auth/service-token.service";
import { CommerceStorefrontHandoffService } from "./commerce-storefront-handoff.service";
import { ServiceRegistryService } from "./service-registry.service";

type HandoffRequest = Request & { user?: { id?: number | string; account?: string } };

@Controller("system/commerce-storefront-handoff")
export class CommerceStorefrontHandoffController {
    constructor(private readonly handoff: CommerceStorefrontHandoffService, private readonly tokens: ServiceTokenService,
        private readonly registry: ServiceRegistryService) {}

    @Post("preview")
    @Header("Cache-Control", "no-store")
    @RequireSuperAdmin()
    async preview(@Body() body: unknown, @Req() request: HandoffRequest) {
        await this.authorize(request);
        return ResultData.ok(await this.handoff.preview(body));
    }

    @Post("execute")
    @Header("Cache-Control", "no-store")
    @RequireSuperAdmin()
    async execute(@Body() body: unknown, @Req() request: HandoffRequest) {
        return ResultData.ok(await this.handoff.execute(body, await this.authorize(request)));
    }

    @Post("cancel")
    @Header("Cache-Control", "no-store")
    @RequireSuperAdmin()
    async cancel(@Body() body: unknown, @Req() request: HandoffRequest) {
        return ResultData.ok(await this.handoff.cancel(body, await this.authorize(request)));
    }

    @Post("confirm")
    @Header("Cache-Control", "no-store")
    @RequireSuperAdmin()
    async confirm(@Body() body: unknown, @Req() request: HandoffRequest) {
        await this.authorize(request);
        return ResultData.ok(await this.handoff.confirm(body));
    }

    private async authorize(request: HandoffRequest) {
        const token = request.get("x-mosaic-commerce-service-token");
        if (!request.user?.id || !request.user.account || request.get("x-mosaic-commerce-actor") !== String(request.user.id) ||
            !token || this.tokens.verify(token, "mosaic-internal")?.sub !== "order-service")
            throw new ForbiddenException("COMMERCE_HANDOFF_OPERATOR_REQUIRED");
        const service = await this.registry.getRawByKey("order-service");
        if (!service?.enabled || service.trustLevel !== "first-party" || !service.grants?.includes("auth:introspect"))
            throw new ForbiddenException("COMMERCE_HANDOFF_SERVICE_REQUIRED");
        return request.user.account;
    }
}
