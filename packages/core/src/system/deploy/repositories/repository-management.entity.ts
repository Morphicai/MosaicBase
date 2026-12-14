import { Column, CreateDateColumn, Entity, Index, PrimaryColumn, UpdateDateColumn } from "typeorm";

abstract class ManagementRecord {
    @PrimaryColumn({ type: "varchar", length: 36 }) id: string;
    @CreateDateColumn({ name: "created_at", type: "datetime" }) createdAt: Date;
    @UpdateDateColumn({ name: "updated_at", type: "datetime" }) updatedAt: Date;
}

/** 就绪后仓库管理的命令幂等记录:与接入流程的命令表分离,不依附 flow。 */
@Entity("op_repo_management_command")
@Index("uq_repo_management_command", ["actorId", "clientId", "commandId"], { unique: true })
export class RepositoryManagementCommandEntity extends ManagementRecord {
    @Column({ name: "actor_id", type: "varchar", length: 64 }) actorId: string;
    @Column({ name: "client_id", type: "varchar", length: 256 }) clientId: string;
    @Column({ name: "command_id", type: "varchar", length: 36 }) commandId: string;
    @Column({ name: "resource_type", type: "varchar", length: 16 }) resourceType: "connection" | "repository";
    @Column({ name: "resource_id", type: "varchar", length: 36 }) resourceId: string;
    @Column({ type: "varchar", length: 16 }) action: string;
    @Column({ type: "varchar", length: 64 }) fingerprint: string;
    @Column({ type: "varchar", length: 16 }) state: "pending" | "completed" | "failed";
    @Column({ name: "result_json", type: "simple-json", nullable: true }) result: Record<string, unknown> | null;
    @Column({ name: "failure_code", type: "varchar", length: 64, nullable: true }) failureCode: string | null;
    @Column({ name: "completed_at", type: "datetime", nullable: true }) completedAt: Date | null;
}

/** 已就绪 token 连接重新授权用的一次性登记票据;票据本身就是 CSRF 令牌,只保存哈希。 */
@Entity("op_repo_credential_ticket")
export class RepositoryCredentialTicketEntity extends ManagementRecord {
    @Column({ name: "token_hash", type: "varchar", length: 64 }) tokenHash: string;
    @Column({ name: "connection_id", type: "varchar", length: 36 }) connectionId: string;
    @Column({ name: "actor_id", type: "varchar", length: 64 }) actorId: string;
    @Column({ name: "client_id", type: "varchar", length: 256 }) clientId: string;
    @Column({ type: "varchar", length: 16 }) state: "active" | "consumed";
    @Column({ name: "result_json", type: "simple-json", nullable: true }) result: Record<string, unknown> | null;
    @Column({ name: "expires_at", type: "datetime" }) expiresAt: Date;
    @Column({ name: "consumed_at", type: "datetime", nullable: true }) consumedAt: Date | null;
}

export const REPOSITORY_MANAGEMENT_ENTITIES = [RepositoryManagementCommandEntity, RepositoryCredentialTicketEntity];
