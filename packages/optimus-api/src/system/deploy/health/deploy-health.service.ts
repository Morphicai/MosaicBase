import { Inject, Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { DeployTargetEntity } from "../entities/deploy-target.entity";
import { DeploymentEntity } from "../entities/deployment.entity";
import { DeployableAppEntity } from "../entities/deployable-app.entity";
import { DeployTargetService } from "../targets/deploy-target.service";
import { OperationLogService } from "../../../shared/services/operation-log.service";

/**
 * 健康巡检与告警(设计 D3/D9,openspec deploy-target-management +
 * deployment-orchestration)。
 *
 * 告警触发器只有两个:供应商失联、投影超时;通道复用 SMTP。
 * 失联 → 投影标 stale(最后已知状态+时间戳,绝不误报 healthy)+ 告警;
 * 探测恢复 → 清 stale,等下一轮投影刷新真实状态。
 * 应用级运行告警以供应商通知为准,平台不重复建设。
 */

export interface DeployAlertSender {
    send(input: { subject: string; text: string }): Promise<void>;
}

export interface ProbeSummary {
    targetId: string;
    name: string;
    ok: boolean;
    reason?: string;
    /** 本次是否发出失联告警(仅在 稳定→失联 翻转时发,避免轰炸)。 */
    alerted: boolean;
    /** 告警投递失败原因(如通道未配置)——未送达必须显式暴露。 */
    alertError?: string;
}

@Injectable()
export class DeployHealthService {
    constructor(
        @InjectRepository(DeployTargetEntity)
        private readonly targets: Repository<DeployTargetEntity>,
        @InjectRepository(DeploymentEntity)
        private readonly deployments: Repository<DeploymentEntity>,
        @InjectRepository(DeployableAppEntity)
        private readonly apps: Repository<DeployableAppEntity>,
        private readonly targetService: DeployTargetService,
        @Inject("DEPLOY_ALERT_SENDER")
        private readonly alertSender: DeployAlertSender,
        private readonly operationLogs: OperationLogService,
    ) {}

    /** 全部 Target 探活;失联标 stale + 告警(翻转时),恢复清 stale。 */
    async probeAll(): Promise<ProbeSummary[]> {
        const rows = await this.targets.find({ order: { createdAt: "ASC" } });
        const summaries: ProbeSummary[] = [];
        for (const row of rows) {
            const wasOk = row.lastProbeOk;
            const result = await this.targetService.probe(row.targetId);
            let alerted = false;
            let alertError: string | undefined;
            if (!result.ok) {
                // 失联:投影标 stale,展示「最后已知状态」,不改写 healthy。
                await this.deployments.update({ targetId: row.targetId }, { isStale: true });
                if (wasOk) {
                    try {
                        await this.alertSender.send({
                            subject: `[Mosaic Deploy] Target 失联:${row.name}`,
                            text: `Target ${row.name}(${row.baseUrl})探活失败:${result.reason ?? "UNKNOWN"}。\n\n`
                                + `其应用投影已标记 stale(最后已知状态 + 时间戳),对该 Target 的部署操作将明确报错。\n`
                                + `请检查供应商实例与网络后在管理端重新探活。`,
                        });
                        alerted = true;
                    } catch (error) {
                        alertError = error instanceof Error ? error.message : "ALERT_SEND_FAILED";
                    }
                }
            } else {
                await this.deployments.update({ targetId: row.targetId }, { isStale: false });
            }
            await this.operationLogs.createLog({
                module: "deploy-health", action: "target-probe",
                description: `Probe ${row.name}: ${result.ok ? "ok" : (result.reason ?? "failed")}`,
                userId: "system",
                afterData: { target: row.name, ok: result.ok, alerted },
                status: result.ok ? "success" : "failed",
            });
            summaries.push({ targetId: row.targetId, name: row.name, ok: result.ok, reason: result.reason, alerted, ...(alertError ? { alertError } : {}) });
        }
        return summaries;
    }

    /**
     * 健康总览(Target + 应用投影聚合,stale/unknown 标记)。
     * 投影带时间戳;stale 行展示最后已知状态,不误报 healthy。
     */
    async overview() {
        const [targets, deployments, apps] = await Promise.all([
            this.targets.find({ order: { createdAt: "ASC" } }),
            this.deployments.find({ order: { createdAt: "DESC" } }),
            this.apps.find(),
        ]);
        const appById = new Map(apps.map((a) => [a.appId, a]));
        return {
            targets: targets.map((t) => ({
                targetId: t.targetId,
                name: t.name,
                driverKey: t.driverKey,
                baseUrl: t.baseUrl,
                state: t.state,
                lastProbeAt: t.lastProbeAt,
                lastProbeOk: t.lastProbeOk,
                deployments: deployments.filter((d) => d.targetId === t.targetId).map((d) => ({
                    deploymentId: d.deploymentId,
                    appName: appById.get(d.appId)?.name ?? d.appId,
                    envName: d.envName,
                    state: d.state,
                    stateRaw: d.stateRaw,
                    checkedAt: d.checkedAt,
                    isStale: d.isStale,
                    isDeploying: d.isDeploying,
                    resolvedUrl: d.resolvedUrl,
                })),
            })),
            generatedAt: new Date(),
        };
    }
}
