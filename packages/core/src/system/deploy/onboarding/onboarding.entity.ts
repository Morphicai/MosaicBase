import { Column, CreateDateColumn, Entity, Index, PrimaryColumn, UpdateDateColumn } from "typeorm";
import type { RepositoryProviderKind } from "@mosaic-base/repository-provider";

export type OnboardingResourceType = "repository" | "target";
export type OnboardingFlowState = "STARTED" | "WAITING_EXTERNAL_AUTHORIZATION" | "CREDENTIAL_STORED"
    | "IDENTITY_VERIFIED" | "SCOPE_CONFIGURED" | "READY" | "EXPIRED" | "REVOKED" | "DISABLED" | "FAILED";

abstract class OnboardingRecord {
    @PrimaryColumn({ type: "varchar", length: 36 }) id: string;
    @CreateDateColumn({ name: "created_at", type: "datetime" }) createdAt: Date;
    @UpdateDateColumn({ name: "updated_at", type: "datetime" }) updatedAt: Date;
}

@Entity("op_onboarding_flow")
@Index("idx_onboarding_actor_client", ["createdBy", "clientId"])
@Index("uq_onboarding_repository_connection", ["connectionId"], { unique: true })
@Index("uq_onboarding_target", ["targetId"], { unique: true })
export class OnboardingFlowEntity extends OnboardingRecord {
    @Column({ name: "resource_type", type: "varchar", length: 16 }) resourceType: OnboardingResourceType;
    @Column({ name: "provider_kind", type: "varchar", length: 16, nullable: true }) providerKind: RepositoryProviderKind | null;
    @Column({ name: "driver_key", type: "varchar", length: 64, nullable: true }) driverKey: string | null;
    @Column({ type: "varchar", length: 32 }) strategy: string;
    @Column({ name: "instance_id", type: "varchar", length: 36 }) instanceId: string;
    @Column({ name: "flow_version", type: "int" }) flowVersion: number;
    @Column({ name: "catalog_revision", type: "varchar", length: 64 }) catalogRevision: string;
    @Column({ type: "int" }) revision: number;
    @Column({ type: "varchar", length: 40 }) state: OnboardingFlowState;
    @Column({ name: "resume_state", type: "varchar", length: 40, nullable: true }) resumeState: OnboardingFlowState | null;
    @Column({ name: "failure_code", type: "varchar", length: 64, nullable: true }) failureCode: string | null;
    @Column({ type: "boolean", default: false }) retryable: boolean;
    @Column({ name: "options_json", type: "simple-json" }) options: Record<string, unknown>;
    @Column({ name: "context_json", type: "simple-json", nullable: true }) context: Record<string, unknown> | null;
    @Column({ name: "descriptor_snapshot_json", type: "simple-json" }) descriptorSnapshot: Record<string, unknown>;
    @Column({ name: "remote_identity_json", type: "simple-json", nullable: true }) remoteIdentity: Record<string, unknown> | null;
    @Column({ name: "capabilities_json", type: "simple-json", nullable: true }) capabilities: Record<string, unknown> | null;
    @Column({ name: "created_by", type: "varchar", length: 64 }) createdBy: string;
    @Column({ name: "client_id", type: "varchar", length: 256 }) clientId: string;
    @Column({ name: "connection_id", type: "varchar", length: 36, nullable: true }) connectionId: string | null;
    @Column({ name: "target_id", type: "varchar", length: 36, nullable: true }) targetId: string | null;
    @Column({ name: "target_finalized_at", type: "datetime", nullable: true }) targetFinalizedAt: Date | null;
    @Column({ name: "target_probed_at", type: "datetime", nullable: true }) targetProbedAt: Date | null;
    @Column({ name: "unconfirmed_action", type: "varchar", length: 40, nullable: true }) unconfirmedAction: string | null;
    @Column({ name: "expires_at", type: "datetime" }) expiresAt: Date;
}

@Entity("op_onboarding_command")
@Index("uq_onboarding_command", ["actorId", "clientId", "commandScope", "commandId"], { unique: true })
@Index("idx_onboarding_command_flow", ["flowId"])
export class OnboardingCommandEntity extends OnboardingRecord {
    @Column({ name: "actor_id", type: "varchar", length: 64 }) actorId: string;
    @Column({ name: "client_id", type: "varchar", length: 256 }) clientId: string;
    @Column({ name: "command_scope", type: "varchar", length: 36 }) commandScope: string;
    @Column({ name: "command_id", type: "varchar", length: 36 }) commandId: string;
    @Column({ name: "flow_id", type: "varchar", length: 36, nullable: true }) flowId: string | null;
    @Column({ name: "command_type", type: "varchar", length: 16 }) commandType: "start" | "advance" | "bind";
    @Column({ type: "varchar", length: 64 }) fingerprint: string;
    @Column({ type: "varchar", length: 16 }) state: "pending" | "completed" | "unconfirmed" | "failed";
    @Column({ name: "result_json", type: "simple-json", nullable: true }) result: Record<string, unknown> | null;
    @Column({ name: "failure_code", type: "varchar", length: 64, nullable: true }) failureCode: string | null;
    @Column({ name: "completed_at", type: "datetime", nullable: true }) completedAt: Date | null;
}

