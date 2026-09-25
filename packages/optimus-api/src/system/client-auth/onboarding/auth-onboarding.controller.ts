import { Body, Controller, Get, Param, Post, Req } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { RequireSuperAdmin } from "../../../shared/decorators/super-admin.decorator";
import { ResultData } from "../../../shared/utils/result";
import { ApplyManagedOnboardingDto, ApplyOnboardingDto, CreateManualOnboardingDto } from "./dto/auth-onboarding.dto";
import { ManagedDiscoveryDto } from "./auth-managed-discovery.dto";
import { AuthOnboardingService } from "./auth-onboarding.service";
import { AuthManagedDiscoveryService } from "./auth-managed-discovery.service";

@ApiTags("Auth Provider Onboarding")
@ApiBearerAuth()
@RequireSuperAdmin()
@Controller("auth/onboarding")
export class AuthOnboardingController {
    constructor(private readonly onboarding: AuthOnboardingService, private readonly managed: AuthManagedDiscoveryService) {}

    @Get("catalog")
    @ApiOperation({ summary: "列出可用 Provider onboarding catalog" })
    catalog(): ResultData {
        return ResultData.ok(this.onboarding.listCatalog());
    }

    @Get("integrations")
    @ApiOperation({ summary: "读取 Provider Integration 健康状态" })
    async integrations(): Promise<ResultData> {
        return ResultData.ok(await this.managed.listIntegrations());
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
