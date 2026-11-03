import { ForbiddenException } from "@nestjs/common";
import { EntityManager, Repository } from "typeorm";
import { BUILTIN_APPLICATION_KEYS } from "./entities/auth-application.entity";
import { AuthConnectionEntity } from "./entities/auth-connection.entity";
import { AuthRealmConnectionEntity } from "./entities/auth-realm-connection.entity";
import { AuthRealmEntity } from "./entities/auth-realm.entity";
import { collectLoginDomainClaims, loginDomainOfIdentifier, publishedConnectionIdsFor } from "./auth-login-domains";
import { AppHttpCode } from "../../shared/enums/code.enum";

/**
 * enforced 登录域名 → 声明它的 Connection id(按应用收敛)。
 * 只统计启用中、未归档、发布到目标应用启用中入口(D9 发布关系,应用归属同值比较)且声明
 * ssoEnforced 的方式;声明只读方式层自身配置,不与来源合并。应用内唯一性(写入侧保证)
 * 使每应用每域名至多一个声明方,map 无歧义;跨应用同域名互不约束(identity-application-model)。
 * 查询方必须直查数据库,不得使用发现端点的缓存目录——缓存陈旧或失效不能削弱强制语义。
 */
export async function loadEnforcedLoginDomains(source: Repository<AuthConnectionEntity> | EntityManager, applicationKey: string = BUILTIN_APPLICATION_KEYS.client): Promise<Map<string, string>> {
    // Repository 经其 manager 取关联表;EntityManager 自身即是管理器(两者都有 getRepository)。
    const manager: EntityManager = source instanceof Repository ? source.manager : source;
    const [rows, bindings, realms] = await Promise.all([
        manager.getRepository(AuthConnectionEntity).find(),
        manager.getRepository(AuthRealmConnectionEntity).find(),
        manager.getRepository(AuthRealmEntity).find(),
    ]);
    const published = publishedConnectionIdsFor(bindings, realms, applicationKey);
    const map = new Map<string, string>();
    for (const claim of collectLoginDomainClaims(rows)) {
        if (!published.has(claim.connectionId)) continue;
        if (!claim.ssoEnforced) continue;
        for (const domain of claim.loginDomains) {
            if (!map.has(domain)) map.set(domain, claim.connectionId);
        }
    }
    return map;
}

/**
 * 命中 enforced 域名时,仅声明该域名的 Connection 可为账号建立会话或绑定该邮箱;
 * 任何其它路径(本地密码、社交、OTP、账号安全换绑)一律拒绝。
 * 异常带字符串业务码 ssoRequired(注册号 AppHttpCode.SSO_REQUIRED = 200007),
 * 全局异常过滤器原样透传给 SDK;HTTP 状态为 403。
 */
export function assertNotSsoEnforcedDomain(enforced: Map<string, string>, email: string | null, connectionId: string | null): void {
    const domain = email ? loginDomainOfIdentifier(email) : null;
    if (!domain || !enforced.has(domain)) return;
    if (connectionId && String(enforced.get(domain)) === String(connectionId)) return;
    throw new ForbiddenException({
        message: "该邮箱所属企业要求统一经企业身份源登录,请使用企业 SSO 登录",
        code: "ssoRequired",
        bizCode: AppHttpCode.SSO_REQUIRED,
    });
}
