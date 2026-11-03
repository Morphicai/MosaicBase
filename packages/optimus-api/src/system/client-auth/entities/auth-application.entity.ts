import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";

const AUTH_PRIMARY_TYPE = process.env.DATABASE_PROVIDER === "sqlite" || (!process.env.DATABASE_PROVIDER && !process.env.DATABASE_HOST) ? "integer" : "bigint";

/** 内置应用 key：迁移时播种的两行数据。应用是数据不是类型——行为差异来自行内能力引用。 */
export const BUILTIN_APPLICATION_KEYS = { client: "client-app", admin: "admin-app" } as const;

/** 已注册的会话签发器/完成策略泳道（D4 注册表）——应用行只能引用注册表内的具名能力。 */
export const KNOWN_SESSION_ISSUER_REFS = ["client-session", "admin-ticket"] as const;
export const KNOWN_COMPLETION_POLICY_REFS = ["client-jit", "admin-prebind"] as const;

/**
 * 完成策略 ↔ 会话签发器 的合法组合（review M1）：一条完成泳道只会产出同域会话——
 * client-jit 签发 C 端会话（client-session），admin-prebind 走票据交接（admin-ticket）。
 * 两个 ref 各自合法但交叉组合（如 admin-ticket + client-jit）语义矛盾，注册时即拒绝，
 * 不留到登录时才暴露为「引用存在但形同虚设」。
 */
export const COMPLETION_POLICY_SESSION_ISSUERS: Record<string, string> = {
    "client-jit": "client-session",
    "admin-prebind": "admin-ticket",
};

/**
 * Application：身份消费的一等公民。只持有注册语义与能力引用（会话签发器/完成策略），
 * 不持封闭类型枚举；入口配置值（completionRedirectUri 等）存 Realm 行。
 * sessionIssuerRef/completionPolicyRef 引用服务端注册表中的具名能力 handler。
 */
@Entity("op_auth_application")
export class AuthApplicationEntity {
    @PrimaryGeneratedColumn({ type: AUTH_PRIMARY_TYPE, name: "application_id" })
    applicationId: string;

    @Column({ type: "varchar", length: 64, unique: true, name: "application_key" })
    applicationKey: string;

    @Column({ type: "varchar", length: 100 })
    name: string;

    /** 会话签发器引用（如 "client-session" / "admin-ticket"），指向服务端具名签发器注册表。 */
    @Column({ type: "varchar", length: 64, name: "session_issuer_ref" })
    sessionIssuerRef: string;

    /** 完成策略引用（如 "client-jit" / "admin-prebind"），指向统一链具名完成策略注册表。 */
    @Column({ type: "varchar", length: 64, name: "completion_policy_ref" })
    completionPolicyRef: string;

    @Column({ type: "boolean", default: true })
    enabled: boolean;

    @CreateDateColumn({ type: "datetime", name: "created_at" })
    createdAt: Date;

    @UpdateDateColumn({ type: "datetime", name: "updated_at" })
    updatedAt: Date;
}
