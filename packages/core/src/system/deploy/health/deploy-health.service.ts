import { Injectable, Logger } from "@nestjs/common";
import { Interval } from "@nestjs/schedule";
import { InjectRepository } from "@nestjs/typeorm";
import { In, Repository } from "typeorm";
import { DeployTargetEntity } from "../entities/deploy-target.entity";
import { DeploymentEntity } from "../entities/deployment.entity";
import { DeployableAppEntity } from "../entities/deployable-app.entity";
import { effectiveDisplayName } from "../apps/application-display-name";
import { DeployTargetService } from "../targets/deploy-target.service";
import { DeploymentOrchestrationService } from "../orchestration/deployment-orchestration.service";
import { OperationLogService } from "../../../shared/services/operation-log.service";
import { DeployHealthEvents } from "./deploy-health.events";

/**
 * 健康巡检与告警(设计 D3/D9,openspec deploy-target-management +
 * deployment-orchestration)。
 *
 * 失联 → 投影标 stale(最后已知状态+时间戳,绝不误报 healthy);
 * 探测恢复 → 重新读取应用状态，只有读到状态后才恢复正常展示。
 * 应用级运行告警以供应商通知为准,平台不重复建设。
 */

export interface ProbeSummary {
    targetId: string;
    name: string;
    ok: boolean;
    reason?: string;
}

@Injectable()
export class DeployHealthService {
    private readonly logger = new Logger(DeployHealthService.name);
    private backgroundRunning = false;
    private readonly probing = new Map<string, Promise<ProbeSummary>>();

    constructor(
        @InjectRepository(DeployTargetEntity)
        private readonly targets: Repository<DeployTargetEntity>,
        @InjectRepository(DeploymentEntity)
        private readonly deployments: Repository<DeploymentEntity>,
        @InjectRepository(DeployableAppEntity)
        private readonly apps: Repository<DeployableAppEntity>,
        private readonly targetService: DeployTargetService,
        private readonly events: DeployHealthEvents,
        private readonly operationLogs: OperationLogService,
        private readonly orchestration: DeploymentOrchestrationService,
    ) {}

    @Interval(60_000)
    async backgroundProbe(): Promise<void> {
        if (this.backgroundRunning) return;
        this.backgroundRunning = true;
        try {
            await this.probeAll();
        } catch {
            this.logger.warn("Could not complete scheduled Target checks");
        } finally {
            this.backgroundRunning = false;
        }
    }

    async probeAll(): Promise<ProbeSummary[]> {
        const rows = await this.targets.find({ order: { createdAt: "ASC" } });
        const summaries: ProbeSummary[] = [];
        for (const row of rows) summaries.push(await this.probeTarget(row.targetId));
        return summaries;
    }

    probeTarget(targetId: string): Promise<ProbeSummary> {
        const key = String(targetId);
        const existing = this.probing.get(key);
        if (existing) return existing;
        const running = this.checkTarget(key).finally(() => this.probing.delete(key));
        this.probing.set(key, running);
        return running;
    }

    private async checkTarget(targetId: string): Promise<ProbeSummary> {
        const row = await this.targetService.get(targetId);
        const result = await this.targetService.probe(targetId);
        const history = await this.deployments.find({ where: { targetId }, order: { deploymentId: "DESC" } });
        const latest = Array.from(new Map([
            ...latestDeployments(history),
            ...latestDeployments(history.filter(deployment => deployment.attemptPhase === "healthy")),
        ].map(deployment => [deployment.deploymentId, deployment])).values());
        if (!result.ok) {
            const unset = latest.filter((d) => !d.isStale).map((d) => d.deploymentId);
            if (unset.length) await this.deployments.update({ deploymentId: In(unset) }, { isStale: true });
            if (row.lastProbeOk) {
                this.events.publish({ type: "target.unreachable", targetId, observedAt: new Date().toISOString() });
            }
        } else {
            for (const deployment of latest) {
                if (deployment.activeKey) continue; // In-flight attempts are owned by the release poller.
                if (deployment.supplierAppId && ["healthy", "legacy"].includes(deployment.attemptPhase)) {
                    await this.orchestration.refreshSettledRuntime(deployment, row);
                } else if (deployment.isStale && ["failed", "cancelled"].includes(deployment.attemptPhase)) {
                    // A completed build result does not need a runtime read to remain valid.
                    await this.deployments.update({ deploymentId: deployment.deploymentId }, { isStale: false });
                }
            }
        }
        if (row.lastProbeOk !== result.ok) {
            await this.operationLogs.createLog({
                module: "deploy-health", action: "target-probe",
                description: `Probe ${row.name}: ${result.ok ? "ok" : (result.reason ?? "failed")}`,
                userId: "system",
                afterData: { target: row.name, ok: result.ok },
                status: result.ok ? "success" : "failed",
            });
        }
        return { targetId, name: row.name, ok: result.ok, reason: result.reason };
    }

    /**
     * 健康总览(Target + 应用投影聚合,stale/unknown 标记)。
     * 投影带时间戳;stale 行展示最后已知状态,不误报 healthy。
     */
    async overview() {
        const [targets, deployments, apps] = await Promise.all([
            this.targets.find({ order: { createdAt: "ASC" } }),
            this.deployments.find({ order: { deploymentId: "DESC" } }),
            this.apps.find(),
        ]);
        const appNames = new Map(apps.map(app => [app.appId, effectiveDisplayName(app, JSON.parse(app.manifestJson)).displayName]));
        const latest = latestDeployments(deployments);
        return {
            targets: targets.map((t) => ({
                targetId: t.targetId,
                name: t.name,
                driverKey: t.driverKey,
                baseUrl: t.baseUrl,
                state: t.state,
                lastProbeAt: t.lastProbeAt,
                lastProbeOk: t.lastProbeOk,
                deployments: latest.filter((d) => d.targetId === t.targetId).map((d) => ({
                    deploymentId: d.deploymentId,
                    appName: appNames.get(d.appId) ?? d.appId,
                    envName: d.envName,
                    state: d.state,
                    stateRaw: d.stateRaw,
                    checkedAt: d.checkedAt,
                    isStale: !t.lastProbeOk || d.isStale,
                    isDeploying: d.isDeploying,
                    resolvedUrl: d.resolvedUrl,
                })),
            })),
            generatedAt: new Date(),
        };
    }
}

function latestDeployments(rows: DeploymentEntity[]): DeploymentEntity[] {
    const latest = new Map<string, DeploymentEntity>();
    for (const row of rows) {
        const key = JSON.stringify([row.targetId, row.appId, row.envName]);
        if (!latest.has(key)) latest.set(key, row);
    }
    return [...latest.values()];
}
