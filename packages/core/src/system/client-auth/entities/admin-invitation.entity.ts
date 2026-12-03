import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";

const AUTH_PRIMARY_TYPE = process.env.DATABASE_PROVIDER === "sqlite" || (!process.env.DATABASE_PROVIDER && !process.env.DATABASE_HOST) ? "integer" : "bigint";

export enum AdminInvitationStatus {
    /** 已创建待接受(含邮件投递中)。 */
    PENDING = "pending",
    /** 受邀人已完成激活(SSO 钉死或本地密码设置)。 */
    ACCEPTED = "accepted",
    /** 管理员撤销。 */
    REVOKED = "revoked",
    /** 超过有效期未接受(惰性判定,读取时折算)。 */
    EXPIRED = "expired",
    /** 邮件投递失败,可重发(重发轮换 token)。枚举值用下划线:连字符会破坏 SQLite CHECK 约束 SQL。 */
    DELIVERY_FAILED = "delivery_failed",
}

export interface AdminInvitationNewAccountProfile {
    /** 新建管理员账号的登录名(创建邀请时校验唯一)。 */
    account: string;
    /** 显示名(可选)。 */
    fullName?: string;
}

/**
 * 管理端邀请制开通:邮箱为 join key 的待认领授权。与预绑定表(op_admin_auth_identity)
 * 分离——本表承载邀请生命周期(token/过期/重发),身份链接行只在激活成功时创建。
 * token 只存 SHA-256 哈希;邮箱按统一口径 digest 索引 + 密文存储。
 */
@Entity("op_auth_admin_invitation")
export class AdminInvitationEntity {
    @PrimaryGeneratedColumn({ type: AUTH_PRIMARY_TYPE, name: "invitation_id" })
    invitationId: string;

    /** 受邀邮箱的 HMAC 查找 digest(lookupDigestV1(key, "email", normalized))。 */
    @Column({ type: "varchar", length: 64, name: "email_digest" })
    @Index()
    emailDigest: string;

    /** 受邀邮箱密文(encryptIdentifierValue),仅管理端列表/重发时解密使用。 */
    @Column({ type: "text", name: "email_ciphertext" })
    emailCiphertext: string;

    @Column({ type: "int", name: "lookup_key_version", default: 1 })
    lookupKeyVersion: number;

    /** 目标既有管理员账号(激活既有账号);与 newAccountProfile 二选一。 */
    @Column({ type: "bigint", nullable: true, name: "target_user_id" })
    @Index()
    targetUserId: string | null;

    /** 新建管理员账号的档案(账号名/显示名);与 targetUserId 二选一。 */
    @Column({ type: "simple-json", nullable: true, name: "new_account_profile" })
    newAccountProfile: AdminInvitationNewAccountProfile | null;

    /** 指定的 SSO 方式(可空=仅本地密码激活路径)。 */
    @Column({ type: "bigint", nullable: true, name: "connection_id" })
    connectionId: string | null;

    /** 邀请 token 的 SHA-256 哈希(唯一);明文只出现在邀请邮件链接中。 */
    @Column({ type: "varchar", length: 64, name: "token_hash" })
    @Index({ unique: true })
    tokenHash: string;

    @Column({ type: "varchar", length: 63, name: "delivery_locale", nullable: true })
    deliveryLocale: string | null;

    @Column({ type: "boolean", name: "delivery_unconfirmed", default: false })
    deliveryUnconfirmed: boolean;

    @Column({ type: "simple-enum", enum: AdminInvitationStatus, default: AdminInvitationStatus.PENDING })
    status: AdminInvitationStatus;

    @Column({ type: "datetime", name: "expires_at" })
    expiresAt: Date;

    /** 受邀邮箱验证码已通过的时间(SSO 认领的前置条件)。 */
    @Column({ type: "datetime", nullable: true, name: "email_verified_at" })
    emailVerifiedAt: Date | null;

    @Column({ type: "datetime", nullable: true, name: "accepted_at" })
    acceptedAt: Date | null;

    @Column({ type: "varchar", length: 64, nullable: true, name: "created_by" })
    createdBy: string | null;

    @CreateDateColumn({ type: "datetime", name: "created_at" })
    createdAt: Date;

    @UpdateDateColumn({ type: "datetime", name: "updated_at" })
    updatedAt: Date;
}
