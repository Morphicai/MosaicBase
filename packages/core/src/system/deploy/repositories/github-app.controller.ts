import { onboardingRequest } from "../onboarding/onboarding-audit";
import { callbackResponse } from "../onboarding/onboarding-callback.service";
import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query, Req, Res } from "@nestjs/common";
import { ArrayMaxSize, IsArray, IsBoolean, IsString, Matches } from "class-validator";
import type { Request, Response } from "express";
import { AnonymousAuth } from "../../../shared/decorators/auth-mode.decorator";
import { Perm, PermResource } from "../../../shared/decorators/perm.decorator";
import { RequireSuperAdmin } from "../../../shared/decorators/super-admin.decorator";
import { ResultData } from "../../../shared/utils/result";
import { RepositoryActor } from "./managed-repositories.service";
import { GitHubAppsService } from "./github-app.service";

class BeginGitHubAppDto {
    @IsString() @Matches(/^[a-z0-9][a-z0-9-]{0,62}$/) name: string;
    @IsString() @Matches(/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/) organization: string;
    @IsBoolean() webhookEnabled: boolean;
    @IsArray() @ArrayMaxSize(100) @IsString({ each: true }) operatorIds: string[];
}

class VerifyGitHubInstallationDto {
    @IsString() @Matches(/^[1-9][0-9]{0,19}$/) installationId: string;
}

@Controller("system/deploy/repositories/github")
@PermResource("platform:deploy")
export class GitHubAppsController {
    constructor(private readonly service: GitHubAppsService) {}

    @Get("flows")
    @RequireSuperAdmin()
    async flows(@Req() request: { user: RepositoryActor }) { return ResultData.ok(await this.service.list(request.user)); }

    /** 托管的 GitHub Manifest 提交页所需数据:只接受未使用的创建票据,供 Admin 渲染自动提交表单。 */
    @Get("manifest/:ticket")
    @Perm("platform:deploy:bootstrap")
    @RequireSuperAdmin()
    async manifestHandoff(@Param("ticket") ticket: string) { return ResultData.ok(await this.service.manifestHandoff(ticket)); }

    @Post("flows")
    @RequireSuperAdmin()
    async begin(@Req() request: { user: RepositoryActor }, @Body() dto: BeginGitHubAppDto, @Res({ passthrough: true }) response: Response) {
        protect(response);
        return ResultData.ok(await this.service.begin(request.user, dto));
    }

    @Post("flows/:id/creation")
    @RequireSuperAdmin()
    async creation(@Req() request: { user: RepositoryActor }, @Param("id") id: string, @Res({ passthrough: true }) response: Response) {
        protect(response);
        return ResultData.ok(await this.service.reopenCreation(request.user, id));
    }

    @Post("flows/:id/cancel")
    @RequireSuperAdmin()
    async cancel(@Req() request: { user: RepositoryActor }, @Param("id") id: string) {
        return ResultData.ok(await this.service.cancel(request.user, id));
    }

    @Delete("flows/:id")
    @RequireSuperAdmin()
    async archive(@Req() request: { user: RepositoryActor }, @Param("id") id: string) {
        return ResultData.ok(await this.service.archive(request.user, id));
    }

    @Post("flows/:id/verify-installation")
    @RequireSuperAdmin()
    async verifyInstallation(@Req() request: { user: RepositoryActor }, @Param("id") id: string, @Body() dto: VerifyGitHubInstallationDto) {
        return ResultData.ok(await this.service.verifyInstallation(request.user, id, dto.installationId));
    }

    @Get("callback")
    @AnonymousAuth("external")
    async callback(@Query("state") state = "", @Query("code") code = "", @Req() request: Request, @Res() response: Response) {
        protect(response);
        response.redirect(303, await callbackResponse(response, this.service.convert(state, code, onboardingRequest(request, response))));
    }

    @Get("setup")
    @AnonymousAuth("external")
    async setup(@Query("state") state = "", @Query("installation_id") installationId = "", @Req() request: Request, @Res() response: Response) {
        protect(response);
        response.redirect(303, await callbackResponse(response, this.service.install(state, installationId, onboardingRequest(request, response))));
    }

    @Post("webhook/:flowId")
    @AnonymousAuth("external")
    @HttpCode(200)
    async webhook(@Param("flowId") flowId: string, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
        return ResultData.ok(await callbackResponse(response, this.service.webhook(flowId, request.body, request.headers, onboardingRequest(request, response))));
    }
}

function protect(response: Response): void {
    response.setHeader("Cache-Control", "no-store, max-age=0");
    response.setHeader("Pragma", "no-cache");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("X-Content-Type-Options", "nosniff");
}
