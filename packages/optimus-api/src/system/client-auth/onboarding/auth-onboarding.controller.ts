import { PermResource } from "../../../shared/decorators/perm.decorator";
import { Body, Controller, Delete, Get, HttpCode, Logger, Param, Post, Query, Req, Res } from "@nestjs/common";
import { Response } from "express";
import { ConfigService } from "@nestjs/config";
import { randomBytes } from "crypto";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { RequireSuperAdmin } from "../../../shared/decorators/super-admin.decorator";
import { ResultData } from "../../../shared/utils/result";
import { ApplyManagedOnboardingDto, ApplyOnboardingDto, CreateManualOnboardingDto } from "./dto/auth-onboarding.dto";
import { ManagedDiscoveryDto, CreateAuthIntegrationDto, ConfigureAuthIntegrationDto, SetAuthIntegrationStatusDto, ImportAuthMethodDto, CreateAuthSourceDto, ConfigureAuthSourceDto } from "./auth-managed-discovery.dto";
import { AuthOnboardingService } from "./auth-onboarding.service";
import { AuthManagedDiscoveryService } from "./auth-managed-discovery.service";
import { SupabaseManagementOAuthService } from "./supabase-management-oauth.service";
import { AllowAnonymous } from "../../../shared/decorators/allow-anonymous.decorator";
import { ProviderSettingsService } from "./provider-settings.service";
import { ProviderSettingsChange } from "@optimus/auth-provider-contract";

const MANAGEMENT_COOKIE = "optimusManagementOAuth";
const MANAGEMENT_COOKIE_PATH = "/api/auth/onboarding/oauth/supabase";

@ApiTags("Auth Provider Onboarding")
@ApiBearerAuth()
@RequireSuperAdmin()
@PermResource("platform:auth")
@Controller("auth/onboarding")
export class AuthOnboardingController {
    constructor(private readonly onboarding: AuthOnboardingService, private readonly managed: AuthManagedDiscoveryService,
        private readonly supabaseOAuth: SupabaseManagementOAuthService, private readonly config: ConfigService, private readonly settings: ProviderSettingsService) {}

    @Get("integrations/:key/management/settings")
    async readSettings(@Param("key") key: string, @Req() req: any): Promise<ResultData> { return ResultData.ok(await this.settings.read(key, String(req.user?.id || ""))); }

    @Post("integrations/:key/management/preview")
    @HttpCode(200)
    async previewSettings(@Param("key") key: string, @Body() body: ProviderSettingsChange, @Req() req: any): Promise<ResultData> { return ResultData.ok(await this.settings.preview(key, body, String(req.user?.id || ""))); }

    @Post("integrations/:key/management/update")
    @HttpCode(200)
    async updateSettings(@Param("key") key: string, @Body() body: ProviderSettingsChange, @Req() req: any): Promise<ResultData> { return ResultData.ok(await this.settings.update(key, body, String(req.user?.id || ""))); }

    @Post("oauth/supabase/start")
    @HttpCode(200)
    @ApiOperation({ summary: "开始 Supabase Management OAuth 授权" })
    async startSupabaseOAuth(@Body() body: { integrationKey?: string }, @Req() req: any, @Res({ passthrough: true }) response: Response): Promise<ResultData> {
        const nonce = randomBytes(32).toString("base64url");
        const result = await this.supabaseOAuth.begin(String(req.user?.id ?? ""), nonce, body?.integrationKey);
        response.setHeader("Cache-Control", "no-store");
        response.cookie(MANAGEMENT_COOKIE, nonce, { httpOnly: true, sameSite: "lax", secure: this.config.get("NODE_ENV") === "production",
            path: MANAGEMENT_COOKIE_PATH, maxAge: 10 * 60_000 });
        return ResultData.ok(result);
    }

