import { Column, Entity, Index, PrimaryColumn } from "typeorm";

@Entity("op_application_secret_enrollment")
export class ApplicationSecretEnrollmentEntity {
    @PrimaryColumn({ type: "varchar", length: 36 }) id: string;
    @Index({ unique: true })
    @Column({ type: "varchar", length: 64, name: "ticket_digest", select: false }) ticketDigest: string;
    @Column({ type: "bigint", name: "app_id" }) appId: string;
    @Column({ type: "varchar", length: 64, name: "env_name" }) envName: string;
    @Column({ type: "varchar", length: 64, name: "env_key" }) key: string;
    @Column({ type: "varchar", length: 64, name: "actor_id" }) actorId: string;
    @Column({ type: "varchar", length: 64, name: "manifest_digest" }) manifestDigest: string;
    @Column({ type: "varchar", length: 20, nullable: true, name: "value_revision" }) valueRevision: string | null;
    @Column({ type: "bigint", name: "expires_at" }) expiresAt: number;
    @Column({ type: "bigint", nullable: true, name: "completed_at" }) completedAt: number | null;
}
