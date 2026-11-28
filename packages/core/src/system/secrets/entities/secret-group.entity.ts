import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";

const PRIMARY_TYPE = process.env.DATABASE_PROVIDER === "sqlite" || (!process.env.DATABASE_PROVIDER && !process.env.DATABASE_HOST) ? "integer" : "bigint";

/**
 * 统一密钥管理的分组。分组名是引用（`group/KEY`）的第一段，全实例唯一。
 * 只存元数据；值在 op_secret_value。
 */
@Entity("op_secret_group")
export class SecretGroupEntity {
    @PrimaryGeneratedColumn({ type: PRIMARY_TYPE, name: "group_id" })
    groupId: string;

    /** 小写 slug，如 `ai-providers`。 */
    @Column({ type: "varchar", length: 64 })
    @Index({ unique: true })
    name: string;

    @Column({ type: "varchar", length: 512, nullable: true })
    description: string | null;

    @Column({ type: "varchar", length: 64, nullable: true, name: "created_by" })
    createdBy: string | null;

    @CreateDateColumn({ type: "datetime", name: "created_at" })
    createdAt: Date;

    @UpdateDateColumn({ type: "datetime", name: "updated_at" })
    updatedAt: Date;
}
