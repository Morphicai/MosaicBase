import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";

const PRIMARY_TYPE = process.env.DATABASE_PROVIDER === "sqlite" || (!process.env.DATABASE_PROVIDER && !process.env.DATABASE_HOST) ? "integer" : "bigint";

/**
 * 部署目标:一个具体供应商实例(Driver × Target 两层拆分中的 Target)。
 * token 经密钥管理 write-only 维护,本表只存引用与能力快照。
 */
@Entity("op_deploy_target")
export class DeployTargetEntity {
    @PrimaryGeneratedColumn({ type: PRIMARY_TYPE, name: "target_id" })
    targetId: string;

    @Column({ type: "varchar", length: 64 })
    @Index({ unique: true })
    name: string;

    /** driverKey,如 coolify-api / fake;注册表里过套件的实现。 */
    @Column({ type: "varchar", length: 64, name: "driver_key" })
    driverKey: string;

    @Column({ type: "varchar", length: 255, name: "base_url" })
    baseUrl: string;

    /** 密钥管理引用(供应商 API token)。名称可改、引用不可改:一行独占一个引用,由唯一索引兜底。 */
    @Column({ type: "varchar", length: 128, name: "credential_ref" })
    @Index({ unique: true })
    credentialRef: string;

    /** 能力快照(JSON,握手产物)。 */
    @Column({ type: "text", nullable: true, name: "capabilities_json" })
    capabilitiesJson: string | null;

    /** Driver 专属实例布局(JSON:如 Coolify project/server uuid),非秘密。 */
    @Column({ type: "text", nullable: true, name: "driver_config_json" })
    driverConfigJson: string | null;

    /** active | disabled(停用只拒新部署,不伤已部署应用)。 */
    @Column({ type: "varchar", length: 16, default: "active" })
    state: "active" | "disabled";

    /** 托管 SaaS 类强制云标注(显式 opt-in 后才可启用)。 */
    @Column({ type: "boolean", default: false, name: "cloud_labeled" })
    cloudLabeled: boolean;

    @Column({ type: "datetime", nullable: true, name: "last_probe_at" })
    lastProbeAt: Date | null;

    @Column({ type: "boolean", default: true, name: "last_probe_ok" })
    lastProbeOk: boolean;

    @Column({ type: "varchar", length: 64, nullable: true, name: "created_by" })
    createdBy: string | null;

    @Column({ type: "datetime", nullable: true, name: "runtime_invalidated_at" })
    runtimeInvalidatedAt: Date | null;

    @Column({ type: "text", nullable: true, name: "private_origins_json" })
    privateOriginsJson: string | null;

    @CreateDateColumn({ type: "datetime", name: "created_at" })
    createdAt: Date;

    @UpdateDateColumn({ type: "datetime", name: "updated_at" })
    updatedAt: Date;
}
