import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";
import { UserEntity } from "../../user/user.entity";
import { AuthConnectionEntity } from "./auth-connection.entity";

const AUTH_PRIMARY_TYPE = process.env.DATABASE_PROVIDER === "sqlite" || (!process.env.DATABASE_PROVIDER && !process.env.DATABASE_HOST) ? "integer" : "bigint";

export enum AdminAuthIdentityStatus {
    /** 已登记(预绑定或待首登确认),尚未经 SSO 登录验证。 */
    PENDING = "pending",
    /** 已通过身份源验证并生效。 */
    LINKED = "linked",
    /** 解除链接;保留审计痕迹,不再放行登录。 */
    REVOKED = "revoked",
}

/** 管理员与外部身份源标识的显式链接;独立于 C 端身份目录,不参与归属/合并语义。 */
@Entity("op_admin_auth_identity")
@Index(["connectionId", "issuer", "subject"], { unique: true })
export class AdminAuthIdentityEntity {
    @PrimaryGeneratedColumn({ type: AUTH_PRIMARY_TYPE, name: "admin_identity_id" })
    adminIdentityId: string;

    @Column({ type: "bigint", name: "user_id" })
    @Index()
    userId: string;

    @Column({ type: "bigint", name: "connection_id" })
    connectionId: string;

    @Column({ type: "varchar", length: 191 })
    issuer: string;

    @Column({ type: "varchar", length: 191 })
    subject: string;

    @Column({ type: "simple-enum", enum: AdminAuthIdentityStatus, default: AdminAuthIdentityStatus.PENDING, name: "status" })
    status: AdminAuthIdentityStatus;

    @Column({ type: "datetime", nullable: true, name: "verified_at" })
    verifiedAt: Date | null;

    @Column({ type: "datetime", nullable: true, name: "last_authenticated_at" })
    lastAuthenticatedAt: Date | null;

    @Column({ type: "varchar", length: 64, nullable: true, name: "created_by" })
    createdBy: string | null;

    @CreateDateColumn({ type: "datetime", name: "created_at" })
    createdAt: Date;

    @UpdateDateColumn({ type: "datetime", name: "updated_at" })
    updatedAt: Date;

    @ManyToOne(() => UserEntity, { onDelete: "RESTRICT" })
    @JoinColumn({ name: "user_id" })
    user: UserEntity;

    @ManyToOne(() => AuthConnectionEntity, { onDelete: "RESTRICT" })
    @JoinColumn({ name: "connection_id" })
    connection: AuthConnectionEntity;
}
