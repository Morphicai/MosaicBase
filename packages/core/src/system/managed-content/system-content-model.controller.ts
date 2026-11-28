import { Body, Controller, ForbiddenException, Get, HttpCode, Param, Post, Put, Req } from "@nestjs/common";
import { matches } from "@mosaic-base/permission";
import type { Request } from "express";
import { AllowNoPerm, Perm } from "../../shared/decorators/perm.decorator";
import { ResultData } from "../../shared/utils/result";
import { ContentEngine } from "../content-engine/content-engine.service";
import { changeSystemModel, listSystemModels, systemExtensionFields, systemModelNavigation, systemModelOf } from "../content-engine/system-content-models";
import { SiteService } from "../site/site.service";
import { ManagedContentService } from "./managed-content.service";

@Controller("manage/content/system/models")
export class SystemContentModelController {
    constructor(private readonly engine: ContentEngine, private readonly site: SiteService, private readonly content: ManagedContentService) {}

    private requireAny(req: Request, codes: string[]) {
        const actor = this.content.principalOf((req as Request & { user?: unknown }).user);
        if (actor.type === 0 || codes.some(code => actor.perms.some(grant => matches(grant, code)))) return;
        throw new ForbiddenException();
    }

    @Get()
    @AllowNoPerm()
    async list(@Req() req: Request) {
        this.requireAny(req, ["platform:content-model:define", "platform:content-model:activate", "platform:content-model:grant"]);
        return ResultData.ok(await listSystemModels(this.engine));
    }

    @Get("navigation")
    @AllowNoPerm()
    async navigation() {
        return ResultData.ok(await systemModelNavigation(this.engine));
    }

    @Get(":key/fields")
    @AllowNoPerm()
    async fields(@Req() req: Request, @Param("key") key: string) {
        const { resource } = systemModelOf(key);
        this.requireAny(req, [`${resource}:read`, `${resource}:write`]);
        return ResultData.ok(await systemExtensionFields(this.engine, key));
    }

    @Put(":key/candidate")
    @Perm("platform:content-model:define")
    async candidate(@Param("key") key: string, @Body() body: { expectedCandidateRevision?: number; fields?: unknown; icon?: unknown }) {
        return ResultData.ok(await changeSystemModel(this.engine, key, body, "candidate",
            () => this.engine.transaction(req => this.site.readContentPolicy(req))));
    }

    @Post(":key/activate")
    @HttpCode(200)
    @Perm("platform:content-model:activate")
    async activate(@Param("key") key: string, @Body() body: { expectedCandidateRevision?: number }) {
        return ResultData.ok(await changeSystemModel(this.engine, key, body, "activate",
            () => this.engine.transaction(req => this.site.readContentPolicy(req))));
    }
}
