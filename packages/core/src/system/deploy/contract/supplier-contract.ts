/**
 * 供应商责任契约(方案 v7 §8,openspec deploy-supplier-contract)。
 *
 * 契约分层:MUST 7 条 / SHOULD 4 条 / NEVER 3 条(NEVER 由架构保证,不在接口里)。
 * S 编号保留历史序号不连续;契约只做加法。
 *
 * 状态语义(S3):必须能区分「停止/休眠」与「失败」。无 scale-to-zero 语义的
 * 供应商(Coolify/Dokploy 实测均无)映射为永不 sleeping——这是语义要求,
 * 不是要求供应商有字面的 sleeping 词汇。
 */

/** 归一化运行状态。Driver 负责把供应商原始状态映射进来。 */
export type RuntimeState = "healthy" | "unhealthy" | "stopped" | "sleeping" | "failed" | "unknown";

/** 停止/休眠类:不算失败,不触发告警语义里的 unhealthy。 */
export function isQuiescent(state: RuntimeState): boolean {
    return state === "stopped" || state === "sleeping";
}

/** 供应商能力快照:SHOULD 条目逐条声明,控制面自适应;一致性套件实测背书。 */
export interface SupplierCapabilities {
    /** S7 env 秘密注入且不回读 */
    envInjection: boolean;
    /** S8 健康检查 */
    healthCheck: boolean;
    /** S9 回滚(原生能力,控制面深链不编排) */
    rollback: boolean;
    /** S18 失败摘要拉取——MUST,此字段为 false 的 Driver 注册被拒 */
    failureSummary: true;
    /** S19 持久卷 */
    persistentVolumes: boolean;
    /** S2 git-deploykey 私有仓形态(与 image 至少一种) */
    gitDeployKey: boolean;
    /** S2 预构建镜像 */
    prebuiltImage: boolean;
    /** 二期托管类:云目标标注(计费归属)必填 */
    managedCloud: boolean;
    /** 轮询预算提示(次/分钟,0 = 无配额压力);仅托管类有实际约束 */
    pollBudgetPerMinute?: number;
}

export function projectTargetCapabilities(source: Partial<SupplierCapabilities>) {
    return {
        envInjection: source.envInjection === true, healthCheck: source.healthCheck === true,
        rollback: source.rollback === true, failureSummary: true as const, persistentVolumes: source.persistentVolumes === true,
        gitDeployKey: source.gitDeployKey === true, prebuiltImage: source.prebuiltImage === true, managedCloud: source.managedCloud === true,
        ...(typeof source.pollBudgetPerMinute === "number" && Number.isSafeInteger(source.pollBudgetPerMinute)
            && source.pollBudgetPerMinute >= 0 ? { pollBudgetPerMinute: source.pollBudgetPerMinute } : {}),
    };
}

export interface SupplierTargetConfig {
    /** 供应商实例 baseUrl(fake driver 可为 "fake://local")。 */
    baseUrl: string;
    /** 凭据经密钥管理解析后的句柄,Driver 不持有明文 token 之外的存储。 */
    token: string;
    /** Driver 专属实例布局(如 Coolify 的 project/server uuid),来自 Target 配置。 */
    config?: Record<string, unknown>;
    /** Core-managed egress transport for setup-owned Targets. */
    fetch?: typeof globalThis.fetch;
}

/**
 * git-deploykey 形态(D4 统一 Deploy Key 通道):平台生成密钥对,
 * privateKey 注入供应商(与 envs 明文同一信任域,不落审计),
 * publicKey 注册到代码源;代码源凭据不过供应商的手。
 */
export type DeploySourceType =
    | { type: "git"; url: string; branch?: string }
    | { type: "git-deploykey"; url: string; branch?: string; publicKey: string; privateKey?: string; managedKeyId?: string }
    | { type: "image"; image: string };

export interface DeployVolume { name: string; mount: string; }

