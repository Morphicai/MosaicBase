import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";

const AUTH_PRIMARY_TYPE = process.env.DATABASE_PROVIDER === "sqlite" || (!process.env.DATABASE_PROVIDER && !process.env.DATABASE_HOST) ? "integer" : "bigint";

export enum AuthOnboardingRunStatus {
    DRAFT = "draft",
    COLLECTING = "collecting",
    PLANNED = "planned",
    AWAITING_CONFIRMATION = "awaiting-confirmation",
    APPLYING = "applying",
    VERIFYING = "verifying",
    COMPLETED = "completed",
    FAILED = "failed",
    CANCELLED = "cancelled",
}

@Entity("op_auth_onboarding_run")
export class AuthOnboardingRunEntity {
    @PrimaryGeneratedColumn({ type: AUTH_PRIMARY_TYPE, name: "onboarding_run_id" })
    onboardingRunId: string;

    @Column({ type: "varchar", length: 64, unique: true, name: "run_id" })
    runId: string;

    @Column({ type: "varchar", length: 64, name: "provider_kind" })
    providerKind: string;

    @Column({ type: "simple-enum", enum: ["manual", "managed"] })
    mode: "manual" | "managed";

    @Column({ type: "varchar", length: 64, nullable: true, name: "integration_key" })
    integrationKey: string | null;

    @Column({ type: "varchar", length: 64, nullable: true, name: "actor_id" })
    actorId: string | null;

    @Column({ type: "simple-enum", enum: AuthOnboardingRunStatus, default: AuthOnboardingRunStatus.DRAFT })
    @Index()
    status: AuthOnboardingRunStatus;

    @Column({ type: "datetime", name: "expires_at" })
    @Index()
    expiresAt: Date;

    @Column({ type: "int", default: 0, name: "plan_version" })
    planVersion: number;

    @Column({ type: "varchar", length: 128, nullable: true, name: "idempotency_key" })
    @Index()
    idempotencyKey: string | null;

    @Column({ type: "text", nullable: true, name: "failure_summary" })
    failureSummary: string | null;

    @CreateDateColumn({ type: "datetime", name: "created_at" })
    createdAt: Date;

    @UpdateDateColumn({ type: "datetime", name: "updated_at" })
    updatedAt: Date;
}
