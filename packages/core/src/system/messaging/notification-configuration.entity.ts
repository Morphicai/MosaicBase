import { Column, Entity, Index, PrimaryColumn } from "typeorm";
import type { NotificationChannel } from "./notification-driver";

export type NotificationPurpose = "authentication" | "transactional";
export type NotificationAuthSlot = "invitation-link" | "verification-code";
export type NotificationVariable = { key: string; required: boolean; sample: string };
export type NotificationApprovedTemplate = { templateId: string; signature: string; variables: Record<string, string> };
export type NotificationSceneBinding = {
    id: string;
    connectionId: string;
    settingsRevision: number;
    templateRevisionId: string;
    approvedTemplates?: Record<string, NotificationApprovedTemplate>;
};

@Entity("op_msg_scene")
export class NotificationSceneEntity {
    @PrimaryColumn({ name: "scene_key", type: "varchar", length: 64 }) sceneKey: string;
    @Column({ type: "varchar", length: 100 }) name: string;
    @Column({ type: "varchar", length: 12 }) channel: NotificationChannel;
    @Column({ type: "varchar", length: 24 }) purpose: NotificationPurpose;
    @Column({ name: "default_locale", type: "varchar", length: 63 }) defaultLocale: string;
    @Column({ name: "built_in", type: "boolean", default: false }) builtIn: boolean;
    @Column({ name: "enabled", type: "boolean", default: false }) enabled: boolean;
    @Column({ name: "auth_slot", type: "varchar", length: 24, nullable: true }) authSlot: NotificationAuthSlot | null;
    @Column({ type: "int", default: 1 }) revision: number;
    @Column({ name: "variables_json", type: "simple-json", nullable: true }) variables: NotificationVariable[] | null;
    @Column({ name: "active_binding_json", type: "simple-json", nullable: true }) activeBinding: NotificationSceneBinding | null;
}

@Entity("op_msg_template_revision")
@Index("uq_msg_template_version", ["templateKey", "revision"], { unique: true })
export class NotificationTemplateRevisionEntity {
    @PrimaryColumn({ type: "varchar", length: 64 }) id: string;
    @Column({ name: "template_key", type: "varchar", length: 64 }) templateKey: string;
    @Column({ type: "int" }) revision: number;
    @Column({ name: "variants_json", type: "simple-json" }) variants: Record<string, { subject: string; body: string }>;
    @Column({ type: "boolean", default: true }) published: boolean;
    @Column({ name: "layout_revision_id", type: "varchar", length: 36, nullable: true }) layoutRevisionId: string | null;
}

@Entity("op_msg_layout_revision")
@Index("uq_msg_layout_version", ["layoutKey", "revision"], { unique: true })
export class NotificationLayoutRevisionEntity {
    @PrimaryColumn({ type: "varchar", length: 36 }) id: string;
    @Column({ name: "layout_key", type: "varchar", length: 64 }) layoutKey: string;
    @Column({ type: "int" }) revision: number;
    @Column({ type: "boolean", default: false }) published: boolean;
    @Column({ type: "varchar", length: 200 }) header: string;
    @Column({ type: "varchar", length: 1000 }) footer: string;
}

@Entity("op_msg_scene_grant")
export class NotificationSceneGrantEntity {
    @PrimaryColumn({ name: "scene_key", type: "varchar", length: 64 }) sceneKey: string;
    @PrimaryColumn({ name: "service_id", type: "int" }) serviceId: number;
}
