import { Column, Entity, PrimaryColumn } from "typeorm";

@Entity("op_msg_invitation_delivery")
export class NotificationInvitationModeEntity {
    @PrimaryColumn({ type: "varchar", length: 16 }) id: string;
    @Column({ type: "varchar", length: 20 }) mode: "legacy" | "message-center";
    @Column({ type: "int" }) revision: number;
}