export interface DeployInput {
    /** 控制面侧应用 slug,供应商侧资源命名可据此派生。 */
    appName: string;
    envName: string;
    source: DeploySourceType;
    build: { pack: string };
    port?: number;
    healthCheckPath?: string;
    /** 已解析的全部 env 值(secret/generate/ref 已在控制面落成明文,Driver 只负责注入)。 */
    envs: Record<string, string>;
    /** 已批准的域名(未批准的域名根本不下发——暴露面治理 D13)。 */
    domains: string[];
    /** Keep this approved Portal proxy host at its existing protocol and port. */
    protectedProxyDomain?: string;
    volumes: DeployVolume[];
}

export interface DeployHandle { supplierAppId: string; url: string | null; }

export interface StatusRead {
    state: RuntimeState;
    /** 供应商原始状态词,留审计与排错。 */
    rawState?: string;
    checkedAt: Date;
}

export interface FailureSummary {
    stage?: string;
    /** 失败阶段尾部摘要,非全量日志。 */
    tail: string[];
    fetchedAt: Date;
}

export interface HandshakeReport {
    ok: boolean;
    /** 探活/权限探测/能力发现的失败原因(ok=false 时)。 */
    reason?: string;
    retryAfter?: number;
    capabilities: SupplierCapabilities;
}

/** 供应商 Driver 契约。实现先过一致性套件再注册(DeployDriverRegistry)。 */
export type DeploymentPhase = "legacy" | "submitting" | "queued" | "building" | "verifying" | "healthy" | "failed" | "cancelled" | "unknown";

export interface SupplierDeploymentRead {
    state: "queued" | "building" | "succeeded" | "failed" | "cancelled" | "unknown";
    sourceRevision?: string;
    applicationMatch?: "matched" | "mismatched" | "unconfirmed";
    consoleUrl?: string;
}

export interface DeploySupplierDriver {
    readonly driverKey: string;
    readonly capabilities: SupplierCapabilities;

    /** 接入握手:探活 → 权限探测 → 能力发现。失败不留半成品。 */
    onboardingConfig?(options: Readonly<Record<string, unknown>>): Record<string, unknown>;
    handshake(target: SupplierTargetConfig): Promise<HandshakeReport>;

    /** S1+S6:创建应用资源(不存在时)并返回句柄。 */
    ensureApp(target: SupplierTargetConfig, input: DeployInput, knownHandle?: DeployHandle): Promise<DeployHandle>;

    /** S1:触发一次部署,返回供应商侧部署引用。 */
    deploy(target: SupplierTargetConfig, handle: DeployHandle, input: DeployInput): Promise<{ deploymentRef: string; applicationBound?: boolean }>;
    readDeployment(target: SupplierTargetConfig, handle: DeployHandle, deploymentRef: string): Promise<SupplierDeploymentRead>;

    /** S5:部署后应用 URL 可查。 */
  readUrl(target: SupplierTargetConfig, handle: DeployHandle): Promise<string | null>;

    /** S3:状态可读,归一化。 */
    readStatus(target: SupplierTargetConfig, handle: DeployHandle): Promise<StatusRead>;

    /** S18(MUST):失败阶段尾部摘要;无失败或不可得时返回 null。 */
    readFailureSummary(target: SupplierTargetConfig, handle: DeployHandle, deploymentRef: string): Promise<FailureSummary | null>;

    /** 配置更新(env/域名/卷变更后下发;域名只含已批准集合)。 */
    updateConfig(target: SupplierTargetConfig, handle: DeployHandle, input: DeployInput): Promise<void>;

    /** S6:既有实例运行控制；start/restart 不得由 deploy 代替。 */
    start(target: SupplierTargetConfig, handle: DeployHandle): Promise<void>;
    stop(target: SupplierTargetConfig, handle: DeployHandle): Promise<void>;
    restart(target: SupplierTargetConfig, handle: DeployHandle): Promise<void>;
    remove(target: SupplierTargetConfig, handle: DeployHandle): Promise<void>;
}

/** 契约条目常量:套件与文档共用,防漂移。 */
export const CONTRACT_ITEMS = {
    MUST: ["S1", "S2", "S3", "S4", "S5", "S6", "S18"],
    SHOULD: ["S7", "S8", "S9", "S19"],
    NEVER: ["N1", "N2", "N3"],
} as const;
