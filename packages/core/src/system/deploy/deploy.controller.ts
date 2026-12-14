import { BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, Req } from "@nestjs/common";
import { IsArray, IsBoolean, IsObject, IsOptional, IsString, IsUUID, Matches, MaxLength } from "class-validator";
import { AllowNoPerm, Perm, PermResource } from "../../shared/decorators/perm.decorator";
import { ResultData } from "../../shared/utils/result";
import { DeployTargetService } from "./targets/deploy-target.service";
import { CodeSourceService } from "./codesource/code-source.service";
import { AppRegistrationService } from "./apps/app-registration.service";
import { DeploymentOrchestrationService } from "./orchestration/deployment-orchestration.service";
import { DeployIntegrationService } from "./orchestration/integration-gate.service";
import { DeployHealthService } from "./health/deploy-health.service";
import { RepositoryGrantsService } from "./repositories/repository-grants.service";

class CreateTargetDto {
    @IsString() @Matches(/^[a-z0-9][a-z0-9-]{0,62}$/) name: string;
    @IsString() @Matches(/^[a-z0-9][a-z0-9-]{0,62}$/) driverKey: string;
    @IsString() @MaxLength(255) baseUrl: string;
    /** write-only:落密钥管理后不回显。 */
    @IsString() credentialToken: string;
    @IsOptional() @IsObject() driverConfig?: Record<string, unknown>;
    @IsOptional() @IsBoolean() cloudConfirmed?: boolean;
}
class RotateTokenDto {
    @IsString() credentialToken: string;
}
class RenameTargetDto {
    @IsString() @Matches(/^[a-z0-9][a-z0-9-]{0,62}$/) name: string;
}
class DisplayNameDto {
    /** 传 null 恢复跟随声明。 */
    @IsOptional() @IsString() @MaxLength(1024) displayName?: string | null;
}
class CreateCodeSourceDto {
    @IsString() @Matches(/^[a-z0-9][a-z0-9-]{0,62}$/) name: string;
    @IsString() kind: string;
    @IsOptional() @IsObject() config?: Record<string, unknown>;
    @IsOptional() @IsObject() credential?: Record<string, string>;
}
class UpdateCodeSourceDto {
    @IsOptional() @IsString() @Matches(/^[a-z0-9][a-z0-9-]{0,62}$/) name?: string;
    @IsOptional() @IsString() @MaxLength(255) address?: string;
}
class IssueDeployKeyDto {
    @IsString() @Matches(/^[a-z0-9][a-z0-9-]{0,62}$/) label: string;
}
class PrepareForgeRepoDto {
    @IsString() @MaxLength(255) repoRef: string;
    /** authorized_keys 行格式的 Deploy Key 公钥(可选;不传只建仓)。 */
    @IsOptional() @IsString() @MaxLength(8192) deployKeyPublic?: string;
    @IsOptional() @IsString() @MaxLength(128) deployKeyTitle?: string;
    @IsOptional() @IsString() @MaxLength(255) webhookUrl?: string;
    /** write-only:落密钥管理后不回显。 */
    @IsOptional() @IsString() @MaxLength(255) webhookSecret?: string;
}
class ManifestDto {
    @IsString() manifestYaml: string;
}
class RegisterAppDto extends ManifestDto {
    @IsString() codeSourceId: string;
    @IsOptional() @IsString() @MaxLength(255) repoRef?: string;
    @IsOptional() @IsString() @Matches(/^[a-z0-9][a-z0-9-]{0,62}$/) serviceScope?: string;
    @IsOptional() @IsString() deployKeyRef?: string;
    @IsOptional() @IsString() deployKeyPublic?: string;
}
class ManifestSyncDto {
    @IsString() @Matches(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/) expectedCommitSha: string;
    @IsString() @Matches(/^[a-f0-9]{64}$/) expectedManifestDigest: string;
}
class RepositoryPreviewDto {
    @IsUUID() repositoryId: string;
    @IsString() @Matches(/^[^\s\x00-\x1f\x7f]{1,255}$/) branch: string;
}
class RegisterFromRepositoryDto extends RepositoryPreviewDto {
    @IsString() @Matches(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/) expectedCommitSha: string;
}
class EnvOverridesDto {
    @IsString() @Matches(/^[a-z0-9][a-z0-9-]{0,63}$/) env: string;
    @IsObject() overrides: Record<string, string>;
}
class SecretEnvDto {
    @IsString() @Matches(/^[a-z0-9][a-z0-9-]{0,63}$/) envName: string;
    @IsString() @Matches(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/) key: string;
    @IsString() value: string;
}
class TriggerDeployDto {
    @IsString() @Matches(/^[a-z0-9][a-z0-9-]{0,63}$/) envName: string;
    @IsString() targetId: string;
    @IsOptional() @IsBoolean() confirmVolumesRemoved?: boolean;
    @IsOptional() @IsString() @Matches(/^[a-f0-9]{64}$/) manifestDigest?: string;
    @IsOptional() @IsString() @Matches(/^[a-f0-9]{40}$/) expectedCommitSha?: string;
    @IsOptional() @IsUUID() clientCommandId?: string;
}
class IntegrationDecisionDto {
    @IsString() @Matches(/^[a-z0-9][a-z0-9-]{0,63}$/) envName: string;
    @IsString() @Matches(/^[1-9][0-9]{0,19}$/) deploymentId: string;
}

