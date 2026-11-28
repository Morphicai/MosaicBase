import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

const AUTH_PRIMARY_TYPE = process.env.DATABASE_PROVIDER === "sqlite" || (!process.env.DATABASE_PROVIDER && !process.env.DATABASE_HOST) ? "integer" : "bigint";

@Entity("op_auth_onboarding_plan")
@Index(["runId", "version"], { unique: true })
export class AuthOnboardingPlanEntity {
    @PrimaryGeneratedColumn({ type: AUTH_PRIMARY_TYPE, name: "plan_id" })
    planId: string;

    @Column({ type: "varchar", length: 64, name: "run_id" })
    @Index()
    runId: string;

    @Column({ type: "int" })
    version: number;

    @Column({ type: "simple-json", name: "actions" })
    actions: Array<Record<string, unknown>>;

    @Column({ type: "simple-json", name: "public_preview" })
    publicPreview: Record<string, unknown>;

    @Column({ type: "simple-json", name: "permission_summary" })
    permissionSummary: string[];

    @Column({ type: "varchar", length: 128, name: "config_fingerprint" })
    configFingerprint: string;

    @Column({ type: "datetime", name: "expires_at" })
    expiresAt: Date;

    @Column({ type: "datetime", nullable: true, name: "confirmed_at" })
    confirmedAt: Date | null;

    @Column({ type: "varchar", length: 64, nullable: true, name: "confirmed_by" })
    confirmedBy: string | null;

    @Column({ type: "datetime", nullable: true, name: "applied_at" })
    appliedAt: Date | null;

    @CreateDateColumn({ type: "datetime", name: "created_at" })
    createdAt: Date;
}
