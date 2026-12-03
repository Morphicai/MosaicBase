import { Column, Entity, PrimaryColumn } from "typeorm";

@Entity("op_msg_hook")
export class NotificationHookEntity {
    @PrimaryColumn({ type: "varchar", length: 36 }) id: string;
    @Column({ type: "varchar", length: 100 }) name: string;
    @Column({ name: "project_label", type: "varchar", length: 100 }) projectLabel: string;
    @Column({ name: "scene_key", type: "varchar", length: 64 }) sceneKey: string;
    @Column({ type: "boolean", default: false }) enabled: boolean;
    @Column({ name: "legacy_login", type: "boolean", default: false }) legacyLogin: boolean;
    @Column({ type: "int" }) revision: number;
    @Column({ name: "last_verified_at_ms", type: "bigint", nullable: true }) lastVerifiedAtMs: string | null;
    @Column({ name: "last_result", type: "varchar", length: 20, nullable: true }) lastResult: string | null;
}

@Entity("op_msg_hook_signing_owner")
export class NotificationHookSigningOwnerEntity {
    @PrimaryColumn({ type: "varchar", length: 64 }) digest: string;
    @Column({ name: "hook_id", type: "varchar", length: 36 }) hookId: string;
}
