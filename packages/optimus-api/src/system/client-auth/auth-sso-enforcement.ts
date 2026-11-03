import { ForbiddenException } from "@nestjs/common";
import { EntityManager, Repository } from "typeorm";
import { AuthConnectionEntity } from "./entities/auth-connection.entity";
import { AuthRealmConnectionEntity } from "./entities/auth-realm-connection.entity";
import { AuthRealmEntity } from "./entities/auth-realm.entity";
import { AuthProviderIntegrationEntity } from "./onboarding/auth-provider-integration.entity";
import { collectLoginDomainClaims, loginDomainOfIdentifier, publishedConnectionIdsFor } from "./auth-login-domains";
import { AppHttpCode } from "../../shared/enums/code.enum";

/**
 * enforced 登录域名 → 允许为该域名建立会话/绑定标识的 Connection id 集合。
 *
 * 作用域裁定(D10,review H1):enforced 是**标识级**约束、全局生效——账号目录跨应用共享,
 * 按应用隔离的强制语义可被换应用入口绕过(第三应用发个本地密码方式即放行)。因此判定
 * 取「任意应用」的已发布 enforced 声明并集:域名被任一应用的启用中方式声明 enforced 后,
 * 该域名的账号在任何应用入口上都只能经声明方(允许集成员)建立会话或绑定标识。
 * 多应用同域名各有声明方时允许集取并集(各声明方都是管理员显式指定的企业身份源),
 * 不再是全局 map 先写者占位。
 *
 * 只统计启用中、未归档、已发布到任意启用中入口(D9 发布关系)、且来源仍在启用中
 * (review M4:来源停用/缺失的派生方式不参与强制,防止 enforced 域名全员锁死)的声明;
 * 声明只读方式层自身配置,不与来源合并。查询方必须直查数据库,不得使用发现端点的
 * 缓存目录——缓存陈旧或失效不能削弱强制语义。
 */
export async function loadEnforcedLoginDomains(source: Repository<AuthConnectionEntity> | EntityManager): Promise<Map<string, Set<string>>> {
    // Repository 经其 manager 取关联表;EntityManager 自身即是管理器(两者都有 getRepository)。
    const manager: EntityManager = source instanceof Repository ? source.manager : source;
    const [rows, bindings, realms, integrations] = await Promise.all([
        manager.getRepository(AuthConnectionEntity).find(),
        manager.getRepository(AuthRealmConnectionEntity).find(),
        manager.getRepository(AuthRealmEntity).find(),
        manager.getRepository(AuthProviderIntegrationEntity).find(),
    ]);
    const liveIntegrationIds = new Set(integrations.filter((row) => row.enabled).map((row) => String(row.integrationId)));
    const published = publishedConnectionIdsFor(bindings, realms);
    const map = new Map<string, Set<string>>();
    for (const claim of collectLoginDomainClaims(rows, { liveIntegrationIds })) {
        if (!published.has(claim.connectionId)) continue;
        if (!claim.ssoEnforced) continue;
        for (const domain of claim.loginDomains) {
            if (!map.has(domain)) map.set(domain, new Set());
            map.get(domain)!.add(claim.connectionId);
        }
    }
    return map;
}

/**
 * 命中 enforced 域名时,仅允许集内的 Connection(声明 enforced 的方式)可为账号建立会话
 * 或绑定该邮箱;任何其它路径(本地密码、社交、OTP、账号安全换绑)一律拒绝。
 * 异常带字符串业务码 ssoRequired(注册号 AppHttpCode.SSO_REQUIRED = 200007),
 * 全局异常过滤器原样透传给 SDK;HTTP 状态为 403。
 */
export function assertNotSsoEnforcedDomain(enforced: Map<string, Set<string>>, email: string | null, connectionId: string | null): void {
    const domain = email ? loginDomainOfIdentifier(email) : null;
    if (!domain) return;
    const allowed = enforced.get(domain);
    if (!allowed) return;
    if (connectionId && allowed.has(String(connectionId))) return;
    throw new ForbiddenException({
        message: "该邮箱所属企业要求统一经企业身份源登录，请使用企业 SSO 登录",
        code: "ssoRequired",
        bizCode: AppHttpCode.SSO_REQUIRED,
    });
}
