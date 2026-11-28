import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";

const PRIMARY_TYPE = process.env.DATABASE_PROVIDER === "sqlite" || (!process.env.DATABASE_PROVIDER && !process.env.DATABASE_HOST) ? "integer" : "bigint";

export type CodeSourceKind = "git-url" | "git-deploykey" | "managed-git" | "image" | "github-app" | "gitlab" | "forge";

/**
 * 代码源接入(openspec code-source-integration)。凭据一律进密钥管理,
 * 本表只存非秘密配置与 credential 引用句柄。
 */
@Entity("op_deploy_code_source")
export class CodeSourceEntity {
    @PrimaryGeneratedColumn({ type: PRIMARY_TYPE, name: "code_source_id" })
    codeSourceId: string;

    @Column({ type: "varchar", length: 64 })
    @Index({ unique: true })
    name: string;

    /** Repository/image source or a code-host connection. */
    @Column({ type: "varchar", length: 32 })
    kind: CodeSourceKind;

    @Index("uq_code_source_managed_repo", { unique: true })
    @Column({ type: "varchar", name: "managed_repository_id", length: 36, nullable: true })
    managedRepositoryId: string | null;

    /** 非秘密配置(JSON:repo url、baseUrl、安装引用等)。 */
    @Column({ type: "text", name: "config_json" })
    configJson: string;

    /** 密钥管理引用(platform secrets),如 g1/K 形态的组内键或专用分组。 */
    @Column({ type: "varchar", length: 128, nullable: true, name: "credential_ref" })
    credentialRef: string | null;

    @Column({ type: "varchar", length: 64, nullable: true, name: "created_by" })
    createdBy: string | null;

    @CreateDateColumn({ type: "datetime", name: "created_at" })
    createdAt: Date;

    @UpdateDateColumn({ type: "datetime", name: "updated_at" })
    updatedAt: Date;
}
