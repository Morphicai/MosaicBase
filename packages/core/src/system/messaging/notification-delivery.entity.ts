import { Column, Entity, Index, PrimaryColumn } from "typeorm";
import type { NotificationChannel } from "./notification-driver";

export type NotificationMessageState = "received" | "accepted" | "delivered" | "failed" | "unknown";
export type NotificationOrigin = "service" | "auth" | "hook" | "test";

// Colons are reserved by the message ledger and excluded from public scene keys.
export function directMessageKey(channel: NotificationChannel) { return `direct:${channel}`; }

export function directMessageChannel(key: string): NotificationChannel | null {
    if (key === directMessageKey("email")) return "email";
    if (key === directMessageKey("sms")) return "sms";
    return null;
}

const milliseconds = { to: (value: number | null) => value, from: (value: string | number | null) => value === null ? null : Number(value) };

@Entity("op_msg_message")
@Index("uq_msg_dedupe", ["dedupeKey"], { unique: true })
@Index("idx_msg_origin_time", ["origin","sourceId","createdAtMs"])
@Index("idx_msg_scene_time", ["sceneKey","createdAtMs"])
@Index("idx_msg_state_time", ["state","createdAtMs"])
export class NotificationMessageEntity {
    @PrimaryColumn({ type: "varchar", length: 36 }) id: string;
    @Column({ type: "varchar", length: 16 }) origin: NotificationOrigin;
    @Column({ name: "source_id", type: "varchar", length: 64 }) sourceId: string;
    @Column({ name: "scene_key", type: "varchar", length: 64 }) sceneKey: string;
    @Column({ name: "dedupe_key", type: "varchar", length: 64 }) dedupeKey: string;
    @Column({ type: "varchar", length: 64 }) fingerprint: string;
    @Column({ type: "varchar", length: 16 }) state: NotificationMessageState;
    @Column({ name: "policy_revision", type: "varchar", length: 64 }) policyRevision: string;
    @Column({ name: "created_at_ms", type: "bigint", transformer: milliseconds }) createdAtMs: number;
}

@Entity("op_msg_attempt")
@Index("uq_msg_attempt_seq", ["messageId","sequence"], { unique: true })
@Index("idx_msg_attempt_provider", ["connectionId","providerMessageId"])
export class NotificationAttemptEntity {
    @PrimaryColumn({ type: "varchar", length: 36 }) id: string;
    @Column({ name: "message_id", type: "varchar", length: 36 }) messageId: string;
    @Column({ type: "int" }) sequence: number;
    @Column({ name: "connection_id", type: "varchar", length: 64 }) connectionId: string;
    @Column({ name: "connection_revision", type: "varchar", length: 64 }) connectionRevision: string;
    @Column({ name: "template_revision", type: "varchar", length: 64 }) templateRevision: string;
    @Column({ type: "varchar", length: 63 }) locale: string;
    @Column({ name: "masked_recipient", type: "varchar", length: 160 }) maskedRecipient: string;
    @Column({ type: "varchar", length: 16 }) state: NotificationMessageState;
    @Column({ name: "provider_message_id", type: "varchar", length: 128, nullable: true }) providerMessageId: string | null;
    @Column({ name: "accepted_at_ms", type: "bigint", transformer: milliseconds, nullable: true }) acceptedAtMs: number | null;
    @Column({ name: "deadline_at_ms", type: "bigint", transformer: milliseconds }) deadlineAtMs: number;
    @Column({ name: "receipt_at_ms", type: "bigint", transformer: milliseconds, nullable: true }) receiptAtMs: number | null;
}

@Entity("op_msg_event")
@Index("idx_msg_event_attempt_time", ["attemptId","occurredAtMs"])
export class NotificationEventEntity {
    @PrimaryColumn({ type: "varchar", length: 36 }) id: string;
    @Column({ name: "attempt_id", type: "varchar", length: 36 }) attemptId: string;
    @Column({ type: "varchar", length: 16 }) state: NotificationMessageState;
    @Column({ type: "varchar", length: 64, nullable: true }) code: string | null;
    @Column({ name: "occurred_at_ms", type: "bigint", transformer: milliseconds }) occurredAtMs: number;
}

@Entity("op_msg_quota")
@Index("idx_msg_quota_expiration", ["windowEndMs"])
export class NotificationQuotaEntity {
    @PrimaryColumn({ type: "varchar", length: 64 }) id: string;
    @Column({ name: "window_end_ms", type: "bigint", transformer: milliseconds }) windowEndMs: number;
    @Column({ type: "int" }) used: number;
}

@Entity("op_msg_receipt")
@Index("idx_msg_receipt_correlation", ["connectionId", "providerMessageId", "attemptId"])
@Index("idx_msg_receipt_expiry", ["connectionId", "attemptId", "receivedAtMs"])
export class NotificationReceiptEntity {
    @PrimaryColumn({ type: "varchar", length: 64 }) id: string;
    @Column({ name: "connection_id", type: "varchar", length: 36 }) connectionId: string;
    @Column({ name: "provider_message_id", type: "varchar", length: 128 }) providerMessageId: string;
    @Column({ type: "varchar", length: 16 }) state: "accepted" | "delivered" | "failed";
    @Column({ type: "varchar", length: 64, nullable: true }) code: string | null;
    @Column({ name: "occurred_at_ms", type: "bigint", transformer: milliseconds }) occurredAtMs: number;
    @Column({ name: "received_at_ms", type: "bigint", transformer: milliseconds }) receivedAtMs: number;
    @Column({ name: "attempt_id", type: "varchar", length: 36, nullable: true }) attemptId: string | null;
}