/**
 * 部署控制面 HTTP 面(管理端 BFF 消费)。
 *
 * 管理操作类级 PermResource("platform:deploy") 推导 read/write;
 * 部署触发路由挂 @AllowNoPerm——部署授权码 `deploy:{env}:{app}` 是按
 * 环境/应用动态的具体码(permission-codes 例外),无法静态声明,
 * 由编排服务经统一 matches() 判定,fail-closed。
 * 凭据一律 write-only:本控制器不存在 token/私钥回读路由。
 */
@Controller("system/deploy")
@PermResource("platform:deploy")
export class DeployController {
    constructor(
        private readonly targets: DeployTargetService,
        private readonly codeSources: CodeSourceService,
        private readonly apps: AppRegistrationService,
        private readonly orchestration: DeploymentOrchestrationService,
        private readonly gate: DeployIntegrationService,
        private readonly health: DeployHealthService,
        private readonly repositoryGrants: RepositoryGrantsService,
    ) {}

    // ── Target ──────────────────────────────────────────────────

    @Get("targets")
    async listTargets() {
        return ResultData.ok(await this.targets.list());
    }

    @Post("targets")
    async createTarget(@Req() req: any, @Body() dto: CreateTargetDto) {
        return ResultData.ok(await this.targets.create(req.user, {
            name: dto.name,
            driverKey: dto.driverKey,
            baseUrl: dto.baseUrl,
            credentialToken: dto.credentialToken,
            driverConfig: dto.driverConfig,
            cloudConfirmed: dto.cloudConfirmed,
        }));
    }

    @Post("targets/:id/rotate-token")
    async rotateToken(@Req() req: any, @Param("id") id: string, @Body() dto: RotateTokenDto) {
        return ResultData.ok(await this.targets.rotateToken(req.user, id, dto.credentialToken));
    }

    /** 改名:驱动、地址、项目和服务器属于目标身份,不提供原地修改。 */
    @Patch("targets/:id")
    async renameTarget(@Req() req: any, @Param("id") id: string, @Body() dto: RenameTargetDto) {
        return ResultData.ok(await this.targets.rename(req.user, id, dto.name));
    }

    @Post("targets/:id/probe")
    async probeTarget(@Param("id") id: string) {
        return ResultData.ok(await this.health.probeTarget(id));
    }

    @Post("targets/:id/disable")
    async disableTarget(@Req() req: any, @Param("id") id: string) {
        return ResultData.ok(await this.targets.disable(req.user, id));
    }

    @Post("targets/:id/enable")
    async enableTarget(@Req() req: any, @Param("id") id: string) {
        return ResultData.ok(await this.targets.enable(req.user, id));
    }

    @Delete("targets/:id")
    async removeTarget(@Req() req: any, @Param("id") id: string, @Query("teardown") teardown?: string) {
        return ResultData.ok(await this.targets.remove(req.user, id, teardown === "1" || teardown === "true"));
    }

    // ── 代码源 ─────────────────────────────────────────────────

    @Get("code-sources")
    async listCodeSources(@Req() req: any) {
        return ResultData.ok(await this.codeSources.list(req.user));
    }

    @Post("code-sources")
    async createCodeSource(@Req() req: any, @Body() dto: CreateCodeSourceDto) {
        return ResultData.ok(await this.codeSources.create(req.user, {
            name: dto.name,
            kind: dto.kind as never,
            config: dto.config,
            credential: dto.credential,
        }));
    }

