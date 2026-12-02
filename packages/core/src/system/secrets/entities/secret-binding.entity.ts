import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";

const PRIMARY_TYPE = process.env.DATABASE_PROVIDER === "sqlite" || (!process.env.DATABASE_PROVIDER && !process.env.DATABASE_HOST) ? "integer" : "bigint";

/**
 * 资源字段到密钥的绑定（secret-field-bindings 变更）。
 * 每个资源的每个密钥字段、每个环境至多一行；以 `分组/键名` 引用密钥，数字 ID 只做内部主键。
 * 无外键，与 op_secret 约定一致；删除保护与反查在 SecretsService 内完成。
 */
@Entity("op_secret_binding")
@Index(["ownerType", "ownerId", "field", "env"], { unique: true })
@Index(["groupName", "keyName"])
export class SecretBindingEntity {
    @PrimaryGeneratedColumn({ type: PRIMARY_TYPE, name: "binding_id" })
    bindingId: string;

    /** 资源类型 slug，例如 `message-connection`。 */
    @Column({ type: "varchar", length: 64, name: "owner_type" })
    ownerType: string;

    @Column({ type: "varchar", length: 128, name: "owner_id" })
    ownerId: string;

    /** 资源声明的密钥字段，例如 `apiKeySecret`。 */
    @Column({ type: "varchar", length: 64 })
    field: string;

    /** 跟随资源环境。 */
    @Column({ type: "varchar", length: 64 })
    env: string;

    /** 引用的密钥：`分组/键名`，对外稳定、跨实例可读。 */
    @Column({ type: "varchar", length: 64, name: "group_name" })
    groupName: string;

    @Column({ type: "varchar", length: 64, name: "key_name" })
    keyName: string;

    @Column({ type: "varchar", length: 64, nullable: true, name: "created_by" })
    createdBy: string | null;

    @CreateDateColumn({ type: "datetime", name: "created_at" })
    createdAt: Date;

    @UpdateDateColumn({ type: "datetime", name: "updated_at" })
    updatedAt: Date;
}
