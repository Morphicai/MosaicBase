import {
    BadRequestException,
    Body,
    Controller,
    Delete,
    Get,
    Header,
    NotFoundException,
    Param,
    Post,
    Put,
    Query,
    Req,
} from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Request } from "express";
import { AllowNoPerm, Perm } from "../../shared/decorators/perm.decorator";
import { ResultData } from "../../shared/utils/result";
import { ServiceManifestService } from "./manifest/service-manifest.service";
import { ServiceEventService } from "./service-event.service";
import { ServiceProbeService } from "./service-probe.service";
import { ReconcileOutcome, ServiceInstallReconcilerService } from "./service-install-reconciler.service";
import { ServiceEntry, ServiceRegistryService } from "./service-registry.service";
import { ServiceConfigurationBaseline } from "./service-configuration";
import { ApplicationOperationsService } from "./application-operations.service";

/**
 * 服务治理接入面。
 * 读(状态/事件流)是运维视角,门是 ServiceOps;
 * 写事件的门是 AgentConsole——当前唯一事件源就是 agent run,发起人必有这个码,
 * 不为发事件单造一个权限。将来有非 agent 的事件源再议。
 */
@ApiTags("服务治理")
@Controller("system")
export class ServiceOpsController {
    constructor(
        private readonly events: ServiceEventService,
        private readonly probe: ServiceProbeService,
        private readonly registry: ServiceRegistryService,
        private readonly manifests: ServiceManifestService,
        private readonly reconciler: ServiceInstallReconcilerService,
        private readonly applications: ApplicationOperationsService,
    ) {}

    // ---- 应用运维聚合:只读,按显式 appId 关系,不做 URL 推断 ----

    @Get("service-applications/:appId/operations")
    @Header("Cache-Control", "no-store")
    @Perm("platform:service:read")
    @ApiOperation({ summary: "按业务应用聚合入口/健康/manifest/install/Gateway/MF 选择(只读;加载维度无消费者证据时为未观测)" })
    async applicationOperations(@Param("appId") appId: string): Promise<ResultData> {
        return ResultData.ok(await this.applications.operations(appId));
    }

    @Post("service-applications/:appId/diagnose")
    @Header("Cache-Control", "no-store")
    @Perm("platform:service:read")
    @ApiOperation({ summary: "按应用对有界登记目标执行即时 health/manifest 检查(并发与总预算受限;不接受任意 URL,不执行业务写)" })
    async diagnoseApplication(@Param("appId") appId: string, @Body() body?: unknown): Promise<ResultData> {
        if (body != null && (typeof body !== "object" || Array.isArray(body) || Object.keys(body).length))
            throw new BadRequestException("SERVICE_DIAGNOSE_BODY_NOT_ALLOWED");
        return ResultData.ok(await this.applications.diagnose(appId));
    }

    // ---- 服务目录:唯一接入面。注意路由顺序,具名子路径要在 :key 参数路由之前 ----

    @Get("services/:key/impact")
    @Header("Cache-Control", "no-store")
    @Perm("platform:service:read")
    @ApiOperation({ summary: "单条目影响预览:显式关联应用与 Gateway 引用(静态投影,含 CAS 基线)" })
    async serviceImpact(@Param("key") key: string): Promise<ResultData> {
        return ResultData.ok(await this.applications.serviceImpact(key));
    }

    @Get("services")
    @Perm("platform:service:read")
    @ApiOperation({ summary: "完整服务目录(治理视角)" })
    async listServices(): Promise<ResultData> {
        return ResultData.ok(await this.registry.list());
    }

    @Post("services/discover")
    @Perm("platform:service:write")
    @ApiOperation({ summary: "最小接入(Discovery_Anchor):仅需 key+baseUrl,同步拉取 manifest 并触发安装判断" })
    async discover(@Body() body: { key: string; baseUrl: string }, @Req() req: Request): Promise<ResultData> {
        const row = await this.registry.registerDiscoveryAnchor(body.key, body.baseUrl, this.by(req));
        // Requirement 5.2:同步执行一次拉取,不等 60s 节拍
        const manifestOutcome = await this.manifests.fetchOne(row);
        let installOutcome: ReconcileOutcome | null = null;
        if (manifestOutcome.kind === "applied" || manifestOutcome.kind === "unchanged") {
            const fresh = await this.registry.getRawByKey(body.key); // 拉取后的最新行
            if (fresh) installOutcome = await this.reconciler.reconcileOne(fresh);
        }
        // Requirement 5.4:组合结果,manifest 与 install 两部分都要有,
        // 不因其中一项缺失就误判另一项已完成
        return ResultData.ok({
            key: body.key,
            manifest: {
                kind: manifestOutcome.kind,
                ...("reason" in manifestOutcome ? { reason: (manifestOutcome as any).reason } : {}),
                ...("error" in manifestOutcome ? { error: (manifestOutcome as any).error } : {}),
            },
            install: installOutcome ?? { status: "not_declared", triggered: false },
        });
    }

    @Post("services/:key/install/retry")
    @Perm("platform:service:write")
    @ApiOperation({ summary: "手动立即重装:仅在上次安装失败(installStatus=failed)时生效,绕开指纹短路,不等 60s 节拍" })
    async retryInstall(@Param("key") key: string): Promise<ResultData> {
        const row = await this.registry.getRawByKey(key);
        if (!row) throw new NotFoundException(`服务不存在: ${key}`);
        if (row.installStatus !== "failed") {
            throw new BadRequestException(`${key} 当前状态是 ${row.installStatus},不是 failed,不支持手动重装`);
        }
        const outcome = await this.reconciler.reconcileOne(row, { force: true });
        return ResultData.ok(outcome);
    }

