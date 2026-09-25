import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";
import { ClientUserEntity } from "../../../business/client-user/entities/client-user.entity";
import { AuthConnectionEntity } from "./auth-connection.entity";
import { AuthIdentityDomainEntity } from "./auth-identity-domain.entity";
import { AuthLocalIdentifierKind } from "./auth-local-identifier.types";

const AUTH_PRIMARY_TYPE = process.env.DATABASE_PROVIDER === "sqlite" || (!process.env.DATABASE_PROVIDER && !process.env.DATABASE_HOST) ? "integer" : "bigint";

/**
 * Auth-owned, domain-scoped lookup of a local login identifier.
 *
 * `lookupDigest` is a keyed deterministic digest, not a plaintext email/phone.
 * `encryptedValue` is optional display/verification material and must be encrypted
 * by the owning store before persistence. Business user profiles never query this.
 */
@Entity("op_auth_local_identifier")
@Index(["identityDomainId", "connectionId", "identifierKind", "lookupDigest"], { unique: true })
@Index(["userId", "enabled"])
export class AuthLocalIdentifierEntity {
    @PrimaryGeneratedColumn({ type: AUTH_PRIMARY_TYPE, name: "local_identifier_id" })
    localIdentifierId: string;

    @Column({ type: "bigint", name: "identity_domain_id" })
    @Index()
    identityDomainId: string;

    @Column({ type: "bigint", name: "connection_id" })
    @Index()
    connectionId: string;

    @Column({ type: "bigint", name: "user_id" })
    userId: string;

    @Column({ type: "simple-enum", enum: AuthLocalIdentifierKind, name: "identifier_kind" })
    identifierKind: AuthLocalIdentifierKind;

    /** HMAC/peppered lookup digest; never a reversible credential. */
    @Column({ type: "varchar", length: 64, name: "lookup_digest" })
    lookupDigest: string;

    /** Optional encrypted canonical value for verified-contact workflows. */
    @Column({ type: "text", nullable: true, name: "encrypted_value" })
    encryptedValue: string | null;

    @Column({ type: "int", default: 1, name: "lookup_key_version" })
    lookupKeyVersion: number;

    @Column({ type: "datetime", nullable: true, name: "verified_at" })
    verifiedAt: Date | null;

    @Column({ type: "boolean", default: true })
    enabled: boolean;

    @CreateDateColumn({ type: "datetime", name: "created_at" })
    createdAt: Date;

    @UpdateDateColumn({ type: "datetime", name: "updated_at" })
    updatedAt: Date;

    @ManyToOne(() => AuthIdentityDomainEntity, { onDelete: "RESTRICT" })
    @JoinColumn({ name: "identity_domain_id" })
    identityDomain: AuthIdentityDomainEntity;

    @ManyToOne(() => AuthConnectionEntity, { onDelete: "RESTRICT" })
    @JoinColumn({ name: "connection_id" })
    connection: AuthConnectionEntity;

    @ManyToOne(() => ClientUserEntity, { onDelete: "CASCADE" })
    @JoinColumn({ name: "user_id" })
    user: ClientUserEntity;
}
