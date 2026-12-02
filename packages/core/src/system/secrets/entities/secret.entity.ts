import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";

const PRIMARY_TYPE = process.env.DATABASE_PROVIDER === "sqlite" || (!process.env.DATABASE_PROVIDER && !process.env.DATABASE_HOST) ? "integer" : "bigint";

/**
 * 分组内的一个键（如 `OPENAI_API_KEY`）。只存元数据；值在 op_secret_value。
 * group_id 为软引用（应用层校验，与迁移无外键的约定一致）。
 */
@Entity("op_secret")
@Index(["groupId", "keyName"], { unique: true })
export class SecretEntity {
    @PrimaryGeneratedColumn({ type: PRIMARY_TYPE, name: "secret_id" })
    secretId: string;

    @Column({ type: "bigint", name: "group_id" })
    @Index()
    groupId: string;

    /** `^[A-Za-z][A-Za-z0-9_]{0,63}$`，与 AuthSecretCipher 的 payload 键约束一致。 */
    @Column({ type: "varchar", length: 64, name: "key_name" })
    keyName: string;

    /** 显示名：清单与选择器优先显示，始终附带 `分组/键名`。 */
    @Column({ type: "varchar", length: 128, nullable: true })
    label: string | null;

    @Column({ type: "varchar", length: 512, nullable: true })
    note: string | null;

    /** 资源专用归属：非空表示只有该资源能列出、绑定和解析；为空表示共享密钥。 */
    @Column({ type: "varchar", length: 64, nullable: true, name: "owner_type" })
    ownerType: string | null;

    @Column({ type: "varchar", length: 128, nullable: true, name: "owner_id" })
    ownerId: string | null;

    @Column({ type: "varchar", length: 64, nullable: true, name: "created_by" })
    createdBy: string | null;

    @CreateDateColumn({ type: "datetime", name: "created_at" })
    createdAt: Date;

    @UpdateDateColumn({ type: "datetime", name: "updated_at" })
    updatedAt: Date;
}