    @Get("services/entries")
    @AllowNoPerm()
    @ApiOperation({ summary: "embed 入口条目(登录即可;前端据 permCode 过滤菜单,真正的门在子应用后端)" })
    async entries(): Promise<ResultData> {
        return ResultData.ok(await this.registry.listEmbedEntries());
    }

    @Get("services/tool-providers")
    @Perm("platform:agent:read")
    @ApiOperation({ summary: "Agent 工具提供方(最小披露:key/baseUrl/toolsPath)" })
    async toolProviders(): Promise<ResultData> {
        return ResultData.ok(await this.registry.listToolProviders());
    }

    @Post("services")
    @Perm("platform:service:write")
    @ApiOperation({ summary: "登记服务" })
    async register(@Body() body: { key?: string } & ServiceEntry, @Req() req: Request): Promise<ResultData> {
        const { key, ...entry } = body ?? {};
        return ResultData.ok(await this.registry.upsert(String(key ?? ""), entry as ServiceEntry, this.by(req), { expectedRevision: 0 }));
    }

    @Put("services/:key")
    @Perm("platform:service:write")
    @ApiOperation({ summary: "更新服务登记" })
    async updateService(@Param("key") key: string, @Body() body: ServiceEntry & ServiceConfigurationBaseline, @Req() req: Request): Promise<ResultData> {
        const { expectedRevision, expectedServiceId, ...entry } = body ?? {} as any;
        return ResultData.ok(await this.registry.upsert(key, entry as ServiceEntry, this.by(req), { expectedRevision, expectedServiceId }));
    }

    @Post("services/:key/gateway/rollback")
    @Perm("platform:service:write")
    @ApiOperation({ summary: "回滚服务 Gateway scope/target 到上一版本" })
    async rollbackGateway(@Param("key") key: string, @Body() baseline: ServiceConfigurationBaseline, @Req() req: Request): Promise<ResultData> {
        return ResultData.ok(await this.registry.rollbackGatewayConfig(key, this.by(req), baseline));
    }

    @Delete("services/:key")
    @Perm("platform:service:write")
    @ApiOperation({ summary: "下线服务登记" })
    async removeService(@Param("key") key: string, @Body() baseline: ServiceConfigurationBaseline, @Req() req: Request): Promise<ResultData> {
        await this.registry.remove(key, this.by(req), baseline);
        return ResultData.ok({ key });
    }

    private by(req: Request): string {
        return String((req as any).user?.account ?? "");
    }

    @Get("services/status")
    @Perm("platform:service:read")
    @ApiOperation({ summary: "注册服务的探测状态(内存态,15s 一轮)" })
    status(): ResultData {
        return ResultData.ok(this.probe.getStatus());
    }

    // 与 services/status 分两个口是有意的:一个服务可以 /health 200 得很健康,
    // 同时 manifest 拿不到——那是「活着但没自声明」,不是「挂了」。
    // 生命周期也不同:探测状态在内存 15s 一轮,manifest 在库里 60s 一轮
    @Get("services/manifests")
    @Perm("platform:service:read")
    @ApiOperation({ summary: "子应用自声明(manifest)的拉取状态(落库,60s 一轮)" })
    async manifestStatus(): Promise<ResultData> {
        return ResultData.ok(await this.manifests.listStatus());
    }

    @Post("services/:key/manifest/approve")
    @Perm("platform:service:write")
    @ApiOperation({ summary: "批准子应用 manifest 待裁决变更" })
    async approveManifest(@Param("key") key: string, @Body() baseline: ServiceConfigurationBaseline & { expectedFingerprint: string }): Promise<ResultData> {
        return ResultData.ok(await this.manifests.approvePending(key, baseline));
    }

    @Post("services/:key/manifest/reject")
    @Perm("platform:service:write")
    @ApiOperation({ summary: "拒绝子应用 manifest 待裁决变更" })
    async rejectManifest(@Param("key") key: string, @Body() baseline: ServiceConfigurationBaseline & { expectedFingerprint: string }): Promise<ResultData> {
        return ResultData.ok(await this.manifests.rejectPending(key, baseline));
    }

    @Get("events")
    @Perm("platform:service:read")
    @ApiOperation({ summary: "事件流:带 after 为游标消费(升序),否则最近 N 条(降序)" })
    async list(
        @Query("after") after?: string,
        @Query("type") type?: string,
        @Query("limit") limit?: string,
    ): Promise<ResultData> {
        const rows = await this.events.query({
            after: after !== undefined && after !== "" ? Number(after) : undefined,
            type: type || undefined,
            limit: limit ? Number(limit) : undefined,
        });
        return ResultData.ok(rows);
    }

    @Post("events")
    @Perm("platform:agent:write")
    @ApiOperation({ summary: "发布服务事件(outbox 写入)" })
    async emit(
        @Body() body: { source?: string; type?: string; payload?: unknown },
        @Req() req: Request,
    ): Promise<ResultData> {
        const by = String((req as any).user?.account ?? "");
        const saved = await this.events.emit(String(body?.source ?? ""), String(body?.type ?? ""), body?.payload, by);
        return ResultData.ok({ id: saved.id });
    }
}
