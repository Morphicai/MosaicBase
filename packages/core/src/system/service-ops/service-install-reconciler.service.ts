import { Injectable, Logger } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { ServiceRegistryEntity } from "./service-registry.entity";
import { installFingerprint } from "./manifest/manifest.parser";

/** 安装端点的固定路径。**约定优于配置**：不允许子应用自定义（Requirement 3.4） */
const INSTALL_PATH = "/.well-known/mosaic-install";
const INSTALL_TIMEOUT_MS = 3_000;

export type InstallStatus = "not_declared" | "pending" | "in_progress" | "installed" | "failed";

export interface ReconcileOutcome {
    key: string;
    status: InstallStatus;
    /** true = 本轮真的发起了网络调用；false = 跳过（未声明/指纹相等/in_progress） */
    triggered: boolean;
}

/**
 * Install_Reconciler：根据 `row.manifest.install` 与 `row.installFingerprint`
 * 的差异，决定是否调用子应用的安装端点。
 *
 * **不自带定时器**（不实现 `OnApplicationBootstrap`，不用 `@Interval`）——
 * 被 `ServiceManifestService.fetchAll()`/Discovery_Anchor 的同步快路径协作
 * 调用（Architecture 决策 3）。理由：`Desired_Install_State` 来自最新一次
 * manifest 拉取落库的内容，如果 reconciler 独立跑一套定时器，会出现
 * "这一轮 manifest 还没拉到，reconciler 已经拿着上一轮的 row.manifest 判断"
 * 的滞后窗口，且两套定时器各自 60 秒、相位不同步，排查时无法确定"这次没
 * 触发安装是因为指纹真没变，还是因为两个定时器错峰了"。协作调用把这层
 * 不确定性去掉：一次 fetchOne() 落库完成后，row 在内存里已经是最新的，
 * reconcileOne(row) 拿到的必然是本轮刚落库的 manifest。
 */
@Injectable()
export class ServiceInstallReconcilerService {
    private readonly logger = new Logger(ServiceInstallReconcilerService.name);

    constructor(
        @InjectRepository(ServiceRegistryEntity)
        private readonly repo: Repository<ServiceRegistryEntity>,
    ) {}

    /**
     * 被 `ServiceManifestService.fetchAll()`/Discovery_Anchor 的同步快路径
     * 调用，不自带定时器。
     *
     * `row` 必须是刚完成 manifest 拉取（或本来就 unchanged）之后的最新内存
     * 对象——调用方负责保证这一点，本方法不重新查库，减少一次不必要的往返，
     * 也避免"查到的 row 与调用方判断用的 row 不是同一份数据"的竞态。
     */
    async reconcileOne(row: ServiceRegistryEntity, opts?: { force?: boolean }): Promise<ReconcileOutcome> {
        const declared = (row.manifest ?? {}) as Record<string, unknown>;
        const desiredFp = installFingerprint(declared);
        const force = opts?.force === true;

        // Requirement 1.3:未声明或 required=false → 跳过,不产生任何调用/写入。
        // 但如果当前 installStatus 不是 not_declared(比如子应用撤回了 install
        // 声明),仍需要把状态归位——这不算"产生安装相关的调用",只是状态归零。
        // force 对这一分支不生效:强制重装一个根本没声明 install 的服务没有意义。
        if (desiredFp === null) {
            if (row.installStatus !== "not_declared" || row.installError || row.installFailedAt) {
                await this.repo.update({ key: row.key }, { installStatus: "not_declared", installError: null, installFailedAt: null });
            }
            return { key: row.key, status: "not_declared", triggered: false };
        }

        // Requirement 2.2:in_progress 时跳过,防止 60s 节拍内重复触发。
        // force 对这一分支也不生效:已经在飞的调用不该被第二次调用打断。
        if (row.installStatus === "in_progress") {
            return { key: row.key, status: "in_progress", triggered: false };
        }

        // Requirement 3.2:指纹相等,reconcile loop 核心特性——零成本跳过。
        // 手动重装(force=true)只在上次失败时才有意义地绕开这条短路——
        // 已安装成功的服务指纹没变就没有"重装"的必要,维持零成本跳过语义。
        if (desiredFp === row.installFingerprint && !(force && row.installStatus === "failed")) {
            return { key: row.key, status: row.installStatus, triggered: false };
        }

        // 指纹不等:首次接入(installFingerprint 为 null)或子应用升级后声明变化。
        // 先落 in_progress 再发请求——这一步必须在网络调用之前完成并等待写入成功,
        // 否则并发的下一轮判断可能读到旧状态,与决策的并发保护目的矛盾
        await this.repo.update({ key: row.key }, { installStatus: "in_progress" });

        const outcome = await this.callInstallEndpoint(row.baseUrl);
        if (outcome.ok) {
            await this.repo.update(
                { key: row.key },
                {
                    installStatus: "installed",
                    installFingerprint: desiredFp,
                    installedAt: new Date(),
                    installFailedAt: null,
                    installError: null,
                },
            );
            return { key: row.key, status: "installed", triggered: true };
        }

        // 本项目关了 strictNullChecks，可辨识联合不会按 `.ok` 窄化，所以显式取出
        // 失败分支（与 manifest.parser.ts 的 ParseResult 同样的处理方式）
        const failed = outcome as { ok: false; error: string };
        // Requirement 2.3:失败不清空上一次成功的 installFingerprint/installedAt
        await this.repo.update(
            { key: row.key },
            { installStatus: "failed", installFailedAt: new Date(), installError: failed.error },
        );
        return { key: row.key, status: "failed", triggered: true };
    }

    /**
     * 调用子应用的安装端点。
     *
     * Requirement 3.4:固定路径,不允许子应用自定义。
     * Requirement 4.1:匿名 POST,不带任何凭据头。
     * Requirement 4.3:2xx 成功,其余(含超时/网络异常)失败——分类只看状态码
     * 范围,不解析响应体(子应用的幂等实现细节不属于本协议)。
     * Requirement 3.5:不做指数退避/额外重试,失败即返回,留给下一轮 60s 节拍。
     */
    private async callInstallEndpoint(baseUrl: string): Promise<{ ok: true } | { ok: false; error: string }> {
        const url = `${baseUrl.replace(/\/$/, "")}${INSTALL_PATH}`;
        try {
            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), INSTALL_TIMEOUT_MS);
            try {
                const res = await fetch(url, { method: "POST", signal: ctrl.signal });
                if (res.ok) return { ok: true };
                return { ok: false, error: `HTTP ${res.status}` };
            } finally {
                clearTimeout(timer);
            }
        } catch (e: any) {
            const msg = e?.name === "AbortError" ? `超时(${INSTALL_TIMEOUT_MS}ms)` : String(e?.message ?? e);
            return { ok: false, error: msg };
        }
    }
}
