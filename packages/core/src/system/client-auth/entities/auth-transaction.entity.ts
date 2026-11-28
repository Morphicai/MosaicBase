import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";
import { AuthConnectionEntity } from "./auth-connection.entity";
import { AuthRealmEntity } from "./auth-realm.entity";

const AUTH_PRIMARY_TYPE = process.env.DATABASE_PROVIDER === "sqlite" || (!process.env.DATABASE_PROVIDER && !process.env.DATABASE_HOST) ? "integer" : "bigint";

export enum AuthTransactionStatus {
    PENDING = "pending",
    CONSUMED = "consumed",
    EXPIRED = "expired",
    FAILED = "failed",
}

/** 短期认证事务的持久审计锚点；高频和敏感临时数据存 Cache contract，不放原始凭据。 */
@Entity("op_auth_transaction")
export class AuthTransactionEntity {
    @PrimaryGeneratedColumn({ type: AUTH_PRIMARY_TYPE, name: "auth_transaction_id" })
    authTransactionId: string;

    @Column({ type: "varchar", length: 64, unique: true, name: "transaction_id" })
    transactionId: string;

    @Column({ type: "bigint", name: "realm_id" })
    @Index()
    realmId: string;

    @Column({ type: "bigint", name: "connection_id" })
    @Index()
    connectionId: string;

    @Column({ type: "varchar", length: 64, name: "flow_type" })
    flowType: string;

    @Column({ type: "datetime", name: "expires_at" })
    @Index()
    expiresAt: Date;

    @Column({ type: "datetime", nullable: true, name: "consumed_at" })
    consumedAt: Date | null;

    @Column({ type: "simple-enum", enum: AuthTransactionStatus, default: AuthTransactionStatus.PENDING })
    @Index()
    status: AuthTransactionStatus;

    /** 只允许非敏感、可审计元数据；原始 state/code/OTP 存 Cache contract 哈希或不保存。 */
    @Column({ type: "simple-json", nullable: true, name: "metadata" })
    metadata: Record<string, unknown> | null;

    @CreateDateColumn({ type: "datetime", name: "created_at" })
    createdAt: Date;

    @UpdateDateColumn({ type: "datetime", name: "updated_at" })
    updatedAt: Date;

    @ManyToOne(() => AuthRealmEntity, { onDelete: "RESTRICT" })
    @JoinColumn({ name: "realm_id" })
    realm: AuthRealmEntity;

    @ManyToOne(() => AuthConnectionEntity, { onDelete: "RESTRICT" })
    @JoinColumn({ name: "connection_id" })
    connection: AuthConnectionEntity;
}
