import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, Res } from "@nestjs/common";
import { ArrayMaxSize, IsArray, IsBoolean, IsString, Matches, MaxLength } from "class-validator";
import type { Request, Response } from "express";
import { AnonymousAuth } from "../../../shared/decorators/auth-mode.decorator";
import { PermResource } from "../../../shared/decorators/perm.decorator";
import { RequireSuperAdmin } from "../../../shared/decorators/super-admin.decorator";
import { ResultData } from "../../../shared/utils/result";
import { RepositoryActor } from "./managed-repositories.service";
import { GitHubAppsService } from "./github-app.service";

class BeginGitHubAppDto {
    @IsString() @Matches(/^[a-z0-9][a-z0-9-]{0,62}$/) name: string;
    @IsString() @Matches(/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/) organization: string;
    @IsString() @MaxLength(1024) publicApiUrl: string;
    @IsString() @MaxLength(512) adminOrigin: string;
    @IsBoolean() webhookEnabled: boolean;
    @IsArray() @ArrayMaxSize(100) @IsString({ each: true }) operatorIds: string[];
}

@Controller("system/deploy/repositories/github")
@PermResource("platform:deploy")
export class GitHubAppsController {
    constructor(private readonly service: GitHubAppsService) {}

    @Get("flows")
    @RequireSuperAdmin()
    async flows(@Req() request: { user: RepositoryActor }) { return ResultData.ok(await this.service.list(request.user)); }

    @Post("flows")
    @RequireSuperAdmin()
    async begin(@Req() request: { user: RepositoryActor }, @Body() dto: BeginGitHubAppDto) {
        return ResultData.ok(await this.service.begin(request.user, dto));
    }

    @Get("callback")
    @AnonymousAuth("external")
    async callback(@Query("state") state = "", @Query("code") code = "", @Res() response: Response) {
        response.redirect(await this.service.convert(state, code));
    }

    @Get("setup")
    @AnonymousAuth("external")
    async setup(@Query("state") state = "", @Query("installation_id") installationId = "", @Res() response: Response) {
        response.redirect(await this.service.install(state, installationId));
    }

    @Post("webhook/:flowId")
    @AnonymousAuth("external")
    @HttpCode(200)
    async webhook(@Param("flowId") flowId: string, @Req() request: Request) {
        return ResultData.ok(await this.service.webhook(flowId, request.body, request.headers));
    }
}
