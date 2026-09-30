import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";

const AUTH_PRIMARY_TYPE = process.env.DATABASE_PROVIDER === "sqlite" || (!process.env.DATABASE_PROVIDER && !process.env.DATABASE_HOST) ? "integer" : "bigint";

export enum AuthIntegrationMode {
    MANUAL = "manual",
    MANAGED = "managed",
}

export enum AuthIntegrationStatus {
    ACTIVE = "active",
    DEGRADED = "degraded",
    DISABLED = "disabled",
}

/** A provider-owned account/project used to discover one or more runtime Connections. */
@Entity("op_auth_provider_integration")
export class AuthProviderIntegrationEntity {
    @PrimaryGeneratedColumn({ type: AUTH_PRIMARY_TYPE, name: "integration_id" })
    integrationId: string;

    @Column({ type: "varchar", length: 64, unique: true, name: "integration_key" })
    integrationKey: string;

    @Column({ type: "varchar", length: 100, name: "display_name", default: "" })
    displayName: string;

    @Column({ type: "varchar", length: 64, name: "provider_kind" })
    @Index()
    providerKind: string;

    @Column({ type: "simple-enum", enum: AuthIntegrationMode, default: AuthIntegrationMode.MANUAL })
    mode: AuthIntegrationMode;

    @Column({ type: "varchar", length: 100, default: "system", name: "owner_scope" })
    ownerScope: string;

    @Column({ type: "varchar", length: 191, nullable: true, name: "provisioning_credential_ref" })
    provisioningCredentialRef: string | null;

    @Column({ type: "simple-enum", enum: AuthIntegrationStatus, default: AuthIntegrationStatus.ACTIVE })
    @Index()
    status: AuthIntegrationStatus;

    @Column({ type: "boolean", default: true })
    enabled: boolean;

    @Column({ type: "int", default: 1, name: "session_version" })
    sessionVersion: number;

    @Column({ type: "simple-json", nullable: true, name: "public_config" })
    publicConfig: Record<string, unknown> | null;

    @Column({ type: "varchar", length: 191, nullable: true, name: "credential_ref" })
    credentialRef: string | null;

    @Column({ type: "int", default: 1, name: "credential_version" })
    credentialVersion: number;

    @Column({ type: "datetime", nullable: true, name: "last_discovered_at" })
    lastDiscoveredAt: Date | null;

    @Column({ type: "datetime", nullable: true, name: "last_verified_at" })
    lastVerifiedAt: Date | null;

    @Column({ type: "varchar", length: 32, nullable: true, name: "sync_status" })
    syncStatus: string | null;

    @Column({ type: "varchar", length: 128, nullable: true, name: "config_fingerprint" })
    configFingerprint: string | null;

    @Column({ type: "simple-json", nullable: true, name: "discovery_snapshot" })
    discoverySnapshot: Record<string, unknown> | null;

    @Column({ type: "text", nullable: true, name: "failure_summary" })
    failureSummary: string | null;

    @CreateDateColumn({ type: "datetime", name: "created_at" })
    createdAt: Date;

    @UpdateDateColumn({ type: "datetime", name: "updated_at" })
    updatedAt: Date;
}
