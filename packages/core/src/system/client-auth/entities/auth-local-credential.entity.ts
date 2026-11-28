import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";
import { AuthExternalIdentityEntity } from "./auth-external-identity.entity";

const AUTH_PRIMARY_TYPE = process.env.DATABASE_PROVIDER === "sqlite" || (!process.env.DATABASE_PROVIDER && !process.env.DATABASE_HOST) ? "integer" : "bigint";

/**
 * One-way local password material, owned by Auth rather than ClientUser.
 * The hash is intentionally not encrypted: password verification needs a
 * password-hash function, never decryption. `hashVersion` enables safe rehash.
 */
@Entity("op_auth_local_credential")
@Index(["externalIdentityId"], { unique: true })
export class AuthLocalCredentialEntity {
    @PrimaryGeneratedColumn({ type: AUTH_PRIMARY_TYPE, name: "local_credential_id" })
    localCredentialId: string;

    @Column({ type: "bigint", name: "external_identity_id" })
    externalIdentityId: string;

    @Column({ type: "varchar", length: 255, name: "password_hash" })
    passwordHash: string;

    @Column({ type: "int", default: 1, name: "hash_version" })
    hashVersion: number;

    @Column({ type: "datetime", name: "password_changed_at" })
    passwordChangedAt: Date;

    @Column({ type: "boolean", default: false, name: "must_change" })
    mustChange: boolean;

    @CreateDateColumn({ type: "datetime", name: "created_at" })
    createdAt: Date;

    @UpdateDateColumn({ type: "datetime", name: "updated_at" })
    updatedAt: Date;

    @ManyToOne(() => AuthExternalIdentityEntity, { onDelete: "CASCADE" })
    @JoinColumn({ name: "external_identity_id" })
    externalIdentity: AuthExternalIdentityEntity;
}
