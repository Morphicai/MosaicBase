import { Column, CreateDateColumn, Entity, Index, OneToMany, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";
import { AuthRealmEntity } from "./auth-realm.entity";
import { AuthDomainLinkPolicy } from "../auth-domain-link-policy";

const AUTH_PRIMARY_TYPE = process.env.DATABASE_PROVIDER === "sqlite" || (!process.env.DATABASE_PROVIDER && !process.env.DATABASE_HOST) ? "integer" : "bigint";

/**
 * C 端用户目录的边界。
 *
 * 现在每个产品默认一个 domain；将来 Web/小程序/App 是否共用用户目录，只会
 * 改 Realm 到本表的绑定，不会把外部身份或业务 userId 重新迁移一遍。
 */
@Entity("op_auth_identity_domain")
export class AuthIdentityDomainEntity {
    @PrimaryGeneratedColumn({ type: AUTH_PRIMARY_TYPE, name: "identity_domain_id" })
    identityDomainId: string;

    @Column({ type: "varchar", length: 64, unique: true, name: "domain_key" })
    domainKey: string;

    @Column({ type: "varchar", length: 100 })
    name: string;

    // 只是为未来开发者组织控制面保留的、不含业务语义的归属键；当前固定为 system。
    @Column({ type: "varchar", length: 100, default: "system", name: "owner_scope" })
    ownerScope: string;

    @Column({ type: "simple-json", nullable: true, name: "link_policy" })
    linkPolicy: AuthDomainLinkPolicy | null;

    @Column({ type: "boolean", default: true })
    @Index()
    enabled: boolean;

    @CreateDateColumn({ type: "datetime", name: "created_at" })
    createdAt: Date;

    @UpdateDateColumn({ type: "datetime", name: "updated_at" })
    updatedAt: Date;

    @OneToMany(() => AuthRealmEntity, (realm) => realm.identityDomain)
    realms: AuthRealmEntity[];
}
