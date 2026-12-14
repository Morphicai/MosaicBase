import { Column, CreateDateColumn, Entity, Index, PrimaryColumn, UpdateDateColumn } from "typeorm";

/** Provider details only. OnboardingFlowEntity is the sole create/install/revoke state source. */
@Entity("op_repo_github_app_detail")
@Index("uq_repo_github_detail_installation", ["installationId"], { unique: true })
@Index("uq_repo_github_detail_connection", ["connectionId"], { unique: true })
export class GitHubAppFlowEntity {
    @PrimaryColumn({ type: "varchar", length: 36 }) id: string;
    @CreateDateColumn({ name: "created_at", type: "datetime" }) createdAt: Date;
    @UpdateDateColumn({ name: "updated_at", type: "datetime" }) updatedAt: Date;
    @Column({ name: "app_id", type: "varchar", length: 32, nullable: true }) appId: string | null;
    @Column({ name: "app_slug", type: "varchar", length: 128, nullable: true }) appSlug: string | null;
    @Column({ name: "client_id", type: "varchar", length: 128, nullable: true }) clientId: string | null;
    @Column({ name: "private_key_ref", type: "varchar", length: 128, nullable: true }) privateKeyRef: string | null;
    @Column({ name: "webhook_secret_ref", type: "varchar", length: 128, nullable: true }) webhookSecretRef: string | null;
    @Column({ name: "client_secret_ref", type: "varchar", length: 128, nullable: true }) clientSecretRef: string | null;
    @Column({ name: "installation_id", type: "varchar", length: 32, nullable: true }) installationId: string | null;
    @Column({ name: "connection_id", type: "varchar", length: 36, nullable: true }) connectionId: string | null;
    @Column({ name: "converted_at", type: "datetime", nullable: true }) convertedAt: Date | null;
    @Column({ name: "installed_at", type: "datetime", nullable: true }) installedAt: Date | null;
}

export function isGitHubAppArchived(flow: { context: Record<string, unknown> | null } | undefined): boolean {
    return typeof flow?.context?.githubAppArchivedAt === "string";
}

export type GitHubAppOptions = {
    name: string;
    organization: string;
    publicApiUrl: string;
    adminOrigin: string;
    operatorIds: string[];
    webhookEnabled: boolean;
    webhookUrl: string;
};
