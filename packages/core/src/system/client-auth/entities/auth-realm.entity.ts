import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, OneToMany, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";
import { AuthIdentityDomainEntity } from "./auth-identity-domain.entity";
import { AuthRealmConnectionEntity } from "./auth-realm-connection.entity";

const AUTH_PRIMARY_TYPE = process.env.DATABASE_PROVIDER === "sqlite" || (!process.env.DATABASE_PROVIDER && !process.env.DATABASE_HOST) ? "integer" : "bigint";

/** 某个 C 端入口的认证策略，不等同于 Provider 或用户目录。 */
@Entity("op_auth_realm")
export class AuthRealmEntity {
    @PrimaryGeneratedColumn({ type: AUTH_PRIMARY_TYPE, name: "realm_id" })
    realmId: string;

    @Column({ type: "bigint", name: "identity_domain_id" })
    @Index()
    identityDomainId: string;

    @Column({ type: "varchar", length: 64, unique: true, name: "realm_key" })
    realmKey: string;

    /** 应用归属（D9）:Realm 是应用内登录入口,一个入口唯一归属一个应用;入口配置值留在本行。 */
    @Column({ type: "varchar", length: 64, default: "client-app", name: "application_key" })
    @Index()
    applicationKey: string;

    @Column({ type: "varchar", length: 100 })
    name: string;

    /** appId/域名解析策略等不含 Secret 的公开运行配置。 */
    @Column({ type: "simple-json", nullable: true, name: "public_config" })
    publicConfig: Record<string, unknown> | null;

    /** 平台 session 最长时长等本 Realm 会话策略。 */
    @Column({ type: "simple-json", nullable: true, name: "session_policy" })
    sessionPolicy: Record<string, unknown> | null;

    @Column({ type: "boolean", default: true })
    @Index()
    enabled: boolean;

    @CreateDateColumn({ type: "datetime", name: "created_at" })
    createdAt: Date;

    @UpdateDateColumn({ type: "datetime", name: "updated_at" })
    updatedAt: Date;

    @ManyToOne(() => AuthIdentityDomainEntity, (domain) => domain.realms, { onDelete: "RESTRICT" })
    @JoinColumn({ name: "identity_domain_id" })
    identityDomain: AuthIdentityDomainEntity;

    @OneToMany(() => AuthRealmConnectionEntity, (binding) => binding.realm)
    connectionBindings: AuthRealmConnectionEntity[];
}
