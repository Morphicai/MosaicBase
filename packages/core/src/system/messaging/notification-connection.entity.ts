import { Column, Entity, Index, PrimaryColumn } from "typeorm";
import type { NotificationSettings } from "./notification-driver";
import type { NotificationPurpose } from "./notification-configuration.entity";

@Entity("op_msg_connection")
@Index("uq_msg_connection_env_name", ["environment", "name"], { unique: true })
export class NotificationConnectionEntity {
    @PrimaryColumn({ type: "varchar", length: 36 }) id: string;
    @Column({ type: "varchar", length: 64 }) name: string;
    @Column({ name: "driver_key", type: "varchar", length: 48 }) driverKey: string;
    @Column({ type: "varchar", length: 63 }) environment: string;
    @Column({ type: "boolean", default: false }) enabled: boolean;
    @Column({ type: "int" }) revision: number;
    @Column({ name: "settings_revision", type: "int" }) settingsRevision: number;
    @Column({ name: "check_state", type: "varchar", length: 20, nullable: true }) checkState: "configuration-valid" | "verified" | "failed" | null;
    @Column({ name: "checked_at", type: "datetime", nullable: true }) checkedAt: Date | null;
}

@Entity("op_msg_connection_settings")
export class NotificationConnectionSettingsEntity {
    @PrimaryColumn({ name: "connection_id", type: "varchar", length: 36 }) connectionId: string;
    @PrimaryColumn({ type: "int" }) revision: number;
    @Column({ name: "settings_json", type: "simple-json" }) settings: NotificationSettings;
    @Column({ name: "purposes_json", type: "simple-json" }) purposes: NotificationPurpose[];
}
