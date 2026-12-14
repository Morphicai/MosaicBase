import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";

const PRIMARY_TYPE = process.env.DATABASE_PROVIDER === "sqlite" || (!process.env.DATABASE_PROVIDER && !process.env.DATABASE_HOST) ? "integer" : "bigint";

/**
 * 可部署应用:来源 + manifest 声明快照。部署参数以 manifest 为事实源,
 * manifest_json 存最近一次成功解析的声明(带 digest 供 diff)。
 */
@Entity("op_deployable_app")
export class DeployableAppEntity {
    @PrimaryGeneratedColumn({ type: PRIMARY_TYPE, name: "app_id" })
    appId: string;

    @Column({ type: "varchar", length: 64 })
    @Index({ unique: true })
    name: string;

    @Column({ type: "bigint", name: "code_source_id" })
    codeSourceId: string;

    /** 仓库定位(repo 全名或 URL,视 code source kind 而定)。 */
    @Column({ type: "varchar", length: 255, name: "repo_ref" })
    repoRef: string;

    /** 最近一次解析通过的 manifest 内容(JSON)。 */
    @Column({ type: "text", name: "manifest_json" })
    manifestJson: string;

    /** manifest 规范化摘要(sha256),声明 diff 的比对基准。 */
    @Column({ type: "varchar", length: 64, name: "manifest_digest" })
    manifestDigest: string;

    /** 服务目录 scope 约定(部署完成后回写服务目录用)。 */
    @Column({ type: "varchar", length: 128, nullable: true, name: "service_scope" })
    serviceScope: string | null;

    /** D4 Deploy Key:私钥的密钥管理引用(null = 公开仓/镜像源)。 */
    @Column({ type: "varchar", length: 128, nullable: true, name: "deploy_key_ref" })
    deployKeyRef: string | null;

    /** Deploy Key 公钥(注册到代码源用)。 */
    @Column({ type: "text", nullable: true, name: "deploy_key_public" })
    deployKeyPublic: string | null;

    /** kind=value 的按环境覆盖(JSON:{env: {KEY: value}}),默认值在 manifest。 */
    @Column({ type: "text", nullable: true, name: "env_overrides_json" })
    envOverridesJson: string | null;

    @Column({ type: "varchar", length: 64, nullable: true, name: "created_by" })
    createdBy: string | null;

    @Column({ type: "text", nullable: true, name: "private_origin_bindings_json" })
    privateOriginBindingsJson: string | null;

    /** 后台显示名称覆盖(null = 跟随声明的 displayName,再退回 name)。不参与声明摘要。 */
    @Column({ type: "varchar", length: 128, nullable: true, name: "display_name_override" })
    displayNameOverride: string | null;

    @CreateDateColumn({ type: "datetime", name: "created_at" })
    createdAt: Date;

    @UpdateDateColumn({ type: "datetime", name: "updated_at" })
    updatedAt: Date;
}