    @Get("oauth/supabase/projects")
    @ApiOperation({ summary: "读取 Supabase OAuth 授权后的 Project 列表" })
    async supabaseOAuthProjects(@Query("flowId") flowId: string, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.supabaseOAuth.listProjects(String(req.user?.id ?? ""), flowId));
    }

    @Post("oauth/supabase/select-project")
    @ApiOperation({ summary: "选择 OAuth 授权后的 Supabase Project 并生成发现计划" })
    async selectSupabaseProject(@Body() body: { flowId: string; projectRef: string; displayName: string; realmKey?: string; isDefault?: boolean }, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.supabaseOAuth.selectProject({ ...body, actorId: String(req.user?.id ?? "") }));
    }

    @Get("catalog")
    @ApiOperation({ summary: "列出可用 Provider onboarding catalog" })
    catalog(): ResultData {
        return ResultData.ok(this.onboarding.listCatalog());
    }

    @Post("sources")
    async createSource(@Body() dto: CreateAuthSourceDto,@Req() req:any):Promise<ResultData> {
        return ResultData.ok(await this.managed.createSource(dto,String(req.user?.id??"")));
    }
    @Post("sources/:sourceType/:sourceKey/configuration")
    async configureSource(@Param("sourceType") type:string,@Param("sourceKey") key:string,@Body() dto:ConfigureAuthSourceDto,@Req() req:any):Promise<ResultData> {
        return ResultData.ok(await this.managed.configureSource(type,key,dto,String(req.user?.id??"")));
    }
    @Get("sources/:sourceType/:sourceKey/checks")
    async sourceChecks(@Param("sourceType") type:string,@Param("sourceKey") key:string):Promise<ResultData> {
        return ResultData.ok(await this.managed.checkRecords(type,key));
    }

    @Get("integrations")
    @ApiOperation({ summary: "读取 Provider Integration 健康状态" })
    async integrations(): Promise<ResultData> {
        return ResultData.ok(await this.managed.listIntegrations());
    }

    @Post("connections/:connectionKey/check")
    async checkConnection(@Param("connectionKey") key: string): Promise<ResultData> { return ResultData.ok(await this.managed.checkConnection(key)); }

    @Post("integrations")
    async createIntegration(@Body() dto: CreateAuthIntegrationDto, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.managed.createIntegration(dto, String(req.user?.id ?? "")));
    }
    @Post("integrations/:integrationKey/configuration")
    async configureIntegration(@Param("integrationKey") key: string, @Body() dto: ConfigureAuthIntegrationDto, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.managed.configureIntegration(key, dto, String(req.user?.id ?? "")));
    }
    @Post("integrations/:integrationKey/status")
    async integrationStatus(@Param("integrationKey") key: string, @Body() dto: SetAuthIntegrationStatusDto, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.managed.setIntegrationStatus(key, dto.enabled, dto.sessionAction, String(req.user?.id ?? "")));
    }
    @Delete("integrations/:integrationKey")
    @ApiOperation({ summary: "删除没有关联用户的本地供应商来源与登录配置" })
    async deleteIntegration(@Param("integrationKey") key: string, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.managed.deleteIntegration(key, String(req.user?.id ?? "")));
    }
    @Get("integrations/:integrationKey/methods")
    async methods(@Param("integrationKey") key: string): Promise<ResultData> { return ResultData.ok(await this.managed.methodDirectory(key)); }
    @Post("integrations/:integrationKey/methods/:methodKey/import")
    async importMethod(@Param("integrationKey") key: string, @Param("methodKey") method: string, @Body() dto: ImportAuthMethodDto, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.managed.importMethod(key, method, dto, String(req.user?.id ?? "")));
    }

    @Post("manual/plan")
    @ApiOperation({ summary: "创建手动 Provider onboarding 预览计划" })
    async manualPlan(@Body() dto: CreateManualOnboardingDto, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.onboarding.createManualPlan({ ...dto, values: dto.input, actorId: String(req.user?.id ?? "") }));
    }

    @Post("manual/apply")
    @ApiOperation({ summary: "确认并应用手动 Provider onboarding 计划" })
    async manualApply(@Body() dto: ApplyOnboardingDto, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.onboarding.applyManual({ ...dto, values: dto.input, planVersion: Number(dto.planVersion), actorId: String(req.user?.id ?? "") } as any));
    }

    @Post("managed/discover")
    @ApiOperation({ summary: "使用受限管理凭据执行 Provider 只读发现并生成 Plan" })
    async managedDiscover(@Body() dto: ManagedDiscoveryDto, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.managed.discover({ ...dto, actorId: String(req.user?.id ?? "") }));
    }

    @Post("managed/apply")
    @ApiOperation({ summary: "确认并应用托管 discovery 计划" })
    async managedApply(@Body() dto: ApplyManagedOnboardingDto, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.managed.apply({ ...dto, planVersion: Number(dto.planVersion), actorId: String(req.user?.id ?? "") }));
    }

    @Post("integrations/:integrationKey/rediscover")
    @ApiOperation({ summary: "重新发现 Provider Integration" })
    async rediscover(@Param("integrationKey") integrationKey: string, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.managed.rediscover(integrationKey, String(req.user?.id ?? "")));
    }

    @Get("runs/:runId")
    @ApiOperation({ summary: "读取 onboarding run 状态与当前计划" })
    async getRun(@Param("runId") runId: string): Promise<ResultData> {
        return ResultData.ok(await this.onboarding.getRun(runId));
    }

    @Post("runs/:runId/cancel")
    @ApiOperation({ summary: "取消 onboarding run" })
    async cancel(@Param("runId") runId: string, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.onboarding.cancel(runId, String(req.user?.id ?? "")));
    }
}

