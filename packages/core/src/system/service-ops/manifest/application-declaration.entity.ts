import { Column, CreateDateColumn, Entity, Index, PrimaryColumn } from "typeorm";
import type { ApplicationDeclaration } from "@mosaic-base/app-runtime/protocol";
import type { MfPreview } from "./application-mf-preview";

export type ApplicationCandidate = {
    declaration: ApplicationDeclaration;
    integrationFingerprint: string;
    discoveryFingerprint: string;
    serviceRevision: number;
    sourceRevision: number;
    deploymentAttempt: string | null;
    mfPreview?: MfPreview;
};

/** An existing service instance owns its discovery record, not its reusable key. */
@Entity("op_sys_application_declaration")
export class ApplicationDeclarationEntity {
    @PrimaryColumn({ name: "service_id", type: "int" })
    serviceId: number;

    @Index("uq_application_declaration_origin", { unique: true })
    @Column({ length: 500 })
    origin: string;

    @Column({ type: "integer", default: 1 })
    revision: number;

    @Column({ name: "deployment_attempt", length: 64, nullable: true })
    deploymentAttempt: string | null;

    @Column({ name: "runtime_proof", length: 64, nullable: true, select: false })
    runtimeProof: string | null;

    @Column({ type: "simple-json", nullable: true })
    candidate: ApplicationCandidate | null;

    @Column({ name: "active_fingerprint", length: 64, nullable: true })
    activeFingerprint: string | null;

    @Column({ name: "active_declaration", type: "simple-json", nullable: true })
    activeDeclaration: Omit<ApplicationDeclaration, "mfReleases"> | null;

    @Column({ name: "public_enabled", type: "boolean", default: false })
    publicEnabled: boolean;

    @Column({ length: 500, nullable: true })
    error: string | null;

    @Index()
    @Column({ name: "checked_at", type: "datetime", nullable: true })
    checkedAt: Date | null;

    @Column({ name: "active_deployment_attempt", length: 64, nullable: true })
    activeDeploymentAttempt: string | null;

    @Column({ name: "runtime_verified_at", type: "datetime", nullable: true })
    runtimeVerifiedAt: Date | null;

    @CreateDateColumn({ name: "created_at" })
    createdAt: Date;
}
