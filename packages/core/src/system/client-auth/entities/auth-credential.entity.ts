import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

const AUTH_PRIMARY_TYPE = process.env.DATABASE_PROVIDER === "sqlite" || (!process.env.DATABASE_PROVIDER && !process.env.DATABASE_HOST) ? "integer" : "bigint";

/**
 * Secret Store 的数据库实现记录。
 *
 * payload 只以 AES-256-GCM 密文保存；credentialRef 是 Connection 可引用、可在管理
 * API 中展示的稳定句柄，不是密钥本身。轮换会追加版本而不是覆盖历史密文。
 */
@Entity("op_auth_credential")
@Index(["credentialRef", "version"], { unique: true })
export class AuthCredentialEntity {
    @PrimaryGeneratedColumn({ type: AUTH_PRIMARY_TYPE, name: "credential_id" })
    credentialId: string;

    @Column({ type: "varchar", length: 64, name: "credential_ref" })
    @Index()
    credentialRef: string;

    @Column({ type: "int" })
    version: number;

    @Column({ type: "text", name: "encrypted_payload" })
    encryptedPayload: string;

    @Column({ type: "varchar", length: 32, name: "iv" })
    iv: string;

    @Column({ type: "varchar", length: 32, name: "auth_tag" })
    authTag: string;

    @Column({ type: "int", default: 1, name: "key_version" })
    keyVersion: number;

    @Column({ type: "boolean", default: true, name: "is_active" })
    @Index()
    isActive: boolean;

    @Column({ type: "varchar", length: 64, nullable: true, name: "rotated_by" })
    rotatedBy: string | null;

    @Column({ type: "datetime", nullable: true, name: "rotated_at" })
    rotatedAt: Date | null;

    @CreateDateColumn({ type: "datetime", name: "created_at" })
    createdAt: Date;
}
