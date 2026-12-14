import { Inject, Injectable, Optional } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { DeploymentEntity } from "../entities/deployment.entity";
import {
    DeployHandle, DeploySupplierDriver, RuntimeState, StatusRead, SupplierTargetConfig,
} from "../contract/supplier-contract";

/**
 * 状态投影服务(设计 D3,openspec deployment-orchestration)。
 *
 * 供应商是状态唯一事实源;本服务只维护带时间戳的轮询投影:
 * - 成功读取 → 落归一化状态 + checkedAt,清 stale;
 * - 供应商失联 → 标 stale 并保留「最后已知状态」,绝不改写为 healthy,告警 SUPPLIER_UNREACHABLE;
 * - 轮询超时 → 投影转 unknown 且清 deploying(不允许卡在 deploying),告警 PROJECTION_TIMEOUT。
 *
 * 此处只记录状态并返回降级原因，通知扩展边界见设计 D9。
 * stopped/sleeping 是静默态而非失败(isQuiescent),不产生告警。
 */

/** 告警触发器全集(D9:仅失联与投影超时)。 */
export type ProjectionAlert = "SUPPLIER_UNREACHABLE" | "PROJECTION_TIMEOUT";

export interface ProjectionOutcome {
    record: DeploymentEntity;
    alert: ProjectionAlert | null;
    /** 本次是否读到了供应商状态(失败路径为 false)。 */
    fresh: boolean;
}

export interface ProjectionOptions {
    /** 单次轮询预算(毫秒),超时即转 unknown。 */
    pollTimeoutMs?: number;
}

const DEFAULT_POLL_TIMEOUT_MS = 10_000;

@Injectable()
export class DeploymentProjectionService {
    private readonly pollTimeoutMs: number;

    constructor(
        @InjectRepository(DeploymentEntity)
        private readonly deployments: Repository<DeploymentEntity>,
        @Optional() @Inject("DEPLOY_PROJECTION_OPTIONS")
        options?: ProjectionOptions,
    ) {
        this.pollTimeoutMs = options?.pollTimeoutMs ?? DEFAULT_POLL_TIMEOUT_MS;
    }

    /**
     * 对一条部署投影执行一次轮询并持久化结果。
     * 失败路径不抛错——失联与超时是投影的常态输入,以告警信号表达。
     */
    async pollOnce(
        deployment: DeploymentEntity,
        driver: DeploySupplierDriver,
        target: SupplierTargetConfig,
        handle: DeployHandle,
    ): Promise<ProjectionOutcome> {
        let read: StatusRead | null = null;
        let alert: ProjectionAlert | null = null;

        try {
            read = await this.readWithTimeout(driver, target, handle);
        } catch (err) {
            alert = err instanceof ProjectionTimeoutError ? "PROJECTION_TIMEOUT" : "SUPPLIER_UNREACHABLE";
        }

        if (read) {
            // 成功:落新鲜状态。stopped≠failed 由 RuntimeState 语义保证,
            // 原始词留审计,不做失败归类。
            deployment.state = read.state;
            deployment.stateRaw = read.rawState ?? null;
            deployment.checkedAt = read.checkedAt;
            deployment.isStale = false;
        } else if (alert === "PROJECTION_TIMEOUT") {
            // 超时:不悬停 deploying,投影转 unknown。
            deployment.state = "unknown" satisfies RuntimeState;
            deployment.stateRaw = null;
            deployment.isStale = false;
            deployment.isDeploying = false;
        } else {
            // 失联:保留最后已知状态(含 checkedAt),只标 stale。
            deployment.isStale = true;
        }

        await this.deployments.update(deployment.deploymentId, {
            state: deployment.state, stateRaw: deployment.stateRaw, checkedAt: deployment.checkedAt,
            isStale: deployment.isStale, isDeploying: deployment.isDeploying,
        });
        return { record: deployment, alert, fresh: read !== null };
    }

    private readWithTimeout(
        driver: DeploySupplierDriver,
        target: SupplierTargetConfig,
        handle: DeployHandle,
    ): Promise<StatusRead> {
        return new Promise<StatusRead>((resolve, reject) => {
            const timer = setTimeout(() => reject(new ProjectionTimeoutError()), this.pollTimeoutMs);
            driver.readStatus(target, handle).then(
                (read) => { clearTimeout(timer); resolve(read); },
                (err) => { clearTimeout(timer); reject(err); },
            );
        });
    }
}

class ProjectionTimeoutError extends Error {
    constructor() {
        super("PROJECTION_TIMEOUT");
    }
}