@Entity("op_onboarding_secret_enrollment")
@Index("uq_onboarding_secret_kind", ["flowId", "kind"], { unique: true })
export class OnboardingSecretEnrollmentEntity extends OnboardingRecord {
    @Column({ name: "flow_id", type: "varchar", length: 36 }) flowId: string;
    @Column({ type: "varchar", length: 32 }) kind: string;
    @Column({ name: "secret_ref", type: "varchar", length: 128 }) secretRef: string;
    @Column({ type: "varchar", length: 16 }) state: "stored" | "revoked";
    @Column({ name: "stored_at", type: "datetime" }) storedAt: Date;
}

@Entity("op_onboarding_callback_ticket")
@Index("uq_onboarding_callback_hash", ["tokenHash"], { unique: true })
@Index("idx_onboarding_callback_flow", ["flowId", "action"])
export class OnboardingCallbackTicketEntity extends OnboardingRecord {
    @Column({ name: "flow_id", type: "varchar", length: 36 }) flowId: string;
    @Column({ type: "varchar", length: 40 }) action: string;
    @Column({ name: "actor_id", type: "varchar", length: 64 }) actorId: string;
    @Column({ type: "varchar", length: 32 }) strategy: string;
    @Column({ name: "instance_id", type: "varchar", length: 36 }) instanceId: string;
    @Column({ name: "token_hash", type: "varchar", length: 64 }) tokenHash: string;
    @Column({ type: "varchar", length: 64 }) fingerprint: string;
    @Column({ type: "varchar", length: 16 }) state: "active" | "consumed" | "expired";
    @Column({ name: "result_json", type: "simple-json", nullable: true }) result: Record<string, unknown> | null;
    @Column({ name: "expires_at", type: "datetime" }) expiresAt: Date;
    @Column({ name: "consumed_at", type: "datetime", nullable: true }) consumedAt: Date | null;
}

@Entity("op_onboarding_rate_limit_bucket")
export class OnboardingRateLimitBucketEntity {
    @PrimaryColumn({ name: "key_hash", type: "varchar", length: 64 }) keyHash: string;
    @Column({ name: "window_started_at", type: "datetime" }) windowStartedAt: Date;
    @Column({ type: "int" }) count: number;
    @Column({ name: "expires_at", type: "datetime" }) expiresAt: Date;
}

@Entity("op_onboarding_bind_receipt")
@Index("uq_onboarding_bind_actor_command", ["actorId", "clientId", "commandId"], { unique: true })
@Index("uq_onboarding_bind_remote", ["instanceKey", "remoteId"], { unique: true })
export class OnboardingBindReceiptEntity extends OnboardingRecord {
    @Column({ name: "actor_id", type: "varchar", length: 64 }) actorId: string;
    @Column({ name: "client_id", type: "varchar", length: 256 }) clientId: string;
    @Column({ name: "command_id", type: "varchar", length: 36 }) commandId: string;
    @Column({ name: "connection_id", type: "varchar", length: 36 }) connectionId: string;
    @Column({ name: "remote_id", type: "varchar", length: 64 }) remoteId: string;
    @Column({ name: "expected_namespace_id", type: "varchar", length: 64 }) expectedNamespaceId: string;
    @Column({ name: "instance_key", type: "varchar", length: 64 }) instanceKey: string;
    @Column({ name: "repository_id", type: "varchar", length: 36, nullable: true }) repositoryId: string | null;
    @Column({ type: "varchar", length: 64 }) fingerprint: string;
    @Column({ type: "varchar", length: 16 }) state: "pending" | "created" | "unconfirmed" | "rejected";
    @Column({ name: "failure_code", type: "varchar", length: 64, nullable: true }) failureCode: string | null;
}

export function wasEnabledTarget(flow: OnboardingFlowEntity): boolean {
    return flow.resourceType === "target" && Boolean(flow.targetId && flow.targetFinalizedAt)
        && flow.context?.targetPreviouslyEnabled === true;
}

export const ONBOARDING_ENTITIES = [OnboardingFlowEntity, OnboardingCommandEntity, OnboardingSecretEnrollmentEntity,
    OnboardingCallbackTicketEntity, OnboardingRateLimitBucketEntity, OnboardingBindReceiptEntity];
