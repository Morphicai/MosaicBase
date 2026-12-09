import { Column, CreateDateColumn, Entity, Index, PrimaryColumn, UpdateDateColumn } from "typeorm";

export type GitHubAppFlowState = "creating" | "converting" | "created" | "installing" | "installed" | "revoked" | "expired" | "unconfirmed";

@Entity("op_repo_github_app")
@Index("uq_repo_github_create_state", ["createStateHash"], { unique: true })
@Index("uq_repo_github_setup_state", ["setupStateHash"], { unique: true })
@Index("uq_repo_github_installation", ["installationId"], { unique: true })
@Index("uq_repo_github_connection", ["connectionId"], { unique: true })
export class GitHubAppFlowEntity {
    @PrimaryColumn({ type: "varchar", length: 36 }) id: string;
    @CreateDateColumn({ name: "created_at", type: "datetime" }) createdAt: Date;
    @UpdateDateColumn({ name: "updated_at", type: "datetime" }) updatedAt: Date;
    @Column({ type: "varchar", length: 64 }) name: string;
    @Column({ type: "varchar", length: 255 }) organization: string;
    @Column({ name: "public_api_url", type: "varchar", length: 1024 }) publicApiUrl: string;
    @Column({ name: "admin_origin", type: "varchar", length: 512 }) adminOrigin: string;
    @Column({ name: "operators_json", type: "simple-json" }) operators: string[];
    @Column({ name: "webhook_enabled", type: "boolean" }) webhookEnabled: boolean;
    @Column({ name: "webhook_url", type: "varchar", length: 1024 }) webhookUrl: string;
    @Column({ name: "create_state_hash", type: "varchar", length: 64 }) createStateHash: string;
    @Column({ name: "setup_state_hash", type: "varchar", length: 64 }) setupStateHash: string;
    @Column({ type: "varchar", length: 24 }) state: GitHubAppFlowState;
    @Column({ name: "app_id", type: "varchar", length: 32, nullable: true }) appId: string | null;
    @Column({ name: "app_slug", type: "varchar", length: 128, nullable: true }) appSlug: string | null;
    @Column({ name: "client_id", type: "varchar", length: 128, nullable: true }) clientId: string | null;
    @Column({ name: "private_key_ref", type: "varchar", length: 128, nullable: true }) privateKeyRef: string | null;
    @Column({ name: "webhook_secret_ref", type: "varchar", length: 128, nullable: true }) webhookSecretRef: string | null;
    @Column({ name: "client_secret_ref", type: "varchar", length: 128, nullable: true }) clientSecretRef: string | null;
    @Column({ name: "installation_id", type: "varchar", length: 32, nullable: true }) installationId: string | null;
    @Column({ name: "connection_id", type: "varchar", length: 36, nullable: true }) connectionId: string | null;
    @Column({ name: "last_error", type: "varchar", length: 64, nullable: true }) lastError: string | null;
    @Column({ name: "expires_at", type: "datetime" }) expiresAt: Date;
    @Column({ name: "converted_at", type: "datetime", nullable: true }) convertedAt: Date | null;
    @Column({ name: "installed_at", type: "datetime", nullable: true }) installedAt: Date | null;
    @Column({ name: "created_by", type: "varchar", length: 64 }) createdBy: string;
}
