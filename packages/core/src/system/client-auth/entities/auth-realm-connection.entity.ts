import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";
import { AuthConnectionEntity } from "./auth-connection.entity";
import { AuthRealmEntity } from "./auth-realm.entity";

const AUTH_PRIMARY_TYPE = process.env.DATABASE_PROVIDER === "sqlite" || (!process.env.DATABASE_PROVIDER && !process.env.DATABASE_HOST) ? "integer" : "bigint";

/** Realm 对具体 Connection 的显式 allowlist，而不是让客户端任意选身份源。 */
@Entity("op_auth_realm_connection")
@Index(["realmId", "connectionId"], { unique: true })
export class AuthRealmConnectionEntity {
    @PrimaryGeneratedColumn({ type: AUTH_PRIMARY_TYPE, name: "realm_connection_id" })
    realmConnectionId: string;

    @Column({ type: "bigint", name: "realm_id" })
    @Index()
    realmId: string;

    @Column({ type: "bigint", name: "connection_id" })
    @Index()
    connectionId: string;

    @Column({ type: "boolean", default: true })
    enabled: boolean;

    @Column({ type: "int", default: 1, name: "session_version" })
    sessionVersion: number;

    @Column({ type: "int", default: 0, name: "publication_revision" })
    publicationRevision: number;

    @Column({ type: "varchar", length: 64, nullable: true, name: "last_publication_command" })
    lastPublicationCommand: string | null;

    @Column({ type: "boolean", default: false, name: "is_default" })
    isDefault: boolean;

    @Column({ type: "int", default: 0, name: "display_order" })
    displayOrder: number;

    /** Connection 的 Realm 局部入口和 flow 策略，不含 Secret。 */
    @Column({ type: "simple-json", nullable: true, name: "binding_config" })
    bindingConfig: Record<string, unknown> | null;

    @CreateDateColumn({ type: "datetime", name: "created_at" })
    createdAt: Date;

    @UpdateDateColumn({ type: "datetime", name: "updated_at" })
    updatedAt: Date;

    @ManyToOne(() => AuthRealmEntity, (realm) => realm.connectionBindings, { onDelete: "CASCADE" })
    @JoinColumn({ name: "realm_id" })
    realm: AuthRealmEntity;

    @ManyToOne(() => AuthConnectionEntity, (connection) => connection.realmBindings, { onDelete: "RESTRICT" })
    @JoinColumn({ name: "connection_id" })
    connection: AuthConnectionEntity;
}
