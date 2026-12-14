import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from "typeorm";
import type { DeploymentPhase } from "../contract/supplier-contract";

const PRIMARY_TYPE = process.env.DATABASE_PROVIDER === "sqlite" || (!process.env.DATABASE_PROVIDER && !process.env.DATABASE_HOST) ? "integer" : "bigint";

/**
 * 一次部署及其状态投影。投影带时间戳(checked_at);stale 与 unknown
 * 是投影层标记,不由供应商写入——失联降级、超时转 unknown 的规则见
 * projection.service(openspec deployment-orchestration)。
 */
@Entity("op_deployment")
@Index(["appId", "targetId", "envName"])
@Index(["activeKey"], { unique: true })
@Index(["startedBy", "clientCommandId"], { unique: true })
export class DeploymentEntity {
    @PrimaryGeneratedColumn({ type: PRIMARY_TYPE, name: "deployment_id" })
    deploymentId: string;

    @Column({ type: "bigint", name: "app_id" })
    @Index()
    appId: string;

    @Column({ type: "bigint", name: "target_id" })
    targetId: string;

    /** 环境自由命名(D7)。 */
    @Column({ type: "varchar", length: 64, name: "env_name" })
    envName: string;

    /** 供应商侧应用标识与最近部署引用。 */
    @Column({ type: "varchar", length: 255, nullable: true, name: "supplier_app_id" })
    supplierAppId: string | null;

    @Column({ type: "varchar", length: 255, nullable: true, name: "supplier_deployment_ref" })
    supplierDeploymentRef: string | null;

    @Column({ type: "varchar", length: 16, name: "attempt_phase", default: "legacy" })
    attemptPhase: DeploymentPhase;

    /** Non-null only while this attempt owns the application/environment release slot. */
    @Column({ type: "varchar", length: 128, nullable: true, name: "active_key" })
    activeKey: string | null;

    @Column({ type: "varchar", length: 64, nullable: true, name: "manifest_digest" })
    manifestDigest: string | null;

    @Column({ type: "text", nullable: true, name: "manifest_snapshot_json" })
    manifestSnapshotJson: string | null;

    /** Key names only, including managed keys sent on attempts with an uncertain outcome. */
    @Column({ type: "text", nullable: true, name: "managed_env_keys_json" })
    managedEnvKeysJson: string | null;

    @Column({ type: "varchar", length: 40, nullable: true, name: "expected_commit_sha" })
    expectedCommitSha: string | null;

    @Column({ type: "boolean", default: false, name: "supplier_acceptance_bound" })
    supplierAcceptanceBound: boolean;

    @Column({ type: "varchar", length: 64, nullable: true, name: "source_failure_code" })
    sourceFailureCode: string | null;

    @Column({ type: "varchar", length: 128, nullable: true, name: "source_revision" })
    sourceRevision: string | null;

    @Column({ type: "varchar", length: 36, nullable: true, name: "managed_repo_key_id" })
    managedRepoKeyId: string | null;

    @Column({ type: "varchar", length: 64, nullable: true, name: "runtime_identity_digest", select: false })
    runtimeIdentityDigest: string | null;

    @Column({ type: "varchar", length: 2048, nullable: true, name: "supplier_console_url" })
    supplierConsoleUrl: string | null;

    /** 供应商产出 URL(域名产出可见 S5)。 */
    @Column({ type: "varchar", length: 255, nullable: true, name: "resolved_url" })
    resolvedUrl: string | null;

    /** 归一化投影状态:healthy|unhealthy|stopped|sleeping|failed|unknown。 */
    @Column({ type: "varchar", length: 16, default: "unknown" })
    state: string;

    /** 供应商原始状态词(审计与排错)。 */
    @Column({ type: "varchar", length: 64, nullable: true, name: "state_raw" })
    stateRaw: string | null;

    /** 投影时间戳:该状态是何时从供应商读到的。 */
    @Column({ type: "datetime", nullable: true, name: "checked_at" })
    checkedAt: Date | null;

    /** 投影层标记:供应商失联,展示「最后已知状态」。 */
    @Column({ type: "boolean", default: false, name: "is_stale" })
    isStale: boolean;

    /** 部署中标记(deploying 期间超时未决则投影转 unknown,不悬停)。 */
    @Column({ type: "boolean", default: false, name: "is_deploying" })
    isDeploying: boolean;

    /** 最近失败摘要(S18:阶段+尾部,JSON);成功部署清空。 */
    @Column({ type: "text", nullable: true, name: "failure_summary_json" })
    failureSummaryJson: string | null;

    @Column({ type: "varchar", length: 64, nullable: true, name: "started_by" })
    startedBy: string | null;

    /** MCP recovery key, unique only within the submitting user; Admin/API rows remain null. */
    @Column({ type: "varchar", length: 36, nullable: true, name: "client_command_id" })
    clientCommandId: string | null;

    /** SHA-256 over non-secret deployment command fields, never over resolved env or credentials. */
    @Column({ type: "varchar", length: 64, nullable: true, name: "command_fingerprint" })
    commandFingerprint: string | null;

    @Column({ type: "datetime", nullable: true, name: "runtime_invalidated_at" })
    runtimeInvalidatedAt: Date | null;

    @Column({ type: "varchar", length: 255, nullable: true, name: "private_origin_url" })
    privateOriginUrl: string | null;

    @CreateDateColumn({ type: "datetime", name: "created_at" })
    createdAt: Date;
}