    /** 签发 Deploy Key:私钥入密钥管理,公钥一次性返回(注册到代码宿主)。 */
    @Post("code-sources/deploy-keys")
    async issueDeployKey(@Req() req: any, @Body() dto: IssueDeployKeyDto) {
        return ResultData.ok(await this.codeSources.issueDeployKey(req.user, dto.label));
    }

    /** forge 仓库准备(任务 7.1):建仓 + Deploy Key 公钥注册 + 可选 webhook,幂等。 */
    @Post("code-sources/:id/prepare-repo")
    async prepareForgeRepo(@Req() req: any, @Param("id") id: string, @Body() dto: PrepareForgeRepoDto) {
        return ResultData.ok(await this.codeSources.prepareForgeRepo(req.user, id, {
            repoRef: dto.repoRef,
            deployKeyPublic: dto.deployKeyPublic,
            deployKeyTitle: dto.deployKeyTitle,
            webhookUrl: dto.webhookUrl,
            webhookSecret: dto.webhookSecret,
        }));
    }

    @Patch("code-sources/:id")
    async updateCodeSource(@Req() req: any, @Param("id") id: string, @Body() dto: UpdateCodeSourceDto) {
        return ResultData.ok(await this.codeSources.update(req.user, id, { name: dto.name, address: dto.address }));
    }

    @Delete("code-sources/:id")
    async removeCodeSource(@Req() req: any, @Param("id") id: string) {
        return ResultData.ok(await this.codeSources.remove(req.user, id));
    }

    // ── 应用注册 ───────────────────────────────────────────────

    @Get("apps")
    async listApps() {
        return ResultData.ok(await this.apps.list());
    }

    /** 注册预检:解析校验 + 域名全实例唯一性,不落库。 */
    @Post("apps/preview")
    async previewManifest(@Body() dto: ManifestDto) {
        const manifest = this.apps.parseAndValidate(dto.manifestYaml);
        const conflicts = await this.apps.domainConflicts(manifest);
        delete manifest.origins;
        return ResultData.ok({ manifest, domainConflicts: conflicts });
    }

    @Post("apps")
    async registerApp(@Req() req: any, @Body() dto: RegisterAppDto) {
        return ResultData.ok(await this.apps.register(req.user, {
            codeSourceId: dto.codeSourceId,
            repoRef: dto.repoRef,
            manifestYaml: dto.manifestYaml,
            serviceScope: dto.serviceScope,
            deployKeyRef: dto.deployKeyRef,
            deployKeyPublic: dto.deployKeyPublic,
        }));
    }

    @Post("apps/from-repository/preview")
    async previewFromRepository(@Req() req: any, @Body() dto: RepositoryPreviewDto) {
        const preview = await this.apps.previewFromRepository(req.user, dto.repositoryId, dto.branch);
        delete preview.manifest.origins;
        return ResultData.ok(preview);
    }

    @Post("apps/from-repository")
    async registerFromRepository(@Req() req: any, @Body() dto: RegisterFromRepositoryDto) {
        return ResultData.ok(await this.apps.registerFromRepository(req.user, dto.repositoryId, dto.branch, dto.expectedCommitSha));
    }

    @Get("apps/:id/pull-access")
    async pullAccess(@Req() req: any, @Param("id") id: string, @Query("targetId") targetId: string) {
        if (!/^[1-9][0-9]{0,19}$/.test(targetId)) throw new BadRequestException("INVALID_TARGET_ID");
        const app = await this.apps.get(id);
        await this.targets.get(targetId);
        return ResultData.ok(await this.repositoryGrants.accessStatus(req.user, app.codeSourceId, String(targetId)));
    }

    @Put("apps/:id/manifest")
    async syncManifest(@Req() req: any, @Param("id") id: string, @Body() dto: ManifestDto) {
        return ResultData.ok(await this.apps.syncManifest(req.user, id, dto.manifestYaml));
    }

    // 托管仓库应用按已确认的分支提交同步声明,与 MCP deploy_sync_application 使用同一服务方法。
    @Post("apps/:id/manifest/sync")
    async syncFromRepository(@Req() req: any, @Param("id") id: string, @Body() dto: ManifestSyncDto) {
        return ResultData.ok(await this.apps.syncFromRepository(req.user, id, dto.expectedCommitSha, dto.expectedManifestDigest));
    }

