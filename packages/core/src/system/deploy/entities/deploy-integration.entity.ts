import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";

const PRIMARY_TYPE = process.env.DATABASE_PROVIDER === "sqlite" || (!process.env.DATABASE_PROVIDER && !process.env.DATABASE_HOST) ? "integer" : "bigint";

/**
 * 集成闸(设计 D6,openspec deployment-orchestration):粒度 = 应用 × 环境,
 * fail-closed。批准即持久;仅当 manifest 的 grants/domains 声明出现新增或
 * 变化才重新待审批;减少随部署拆线(显式确认),不重走审批。
 * 挂起态:新增部分未批不生效,已批保持(effective = approved ∩ declared)。
 */
@Entity("op_deploy_integration")
@Index(["appId", "envName"], { unique: true })
export class DeployIntegrationEntity {
    @PrimaryGeneratedColumn({ type: PRIMARY_TYPE, name: "integration_id" })
    integrationId: string;

    @Column({ type: "bigint", name: "app_id" })
    appId: string;

    @Column({ type: "varchar", length: 64, name: "env_name" })
    envName: string;

    /** pending | approved | rejected */
    @Column({ type: "varchar", length: 16, default: "pending" })
    state: "pending" | "approved" | "rejected";

    /** 已批准的 grant 码(JSON 数组)。 */
    @Column({ type: "text", name: "grants_approved", default: "[]" })
    grantsApproved: string;

    /** 已批准的域名声明(JSON:{env: [domain]} 快照)。 */
    @Column({ type: "text", name: "domains_approved", default: "{}" })
    domainsApproved: string;

    /** 最近一次部署的 manifest 摘要(diff 基准)。 */
    @Column({ type: "varchar", length: 64, nullable: true, name: "deployed_digest" })
    deployedDigest: string | null;

    /** 最近一次部署的 manifest 快照(JSON;volumes 删减确认的比对基准)。 */
    @Column({ type: "text", nullable: true, name: "deployed_manifest_json" })
    deployedManifestJson: string | null;

    @Column({ type: "bigint", nullable: true, name: "deployed_attempt_id" })
    deployedAttemptId: string | null;

    @Index({ unique: true })
    @Column({ type: "int", nullable: true, name: "directory_service_id" })
    directoryServiceId: number | null;

    @Column({ type: "text", nullable: true, name: "approved_grant_reasons_json" })
    approvedGrantReasonsJson: string | null;

    /** 待审批触发原因(JSON:新增的 grants/domains 明细)。 */
    @Column({ type: "text", nullable: true, name: "pending_reason_json" })
    pendingReasonJson: string | null;

    @Column({ type: "varchar", length: 64, nullable: true, name: "approved_by" })
    approvedBy: string | null;

    @Column({ type: "datetime", nullable: true, name: "approved_at" })
    approvedAt: Date | null;

    @Column({ type: "varchar", length: 64, nullable: true, name: "created_by" })
    createdBy: string | null;

    @CreateDateColumn({ type: "datetime", name: "created_at" })
    createdAt: Date;

    @UpdateDateColumn({ type: "datetime", name: "updated_at" })
    updatedAt: Date;
}
