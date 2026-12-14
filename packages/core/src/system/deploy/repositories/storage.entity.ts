import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, UpdateDateColumn } from "typeorm";
import type { RepositoryProviderKind } from "@mosaic-base/repository-provider";
import { GitHubAppFlowEntity } from "./github-app.entity";

export interface RepositoryNamespaceIdentity {
    id: string;
    instanceId: string;
    kind: string;
    path: string;
    parentId: string | null;
    depth: number;
}

export function isRepositoryConnectionRevoked(code: string | null): boolean {
    return code === "AUTHENTICATION_FAILED" || code === "GITHUB_APP_REVOKED";
}

export type RepositoryGrantState = "pending" | "registered" | "verified" | "revoke-pending" | "revoked";

abstract class RepositoryRecord {
    @PrimaryColumn({ type: "varchar", length: 36 }) id: string;
    @CreateDateColumn({ name: "created_at", type: "datetime" }) createdAt: Date;
    @UpdateDateColumn({ name: "updated_at", type: "datetime" }) updatedAt: Date;
}

@Entity("op_repo_connection")
@Index("uq_repo_connection_name", ["name"], { unique: true })
@Index("uq_repo_connection_instance", ["provider", "instanceKey"], { unique: true })
export class RepositoryConnectionEntity extends RepositoryRecord {
    @Column({ type: "varchar", length: 64 }) name: string;
    @Column({ type: "varchar", length: 16 }) provider: RepositoryProviderKind;
    @Column({ name: "base_url", type: "varchar", length: 255 }) baseUrl: string;
    @Column({ name: "instance_key", type: "varchar", length: 64 }) instanceKey: string;
    @Column({ name: "instance_id", type: "varchar", length: 36 }) instanceId: string;
    @Column({ name: "auth_mode", type: "varchar", length: 24 }) authMode: "access-token" | "github-app";
    @Column({ name: "credential_ref", type: "varchar", length: 128 }) credentialRef: string;
    @Column({ name: "namespaces_json", type: "simple-json" }) namespaces: RepositoryNamespaceIdentity[];
    @Column({ name: "operators_json", type: "simple-json" }) operators: string[];
    @Column({ name: "identity_id", type: "varchar", length: 32 }) identityId: string;
    @Column({ name: "identity_name", type: "varchar", length: 128 }) identityName: string;
    @Column({ type: "boolean", default: true }) enabled: boolean;
    @Column({ name: "last_checked_at", type: "datetime", nullable: true }) lastCheckedAt: Date | null;
    @Column({ name: "last_check_code", type: "varchar", length: 40, nullable: true }) lastCheckCode: string | null;
    @Column({ name: "created_by", type: "varchar", length: 64 }) createdBy: string;
}

@Entity("op_managed_repository")
@Index("uq_managed_repo_remote", ["instanceKey", "remoteId"], { unique: true })
@Index("idx_managed_repo_connection", ["connectionId", "namespaceId"])
export class ManagedRepositoryEntity extends RepositoryRecord {
    @Column({ name: "connection_id", type: "varchar", length: 36 }) connectionId: string;
    @ManyToOne(() => RepositoryConnectionEntity, { nullable: false, onDelete: "RESTRICT" })
    @JoinColumn({ name: "connection_id" }) connection?: RepositoryConnectionEntity;
    @Column({ name: "instance_key", type: "varchar", length: 64 }) instanceKey: string;
    @Column({ name: "remote_id", type: "varchar", length: 32 }) remoteId: string;
    @Column({ name: "namespace_id", type: "varchar", length: 32 }) namespaceId: string;
    @Column({ name: "namespace_path", type: "varchar", length: 255 }) namespacePath: string;
    @Column({ name: "namespace_kind", type: "varchar", length: 32 }) namespaceKind: string;
    @Column({ name: "namespace_parent_id", type: "varchar", length: 64, nullable: true }) namespaceParentId: string | null;
    @Column({ name: "namespace_depth", type: "int" }) namespaceDepth: number;
    @Column({ type: "varchar", length: 128 }) name: string;
    @Column({ type: "varchar", length: 512 }) path: string;
    @Column({ type: "text" }) description: string;
    @Column({ type: "varchar", length: 16 }) visibility: "private" | "internal" | "public";
    @Column({ name: "ssh_url", type: "varchar", length: 1024 }) sshUrl: string;
    @Column({ name: "web_url", type: "varchar", length: 1024 }) webUrl: string;
    @Column({ name: "default_branch", type: "varchar", length: 255, nullable: true }) defaultBranch: string | null;
    @Column({ type: "boolean", default: false }) archived: boolean;
    @Column({ type: "boolean", default: true }) bound: boolean;
    @Column({ name: "last_checked_at", type: "datetime" }) lastCheckedAt: Date;
    @Column({ name: "created_by", type: "varchar", length: 64 }) createdBy: string;
}

