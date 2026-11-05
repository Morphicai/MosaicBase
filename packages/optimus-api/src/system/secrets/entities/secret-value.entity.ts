import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

const PRIMARY_TYPE = process.env.DATABASE_PROVIDER === "sqlite" || (!process.env.DATABASE_PROVIDER && !process.env.DATABASE_HOST) ? "integer" : "bigint";

/**
 * 密钥值：按（secret, env）维度追加版本，写入即激活新版本，历史版本保留。
 * payload 只以 AES-256-GCM 密文保存（AuthSecretCipher）；任何 API 不回读明文。
 * secret_id 为软引用（应用层校验与级联删除）。
 */
@Entity("op_secret_value")
@Index(["secretId", "env", "version"], { unique: true })
export class SecretValueEntity {
    @PrimaryGeneratedColumn({ type: PRIMARY_TYPE, name: "value_id" })
    valueId: string;

    @Column({ type: "bigint", name: "secret_id" })
    @Index()
    secretId: string;

    /** 自由命名环境（staging / prod / …），环境合法性由消费方约束。 */
    @Column({ type: "varchar", length: 64 })
    env: string;

    @Column({ type: "int" })
    version: number;

    @Column({ type: "text", name: "encrypted_payload" })
    encryptedPayload: string;

    @Column({ type: "varchar", length: 32 })
    iv: string;

    @Column({ type: "varchar", length: 32, name: "auth_tag" })
    authTag: string;

    @Column({ type: "int", default: 1, name: "key_version" })
    keyVersion: number;

    @Column({ type: "boolean", default: true, name: "is_active" })
    @Index()
    isActive: boolean;

    @Column({ type: "varchar", length: 64, nullable: true, name: "created_by" })
    createdBy: string | null;

    @CreateDateColumn({ type: "datetime", name: "created_at" })
    createdAt: Date;
}