/** Browser redirects have no administrator Bearer header. State + HttpOnly
 * browser binding identify the initiating administrator; service rechecks role. */
@ApiTags("Auth Provider Onboarding")
@Controller("auth/onboarding/oauth/supabase")
export class SupabaseManagementOAuthCallbackController {
    private readonly logger = new Logger(SupabaseManagementOAuthCallbackController.name);
    constructor(private readonly oauth: SupabaseManagementOAuthService, private readonly config: ConfigService) {}

    @Get("callback")
    @AllowAnonymous("external")
    async callback(@Req() req: any, @Res() response: Response): Promise<void> {
        response.setHeader("Cache-Control", "no-store");
        response.setHeader("Referrer-Policy", "no-referrer");
        const origin = this.config.get<string>("AUTH_ADMIN_ORIGIN") || this.config.get<string>("OPTIMUS_UI_BASE_URL") ||
            (this.config.get("NODE_ENV") !== "production" ? "http://localhost:8082" : null);
        if (!origin) throw new Error("Auth administrator origin is not configured");
        const target = new URL(origin);
        try {
            if (typeof req.query.error === "string") throw new Error("authorization_cancelled");
            const result = await this.oauth.complete(req.cookies?.[MANAGEMENT_COOKIE], req.query.state, req.query.code);
            target.hash = "/auth-console?supabase_oauth_flow=" + encodeURIComponent(result.flowId);
        } catch (error) {
            const reason = req.query.error ? "authorization_cancelled" : oauthCallbackReason(error);
            this.logger.warn("Supabase management callback: " + reason);
            target.hash = "/auth-console?supabase_oauth_error=" + reason;
        }
        response.clearCookie(MANAGEMENT_COOKIE, { httpOnly: true, sameSite: "lax", secure: this.config.get("NODE_ENV") === "production", path: MANAGEMENT_COOKIE_PATH });
        response.redirect(target.toString());
    }
}

function oauthCallbackReason(error: unknown): string {
    const reasons = {
        "Supabase OAuth token exchange failed": "oauth_token_exchange_failed",
        "Supabase project list request failed": "oauth_project_list_failed",
        "Supabase source project is not authorized by the new grant": "oauth_project_not_authorized",
        "Supabase OAuth browser binding is missing": "oauth_state_invalid",
        "Supabase OAuth browser state is missing or expired": "oauth_state_invalid",
        "Supabase OAuth state is missing or expired": "oauth_state_invalid",
    };
    return error instanceof Error && Object.prototype.hasOwnProperty.call(reasons, error.message) ? reasons[error.message] : "oauth_failed";
}
