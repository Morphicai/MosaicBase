import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";
import { ClientUserEntity, clientUserIdColumn } from "../../../business/client-user/entities/client-user.entity";
import { AuthIdentityDomainEntity } from "./auth-identity-domain.entity";

const AUTH_PRIMARY_TYPE = process.env.DATABASE_PROVIDER === "sqlite" || (!process.env.DATABASE_PROVIDER && !process.env.DATABASE_HOST) ? "integer" : "bigint";

/** Verified upstream subject shared across reviewed provider paths, such as Google iss + sub. */
@Entity("op_auth_canonical_identity")
@Index(["identityDomainId", "canonicalIssuer", "canonicalSubject"], { unique: true })
@Index(["userId"])
export class AuthCanonicalIdentityEntity {
    @PrimaryGeneratedColumn({ type: AUTH_PRIMARY_TYPE, name: "canonical_identity_id" })
    canonicalIdentityId: string;

    @Column({ type: "bigint", name: "identity_domain_id" })
    @Index()
    identityDomainId: string;

    @Column({ ...clientUserIdColumn, name: "user_id" })
    userId: string;

    @Column({ type: "varchar", length: 191, name: "canonical_issuer" })
    canonicalIssuer: string;

    @Column({ type: "varchar", length: 191, name: "canonical_subject" })
    canonicalSubject: string;

    @Column({ type: "varchar", length: 100, name: "proof_source" })
    proofSource: string;

    @Column({ type: "datetime", name: "verified_at" })
    verifiedAt: Date;

    @CreateDateColumn({ type: "datetime", name: "created_at" })
    createdAt: Date;

    @UpdateDateColumn({ type: "datetime", name: "updated_at" })
    updatedAt: Date;

    @ManyToOne(() => AuthIdentityDomainEntity, { onDelete: "RESTRICT" })
    @JoinColumn({ name: "identity_domain_id" })
    identityDomain: AuthIdentityDomainEntity;

    @ManyToOne(() => ClientUserEntity, { onDelete: "CASCADE" })
    @JoinColumn({ name: "user_id" })
    user: ClientUserEntity;
}
