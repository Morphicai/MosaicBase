import { Column, Entity, PrimaryColumn } from "typeorm";
import type { NotificationChannel } from "./notification-driver";

@Entity("op_msg_direct_route")
export class NotificationDirectRouteEntity {
    @PrimaryColumn({ type: "varchar", length: 63 }) environment: string;
    @PrimaryColumn({ type: "varchar", length: 12 }) channel: NotificationChannel;
    @Column({ name: "connection_id", type: "varchar", length: 36, nullable: true }) connectionId: string | null;
    @Column({ type: "int" }) revision: number;
}