    @Patch("apps/:id/display-name")
    async updateDisplayName(@Req() req: any, @Param("id") id: string, @Body() dto: DisplayNameDto) {
        return ResultData.ok(await this.apps.updateDisplayName(req.user, id, dto.displayName ?? null));
    }

    @Post("apps/:id/env-overrides")
    async setEnvOverrides(@Req() req: any, @Param("id") id: string, @Body() dto: EnvOverridesDto) {
        return ResultData.ok(await this.apps.setEnvOverrides(req.user, id, dto.env, dto.overrides));
    }

    /** secret 态按环境填值(write-only)。 */
    @Post("apps/:id/secret-env")
    async setSecretEnv(@Req() req: any, @Param("id") id: string, @Body() dto: SecretEnvDto) {
        return ResultData.ok(await this.orchestration.setSecretEnvValue(req.user, id, dto.envName, dto.key, dto.value));
    }

    @Delete("apps/:id")
    async removeApp(@Req() req: any, @Param("id") id: string) {
        return ResultData.ok(await this.apps.remove(req.user, id));
    }

    // ── 部署触发与记录 ─────────────────────────────────────────

    /**
     * 触发部署:授权码 `deploy:{env}:{app}` 动态判定(编排服务,fail-closed)。
     * grant 减少 / volumes 删减需显式确认。
     */
    @Post("apps/:id/origin-preview")
    @Perm("platform:deploy:read")
    async previewOrigins(@Req() req: any, @Param("id") appId: string, @Body() dto: TriggerDeployDto) {
        return ResultData.ok(await this.orchestration.previewOrigins(req.user, {
            appId, envName: dto.envName, targetId: dto.targetId, manifestDigest: dto.manifestDigest,
        }));
    }

    @Post("apps/:id/deploy")
    @AllowNoPerm()
    async triggerDeploy(@Req() req: any, @Param("id") id: string, @Body() dto: TriggerDeployDto) {
        return ResultData.ok(await this.orchestration.triggerDeploy(req.user, {
            appId: id,
            envName: dto.envName,
            targetId: dto.targetId,
            confirmVolumesRemoved: dto.confirmVolumesRemoved,
            manifestDigest: dto.manifestDigest,
            expectedCommitSha: dto.expectedCommitSha,
            clientCommandId: dto.clientCommandId,
        }));
    }

    @Get("deployments")
    async listDeployments(@Req() req: any, @Query("appId") appId?: string) {
        return ResultData.ok(await this.orchestration.history(appId, req.user));
    }

    @Post("deployments/:id/refresh")
    async refreshDeployment(@Req() req: any, @Param("id") id: string) {
        return ResultData.ok(await this.orchestration.refreshForAdmin(req.user, id));
    }

    // ── 集成闸 ─────────────────────────────────────────────────

    @Get("apps/:id/integration")
    async listIntegration(@Req() req: any, @Param("id") id: string) {
        const app = await this.apps.get(id);
        const rows = await this.gate.listForApp(app.appId);
        return ResultData.ok(await this.orchestration.integrationViewsForAdmin(req.user, app, rows.map(row => this.gate.view(row, JSON.parse(app.manifestJson)))));
    }

    @Post("apps/:id/integration/approve")
    @Perm("platform:deploy:approve")
    async approveIntegration(@Req() req: any, @Param("id") id: string, @Body() dto: IntegrationDecisionDto) {
        const app = await this.apps.get(id);
        const view = await this.gate.approve(req.user, app, dto.envName, dto.deploymentId);
        const [visible] = await this.orchestration.integrationViewsForAdmin(req.user, app, [view]);
        return ResultData.ok(visible);
    }

    @Post("apps/:id/integration/reject")
    @Perm("platform:deploy:approve")
    async rejectIntegration(@Req() req: any, @Param("id") id: string, @Body() dto: IntegrationDecisionDto) {
        const app = await this.apps.get(id);
        const view = await this.gate.reject(req.user, app, dto.envName, dto.deploymentId);
        const [visible] = await this.orchestration.integrationViewsForAdmin(req.user, app, [view]);
        return ResultData.ok(visible);
    }

    // ── 健康 ───────────────────────────────────────────────────

    @Get("health/overview")
    async healthOverview() {
        return ResultData.ok(await this.health.overview());
    }

    @Post("health/probe")
    async probeAll() {
        return ResultData.ok(await this.health.probeAll());
    }
}
