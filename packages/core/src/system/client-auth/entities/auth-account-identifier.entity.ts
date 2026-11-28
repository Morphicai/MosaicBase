import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";
import { ClientUserEntity, clientUserIdColumn } from "../../../business/client-user/entities/client-user.entity";
import { AuthIdentityDomainEntity } from "./auth-identity-domain.entity";
import { AuthAccountIdentifierKind } from "./auth-account-identifier.types";

const AUTH_PRIMARY_TYPE = process.env.DATABASE_PROVIDER === "sqlite" || (!process.env.DATABASE_PROVIDER && !process.env.DATABASE_HOST) ? "integer" : "bigint";

/** Only current, proven login aliases belong here; pending claims remain in Auth transactions. */
@Entity("op_auth_account_identifier")
@Index(["identityDomainId", "identifierKind", "lookupDigest"], { unique: true })
@Index(["userId"])
export class AuthAccountIdentifierEntity {
    @PrimaryGeneratedColumn({ type: AUTH_PRIMARY_TYPE, name: "account_identifier_id" })
    accountIdentifierId: string;

    @Column({ type: "bigint", name: "identity_domain_id" })
    @Index()
    identityDomainId: string;

    @Column({ ...clientUserIdColumn, name: "user_id" })
    userId: string;

    @Column({ type: "simple-enum", enum: AuthAccountIdentifierKind, name: "identifier_kind" })
    identifierKind: AuthAccountIdentifierKind;

    @Column({ type: "varchar", length: 64, name: "lookup_digest" })
    lookupDigest: string;

    @Column({ type: "int", name: "lookup_key_version" })
    lookupKeyVersion: number;

    @Column({ type: "text", nullable: true, name: "encrypted_value" })
    encryptedValue: string | null;

    @Column({ type: "varchar", length: 100, name: "proof_source" })
    proofSource: string;

    @Column({ type: "varchar", length: 64, name: "proof_method" })
    proofMethod: string;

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
