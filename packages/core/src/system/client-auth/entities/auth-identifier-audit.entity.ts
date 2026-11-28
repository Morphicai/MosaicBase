import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from "typeorm";
import { ClientUserEntity, clientUserIdColumn } from "../../../business/client-user/entities/client-user.entity";
import { AuthIdentityDomainEntity } from "./auth-identity-domain.entity";
import { AuthAccountIdentifierKind } from "./auth-account-identifier.types";

const AUTH_PRIMARY_TYPE = process.env.DATABASE_PROVIDER === "sqlite" || (!process.env.DATABASE_PROVIDER && !process.env.DATABASE_HOST) ? "integer" : "bigint";

/** Immutable ownership events contain digests and user IDs, never plaintext contact values. */
@Entity("op_auth_identifier_audit")
@Index(["identityDomainId", "identifierKind", "lookupDigest"])
export class AuthIdentifierAuditEntity {
    @PrimaryGeneratedColumn({ type: AUTH_PRIMARY_TYPE, name: "identifier_audit_id" })
    identifierAuditId: string;

    @Column({ type: "bigint", name: "identity_domain_id" })
    identityDomainId: string;

    @Column({ type: "varchar", length: 16, name: "identifier_kind" })
    identifierKind: AuthAccountIdentifierKind;

    @Column({ type: "varchar", length: 64, name: "lookup_digest" })
    lookupDigest: string;

    @Column({ ...clientUserIdColumn, name: "actor_user_id" })
    @Index()
    actorUserId: string;

    @Column({ ...clientUserIdColumn, nullable: true, name: "owner_user_id" })
    ownerUserId: string | null;

    @Column({ type: "varchar", length: 32 })
    action: "bound" | "unbound" | "replaced" | "dispute_opened" | "dispute_reviewed";

    @Column({ type: "varchar", length: 64 })
    reason: string;

    @Column({ type: "bigint", nullable: true, name: "related_audit_id" })
    @Index({ unique: true })
    relatedAuditId: string | null;

    @Column({ type: "varchar", length: 64, nullable: true, name: "admin_actor_id" })
    adminActorId: string | null;

    @CreateDateColumn({ type: "datetime", name: "created_at" })
    createdAt: Date;

    @ManyToOne(() => AuthIdentityDomainEntity, { onDelete: "RESTRICT" })
    @JoinColumn({ name: "identity_domain_id" })
    identityDomain: AuthIdentityDomainEntity;

    @ManyToOne(() => ClientUserEntity, { onDelete: "RESTRICT" })
    @JoinColumn({ name: "actor_user_id" })
    actorUser: ClientUserEntity;
}
