import { Column, Entity, Index, PrimaryColumn } from "typeorm";

/** Ephemeral authentication state. Never evict a live entry to make room. */
@Entity("op_auth_state")
@Index("idx_auth_state_expires_at", ["expiresAt"])
export class AuthStateEntryEntity {
    @PrimaryColumn({ type: "varchar", length: 64 }) id: string;
    @Column({ type: "text" }) payload: string;
    @Column({ type: "varchar", length: 36 }) revision: string;
    @Column({ type: "bigint", name: "expires_at" }) expiresAt: number;
}