@Entity("op_repo_grant")
@Index("uq_repo_grant_target", ["repositoryId", "targetId"], { unique: true })
@Index("idx_repo_grant_target", ["targetId"])
export class RepositoryGrantEntity extends RepositoryRecord {
    @Column({ name: "repository_id", type: "varchar", length: 36 }) repositoryId: string;
    @ManyToOne(() => ManagedRepositoryEntity, { nullable: false, onDelete: "RESTRICT" })
    @JoinColumn({ name: "repository_id" }) repository?: ManagedRepositoryEntity;
    // The existing deploy target uses a soft reference so historical records survive target removal.
    @Column({ name: "target_id", type: "varchar", length: 32 }) targetId: string;
    @Column({ type: "varchar", length: 24 }) state: RepositoryGrantState;
    @Column({ name: "current_version", type: "int" }) currentVersion: number;
    @Column({ name: "verified_at", type: "datetime", nullable: true }) verifiedAt: Date | null;
    @Column({ name: "last_operation_code", type: "varchar", length: 40, nullable: true }) lastOperationCode: string | null;
    @Column({ name: "operation_token", type: "varchar", length: 36, nullable: true }) operationToken: string | null;
    @Column({ name: "operation_until", type: "datetime", nullable: true }) operationUntil: Date | null;
    @Column({ name: "created_by", type: "varchar", length: 64 }) createdBy: string;
}

@Entity("op_repo_grant_key")
@Index("uq_repo_grant_key_version", ["grantId", "version"], { unique: true })
export class RepositoryGrantKeyEntity extends RepositoryRecord {
    @Column({ name: "grant_id", type: "varchar", length: 36 }) grantId: string;
    @ManyToOne(() => RepositoryGrantEntity, { nullable: false, onDelete: "RESTRICT" })
    @JoinColumn({ name: "grant_id" }) grant?: RepositoryGrantEntity;
    @Column({ type: "int" }) version: number;
    @Column({ name: "remote_key_id", type: "varchar", length: 32, nullable: true }) remoteKeyId: string | null;
    @Column({ type: "varchar", length: 128 }) title: string;
    @Column({ name: "public_key", type: "text" }) publicKey: string;
    @Column({ type: "varchar", length: 64 }) fingerprint: string;
    @Column({ name: "private_key_ref", type: "varchar", length: 128 }) privateKeyRef: string;
    @Column({ type: "varchar", length: 24 }) state: "pending" | "registered" | "revoked";
}

@Entity("op_repo_create_receipt")
@Index("uq_repo_create_receipt", ["connectionId", "createdBy", "requestId"], { unique: true })
export class RepositoryCreateReceiptEntity extends RepositoryRecord {
    @Column({ name: "connection_id", type: "varchar", length: 36 }) connectionId: string;
    @ManyToOne(() => RepositoryConnectionEntity, { nullable: false, onDelete: "RESTRICT" })
    @JoinColumn({ name: "connection_id" }) connection?: RepositoryConnectionEntity;
    @Column({ name: "created_by", type: "varchar", length: 64 }) createdBy: string;
    @Column({ name: "request_id", type: "varchar", length: 64 }) requestId: string;
    @Column({ name: "params_digest", type: "varchar", length: 64 }) paramsDigest: string;
    @Column({ name: "namespace_id", type: "varchar", length: 32 }) namespaceId: string;
    @Column({ name: "repository_name", type: "varchar", length: 128 }) repositoryName: string;
    @Column({ name: "repository_id", type: "varchar", length: 36, nullable: true }) repositoryId: string | null;
    @Column({ name: "remote_id", type: "varchar", length: 32, nullable: true }) remoteId: string | null;
    @Column({ type: "varchar", length: 24 }) state: "pending" | "unconfirmed" | "created" | "rejected";
    @Column({ name: "failure_code", type: "varchar", length: 40, nullable: true }) failureCode: string | null;
}

@Entity("op_repo_identity_reconciliation")
export class RepositoryIdentityReconciliationEntity {
    @PrimaryColumn({ type: "varchar", length: 36 }) id: string;
    @CreateDateColumn({ name: "created_at", type: "datetime" }) createdAt: Date;
    @Column({ name: "resource_type", type: "varchar", length: 16 }) resourceType: "connection" | "repository";
    @Column({ name: "resource_id", type: "varchar", length: 36 }) resourceId: string;
    @Column({ type: "varchar", length: 64 }) code: string;
    @Column({ type: "varchar", length: 16, default: "open" }) state: "open" | "resolved";
}

export const REPOSITORY_ENTITIES = [RepositoryConnectionEntity, ManagedRepositoryEntity, RepositoryGrantEntity,
    RepositoryGrantKeyEntity, RepositoryCreateReceiptEntity, GitHubAppFlowEntity, RepositoryIdentityReconciliationEntity];
