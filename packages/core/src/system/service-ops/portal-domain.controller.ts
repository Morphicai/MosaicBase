import { Body, Controller, ForbiddenException, Get, Header, Param, Post, Query, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { ServiceAuth } from "../../shared/decorators/auth-mode.decorator";
import { RequireSuperAdmin } from "../../shared/decorators/super-admin.decorator";
import { Perm } from "../../shared/decorators/perm.decorator";
import { RequireGrant } from "../../shared/decorators/require-grant.decorator";
import { ServiceGrantGuard } from "../../shared/guards/service-grant.guard";
import { ResultData } from "../../shared/utils/result";
import { PortalDomainService } from "./portal-domain.service";

type AdminRequest = Request & { user?: { account?: string } };

@Controller("system/portal-domains")
export class PortalDomainController {
    constructor(private readonly domains: PortalDomainService) {}

    @Get()
    @Header("Cache-Control", "no-store")
    @Perm("platform:service:read")
    async list() {
        return ResultData.ok(await this.domains.list());
    }

    @Get("history")
    @Header("Cache-Control", "no-store")
    @Perm("platform:service:read")
    async history(@Query("origin") origin: string) {
        return ResultData.ok(await this.domains.history(origin));
    }

    @Post("preview")
    @Perm("platform:service:write")
    async preview(@Body() input: unknown) {
        return ResultData.ok(await this.domains.preview(input));
    }

    @Post("publish")
    @Perm("platform:service:write")
    async publish(@Body() input: unknown, @Req() request: AdminRequest) {
        return ResultData.ok(await this.domains.publish(input, this.actor(request)));
    }

    @Post("disable")
    @Perm("platform:service:write")
    async disable(@Body() input: unknown, @Req() request: AdminRequest) {
        return ResultData.ok(await this.domains.disable(input, this.actor(request)));
    }

    @Post("rollback")
    @Perm("platform:service:write")
    async rollback(@Body() input: unknown, @Req() request: AdminRequest) {
        return ResultData.ok(await this.domains.rollback(input, this.actor(request)));
    }

    @Post("identity")
    @RequireSuperAdmin()
    async identity(@Body() input: unknown, @Req() request: AdminRequest) {
        return ResultData.ok(await this.domains.setIdentity(input, this.actor(request)));
    }

    @Post("requests/:id/approve")
    @Perm("platform:service:write")
    async approve(@Param("id") id: string, @Req() request: AdminRequest) {
        return ResultData.ok(await this.domains.approve(id, this.actor(request)));
    }

    private actor(request: AdminRequest) {
        if (!request.user?.account) throw new ForbiddenException("PORTAL_OPERATOR_REQUIRED");
        return request.user.account;
    }
}

@Controller("manage/portal-domains/self")
@UseGuards(ServiceGrantGuard)
export class PortalDomainRequestController {
    constructor(private readonly domains: PortalDomainService) {}

    @Post("requests")
    @ServiceAuth()
    @RequireGrant("portal-domain:request")
    async request(@Body() input: unknown, @Req() request: Request & { service?: { key: string } }) {
        if (!request.service?.key) throw new ForbiddenException("PORTAL_ZONE_OWNERSHIP_REQUIRED");
        return ResultData.ok(await this.domains.request(input, request.service.key));
    }
}
