import { Column, Entity, Index, PrimaryColumn } from "typeorm";

export interface ContentWriteResult {
    id: number;
    versionId: number | null;
    editRevision: number;
    publishedVersionId: number | null;
    language: string;
    translationGroup: string;
    status: string;
    available: boolean;
}

/** A committed acknowledgement, deliberately independent of deletable content/history. */
@Entity("op_content_write_receipt")
@Index("uk_content_command_actor", ["actorId", "commandId"], { unique: true })
@Index("idx_content_command_expiry", ["expiresAt"])
export class ContentWriteReceipt {
    @PrimaryColumn({ type: "varchar", length: 36 }) receiptId: string;
    @Column({ type: "varchar", length: 64 }) actorId: string;
    @Column({ type: "varchar", length: 36 }) commandId: string;
    @Column({ type: "varchar", length: 64 }) fingerprint: string;
    @Column({ type: "simple-json" }) result: ContentWriteResult;
    @Column({ type: "bigint" }) expiresAt: number;
}
