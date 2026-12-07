import { Column, CreateDateColumn, Entity, Index, PrimaryColumn, PrimaryGeneratedColumn } from "typeorm";

const AUTH_PRIMARY_TYPE = process.env.DATABASE_PROVIDER === "sqlite" || (!process.env.DATABASE_PROVIDER && !process.env.DATABASE_HOST) ? "integer" : "bigint";
const NUMERIC_TRANSFORMER = { to: (value: number | null) => value, from: (value: string | number | null) => value === null ? null : Number(value) };

/** oidc-provider 的通用协议模型存储；payload 只包含协议字段，不含管理员密码。 */
@Entity("op_oauth_model")
@Index(["uid"])
@Index(["userCode"])
@Index(["grantId"])
@Index(["expiresAt"])
export class OAuthModelEntity {
    @PrimaryColumn({ name: "kind", type: "varchar", length: 64 })
    kind: string;

    @PrimaryColumn({ name: "id", type: "varchar", length: 256 })
    id: string;

    @Column({ name: "uid", type: "varchar", length: 256, nullable: true })
    uid?: string;

    @Column({ name: "user_code", type: "varchar", length: 256, nullable: true })
    userCode?: string;

    @Column({ name: "grant_id", type: "varchar", length: 256, nullable: true })
    grantId?: string;

    @Column({ name: "payload", type: "text" })
    payload: string;

    @Column({ name: "expires_at", type: "bigint", nullable: true, transformer: NUMERIC_TRANSFORMER })
    expiresAt?: number | null;

    @Column({ name: "consumed_at", type: "datetime", nullable: true })
    consumedAt?: Date | null;

    @CreateDateColumn({ name: "created_at" })
    createdAt: Date;
}

/** Atomic DCR storage quota: registered clients plus in-flight reservations. */
@Entity("op_oauth_quota")
export class OAuthQuotaEntity {
    @PrimaryColumn({ name: "id", type: "varchar", length: 64 })
    id: string;

    @Column({ name: "client_count", type: "int", default: 0 })
    clientCount: number;
}

/** 应用自有的 grant 安全状态；协议模型撤销时同步标记。 */
@Entity("op_oauth_grant")
@Index(["grantId"], { unique: true })
@Index(["userId"])
@Index(["clientId"])
export class OAuthGrantEntity {
    @PrimaryGeneratedColumn({ type: AUTH_PRIMARY_TYPE, name: "id" })
    id: string;

    @Column({ name: "grant_id", length: 256 })
    grantId: string;

    @Column({ name: "client_id", length: 256 })
    clientId: string;

    @Column({ name: "user_id", length: 128 })
    userId: string;

    @Column({ name: "credential_version", type: "int" })
    credentialVersion: number;

    @Column({ name: "scopes", type: "text" })
    scopes: string;

    @Column({ name: "source_epoch", type: "text", nullable: true })
    sourceEpoch?: string;

    @Column({ name: "revoked", type: "boolean", default: false })
    revoked: boolean;

    @CreateDateColumn({ name: "created_at" })
    createdAt: Date;

    @Column({ name: "expires_at", type: "bigint", nullable: true, transformer: NUMERIC_TRANSFORMER })
    expiresAt?: number;
}
