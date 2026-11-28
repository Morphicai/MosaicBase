import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";
import { ClientUserEntity, clientUserIdColumn } from "../../../business/client-user/entities/client-user.entity";
import { AuthIdentityDomainEntity } from "./auth-identity-domain.entity";
import { AuthRealmEntity } from "./auth-realm.entity";
import { AuthConnectionEntity } from "./auth-connection.entity";

const AUTH_PRIMARY_TYPE = process.env.DATABASE_PROVIDER === "sqlite" || (!process.env.DATABASE_PROVIDER && !process.env.DATABASE_HOST) ? "integer" : "bigint";

export enum AuthSessionStatus {
    ACTIVE = "active",
    REVOKED = "revoked",
    EXPIRED = "expired",
}

/** 平台 C 端 session 的服务端撤销记录，JWT 签名正确也不能绕过它。 */
@Entity("op_auth_session")
export class AuthSessionEntity {
    @PrimaryGeneratedColumn({ type: AUTH_PRIMARY_TYPE, name: "session_id" })
    sessionId: string;

    @Column({ type: "varchar", length: 64, unique: true })
    sid: string;

    @Column({ type: "bigint", name: "identity_domain_id" })
    @Index()
    identityDomainId: string;

    @Column({ type: "bigint", name: "realm_id" })
    @Index()
    realmId: string;

    @Column({ type: "bigint", name: "connection_id" })
    @Index()
    connectionId: string;

    @Column({ ...clientUserIdColumn, name: "user_id" })
    @Index()
    userId: string;

    @Column({ type: "varchar", length: 64, name: "auth_method" })
    authMethod: string;

    @Column({ type: "datetime", name: "authenticated_at" })
    authenticatedAt: Date;

    @Column({ type: "datetime", name: "expires_at" })
    @Index()
    expiresAt: Date;

    @Column({ type: "datetime", nullable: true, name: "revoked_at" })
    revokedAt: Date | null;

    @Column({ type: "simple-enum", enum: AuthSessionStatus, default: AuthSessionStatus.ACTIVE })
    @Index()
    status: AuthSessionStatus;

    @Column({ type: "simple-json", nullable: true, name: "metadata" })
    metadata: Record<string, unknown> | null;

    @CreateDateColumn({ type: "datetime", name: "created_at" })
    createdAt: Date;

    @UpdateDateColumn({ type: "datetime", name: "updated_at" })
    updatedAt: Date;

    @ManyToOne(() => AuthIdentityDomainEntity, { onDelete: "RESTRICT" })
    @JoinColumn({ name: "identity_domain_id" })
    identityDomain: AuthIdentityDomainEntity;

    @ManyToOne(() => AuthRealmEntity, { onDelete: "RESTRICT" })
    @JoinColumn({ name: "realm_id" })
    realm: AuthRealmEntity;

    @ManyToOne(() => AuthConnectionEntity, { onDelete: "RESTRICT" })
    @JoinColumn({ name: "connection_id" })
    connection: AuthConnectionEntity;

    @ManyToOne(() => ClientUserEntity, { onDelete: "CASCADE" })
    @JoinColumn({ name: "user_id" })
    user: ClientUserEntity;
}
