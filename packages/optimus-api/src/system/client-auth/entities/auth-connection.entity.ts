import { Column, CreateDateColumn, Entity, Index, OneToMany, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";
import { AuthExternalIdentityEntity } from "./auth-external-identity.entity";
import { AuthRealmConnectionEntity } from "./auth-realm-connection.entity";

const AUTH_PRIMARY_TYPE = process.env.DATABASE_PROVIDER === "sqlite" || (!process.env.DATABASE_PROVIDER && !process.env.DATABASE_HOST) ? "integer" : "bigint";

export enum AuthConnectionResourceKind {
    STANDARD = "standard",
    TEST = "test",
}

export type AuthMethodKind = string;
export const AuthMethodKind = { GOOGLE: "google", PASSWORD: "password", FEDERATED: "federated" } as const;

/** 一个开发者实际拥有的身份源账号配置，例如某个 Supabase Project 或 Auth0 Tenant。 */
@Entity("op_auth_connection")
export class AuthConnectionEntity {
    @PrimaryGeneratedColumn({ type: AUTH_PRIMARY_TYPE, name: "connection_id" })
    connectionId: string;

    @Column({ type: "varchar", length: 64, unique: true, name: "connection_key" })
    connectionKey: string;

    /** 已 allowlist 的 Driver 标识；Driver 是代码，Connection 是配置。 */
    @Column({ type: "varchar", length: 100, name: "display_name", default: "" })
    displayName: string;

    @Column({ type: "varchar", length: 64, name: "driver_key" })
    @Index()
    driverKey: string;

    /** D9：方式不持标量应用归属——方式对应用的关联只经发布关系（op_auth_realm_connection）。 */

    /** User-facing method identity; token-exchange-only Drivers may have no public method. */
    @Column({ type: "varchar", length: 32, nullable: true, name: "method_kind" })
    @Index()
    methodKind: AuthMethodKind | null;

    @Column({ type: "varchar", length: 100, default: "system", name: "owner_scope" })
    ownerScope: string;

    /** Test resources stay out of the default operator list and Realm picker. */
    @Column({ type: "simple-enum", enum: AuthConnectionResourceKind, default: AuthConnectionResourceKind.STANDARD, name: "resource_kind" })
    @Index()
    resourceKind: AuthConnectionResourceKind;

    /** Archive is reversible and preserves referenced identity/session/audit history. */
    @Column({ type: "datetime", nullable: true, name: "archived_at" })
    @Index()
    archivedAt: Date | null;

    @Column({ type: "varchar", length: 64, nullable: true, name: "archived_by" })
    archivedBy: string | null;

    @Column({ type: "bigint", nullable: true, name: "integration_id" })
    @Index()
    integrationId: string | null;

    @Column({ type: "varchar", length: 191, nullable: true, name: "upstream_method_key" })
    upstreamMethodKey: string | null;

    @Column({ type: "int", default: 1, name: "session_version" })
    sessionVersion: number;

    @Column({ type: "simple-json", nullable: true, name: "session_policy" })
    sessionPolicy: { requireProviderLease?: boolean } | null;

    @Column({ type: "simple-json", nullable: true, name: "readiness_snapshot" })
    readinessSnapshot: { configFingerprint?: string; lastSuccessfulAuthAt?: string; lastCheckAt?: string; status?: string; reasonCode?: string } | null;

    @Column({ type: "varchar", length: 128, nullable: true, name: "config_fingerprint" })
    configFingerprint: string | null;

    /** Secret Store 的不透明引用；永不存放或返回 Provider 密钥本身。 */
    @Column({ type: "varchar", length: 191, nullable: true, name: "credential_ref" })
    credentialRef: string | null;

    @Column({ type: "int", default: 1, name: "credential_version" })
    credentialVersion: number;

    /** issuer、audience、Project URL 等可安全展示的配置。 */
    @Column({ type: "simple-json", nullable: true, name: "public_config" })
    publicConfig: Record<string, unknown> | null;

    @Column({ type: "boolean", default: true })
    @Index()
    enabled: boolean;

    @CreateDateColumn({ type: "datetime", name: "created_at" })
    createdAt: Date;

    @UpdateDateColumn({ type: "datetime", name: "updated_at" })
    updatedAt: Date;

    @OneToMany(() => AuthRealmConnectionEntity, (binding) => binding.connection)
    realmBindings: AuthRealmConnectionEntity[];

    @OneToMany(() => AuthExternalIdentityEntity, (identity) => identity.connection)
    externalIdentities: AuthExternalIdentityEntity[];
}
