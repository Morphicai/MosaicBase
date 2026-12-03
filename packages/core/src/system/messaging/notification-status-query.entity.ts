import { Column, Entity, Index, PrimaryColumn } from "typeorm";

@Entity("op_msg_status_query")
@Index("idx_msg_status_query_expiry", ["expiresAtMs"])
export class NotificationStatusQueryEntity {
    @PrimaryColumn({ name: "attempt_id", type: "varchar", length: 36 }) attemptId: string;
    @Column({ name: "encrypted_payload", type: "text", select: false }) encryptedPayload: string;
    @Column({ type: "varchar", length: 32, select: false }) iv: string;
    @Column({ name: "auth_tag", type: "varchar", length: 32, select: false }) authTag: string;
    @Column({ name: "expires_at_ms", type: "bigint" }) expiresAtMs: string;
}
