import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";
import { ClientUserEntity, clientUserIdColumn } from "../../../business/client-user/entities/client-user.entity";
import { AuthConnectionEntity } from "./auth-connection.entity";
import { AuthIdentityDomainEntity } from "./auth-identity-domain.entity";

const AUTH_PRIMARY_TYPE = process.env.DATABASE_PROVIDER === "sqlite" || (!process.env.DATABASE_PROVIDER && !process.env.DATABASE_HOST) ? "integer" : "bigint";

/** 已验证外部身份的唯一映射；资料字段不是登录主键。 */
@Entity("op_auth_external_identity")
@Index(["identityDomainId", "connectionId", "issuer", "subject"], { unique: true })
export class AuthExternalIdentityEntity {
    @PrimaryGeneratedColumn({ type: AUTH_PRIMARY_TYPE, name: "external_identity_id" })
    externalIdentityId: string;

    @Column({ type: "bigint", name: "identity_domain_id" })
    @Index()
    identityDomainId: string;

    @Column({ type: "bigint", name: "connection_id" })
    @Index()
    connectionId: string;

    @Column({ ...clientUserIdColumn, name: "user_id" })
    @Index()
    userId: string;

    @Column({ type: "varchar", length: 191 })
    issuer: string;

    @Column({ type: "varchar", length: 191 })
    subject: string;

    @Column({ type: "datetime", name: "verified_at" })
    verifiedAt: Date;

    @Column({ type: "datetime", nullable: true, name: "last_authenticated_at" })
    lastAuthenticatedAt: Date | null;

    /** email/nickname/avatar 等白名单资料快照，永不参与身份唯一性判断。 */
    @Column({ type: "simple-json", nullable: true, name: "profile_snapshot" })
    profileSnapshot: Record<string, unknown> | null;

    @CreateDateColumn({ type: "datetime", name: "created_at" })
    createdAt: Date;

    @UpdateDateColumn({ type: "datetime", name: "updated_at" })
    updatedAt: Date;

    @ManyToOne(() => AuthIdentityDomainEntity, { onDelete: "RESTRICT" })
    @JoinColumn({ name: "identity_domain_id" })
    identityDomain: AuthIdentityDomainEntity;

    @ManyToOne(() => AuthConnectionEntity, (connection) => connection.externalIdentities, { onDelete: "RESTRICT" })
    @JoinColumn({ name: "connection_id" })
    connection: AuthConnectionEntity;

    @ManyToOne(() => ClientUserEntity, { onDelete: "CASCADE" })
    @JoinColumn({ name: "user_id" })
    user: ClientUserEntity;
}
