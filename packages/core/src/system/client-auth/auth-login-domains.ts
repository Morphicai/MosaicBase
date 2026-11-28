import { BadRequestException } from "@nestjs/common";
import { authApplicationKeyScalar } from "./auth-application-domain";
import type { AuthConnectionEntity } from "./entities/auth-connection.entity";

const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
/** 至少两段的合法主机名;通配符、端口、路径、协议成分天然不通过。 */
const LOGIN_DOMAIN_PATTERN = new RegExp(`^${LABEL}(?:\\.${LABEL})+$`);

/**
 * 强制 SSO 生效期间锁定的 IdP 核心接入字段;变更前必须先关闭 enforced。
 * 含驱动身份锚点(appId/subject 等,review 修复):feishu 的 issuer 按 appId 分域、
 * subject 选 union_id/open_id,改写它们等于改写身份映射,与 issuer/clientId 同级锁定。
 * 非对应驱动的字段恒等(undefined===undefined),不影响既有对比。
 */
export const SSO_IDP_LOCKED_FIELDS = ["issuer", "clientId", "redirectUri", "appId", "subject"] as const;

/**
 * 规范化登录域名声明: trim + 小写 + 去尾部根点 + 去重。
 * 非法输入抛 BadRequest;输入为空/缺省返回空数组。
 */
export function normalizeLoginDomains(input: unknown): string[] {
    if (input === undefined || input === null) return [];
    if (!Array.isArray(input)) throw new BadRequestException("登录域名必须是字符串数组");
    const normalized = input.map((value) => {
        if (typeof value !== "string") throw new BadRequestException("登录域名必须是字符串");
        const domain = value.trim().toLowerCase().replace(/\.$/, "");
        if (!domain || domain.length > 253 || !LOGIN_DOMAIN_PATTERN.test(domain)) {
            throw new BadRequestException(`登录域名格式无效: ${typeof value === "string" ? value : String(value)}`);
        }
        return domain;
    });
    return Array.from(new Set(normalized));
}

/** 读取某 Connection 已保存的登录域名;脏数据按无域名处理,读取永不抛错。 */
export function connectionLoginDomains(publicConfig: Record<string, unknown> | null | undefined): string[] {
    const raw = publicConfig?.loginDomains;
    if (!Array.isArray(raw)) return [];
    return Array.from(new Set(raw
        .filter((value): value is string => typeof value === "string")
        .map((value) => value.trim().toLowerCase().replace(/\.$/, ""))
        .filter((value) => value.length > 0)));
}

export function connectionSsoEnforced(publicConfig: Record<string, unknown> | null | undefined): boolean {
    return publicConfig?.ssoEnforced === true;
}

/**
 * 从用户输入的标识符提取登录域名:恰好一个 @ 后缀、合法主机名时返回规范化域名,
 * 否则返回 null(缺省走默认登录,绝不向应答泄露解析差异)。
 */
export function loginDomainOfIdentifier(identifier: unknown): string | null {
    if (typeof identifier !== "string") return null;
    const value = identifier.trim().toLowerCase();
    const at = value.indexOf("@");
    if (at <= 0 || at !== value.lastIndexOf("@") || at === value.length - 1) return null;
    const domain = value.slice(at + 1).replace(/\.$/, "");
    return LOGIN_DOMAIN_PATTERN.test(domain) ? domain : null;
}

/** 某条 Connection 参与域名路由/强制判定时的有效声明。 */
export interface LoginDomainClaim {
    connectionId: string;
    connectionKey: string;
    loginDomains: string[];
    ssoEnforced: boolean;
}

/**
 * 汇总启用中、未归档 Connection 的登录域名声明。
 * 方式(LoginMethod)层是消费策略的唯一权威:声明只读 Connection 自身 publicConfig,
 * 不向认证来源合并(来源层不承载消费策略)。「是否参与某应用的路由/强制」由调用方按
 * 发布关系(binding→Realm.applicationKey)过滤——方式不持标量归属(D9)。
 * liveIntegrationIds 提供时,派生方式(integrationId 非空)只有其来源仍在启用清单内才
 * 参与声明(review M4,spec「来源停用时其派生方式不参与路由与强制」):来源停用或来源行
 * 缺失即视为死来源,其派生方式的域名声明不参与路由/强制——否则停用来源会把该域名全员
 * 锁死(强制仍生效但唯一正确入口点不进去)。写入侧域名唯一性不传该参数,声明仍占位。
 */
export function collectLoginDomainClaims(
    connections: AuthConnectionEntity[],
    options?: { liveIntegrationIds?: Set<string> },
): LoginDomainClaim[] {
    const claims: LoginDomainClaim[] = [];
    for (const connection of connections) {
        if (!connection.enabled || connection.archivedAt) continue;
        if (options?.liveIntegrationIds && connection.integrationId != null && !options.liveIntegrationIds.has(String(connection.integrationId))) continue;
        const loginDomains = connectionLoginDomains(connection.publicConfig);
        if (!loginDomains.length) continue;
        claims.push({
            connectionId: String(connection.connectionId),
            connectionKey: connection.connectionKey,
            loginDomains,
            ssoEnforced: connectionSsoEnforced(connection.publicConfig),
        });
    }
    return claims;
}

/**
 * 发布到指定应用启用中入口的方式 id 集合(D9):经 enabled binding → enabled Realm
 * 且 Realm 的原始应用归属与目标应用 key 同值比较(不折叠为二分,注册应用如 partner-app 各自成桶)。
 * 域名唯一性按应用桶判定——同一域名在不同应用互不占位。
 * applicationKey 省略时取「任意应用」并集:enabled Realm 的 enabled binding 全算,
 * 供标识级强制判定(review H1/D10)使用——账号目录全局共享,强制约束必须跨应用并集,
 * 否则换个应用入口即可绕过 ssoRequired。
 */
export function publishedConnectionIdsFor(
    bindings: Array<{ realmId: unknown; connectionId: unknown; enabled: boolean }>,
    realms: Array<{ realmId: unknown; enabled: boolean; applicationKey?: string | null }>,
    applicationKey?: string,
): Set<string> {
    const appRealms = new Set(realms
        .filter((realm) => realm.enabled && (applicationKey === undefined || authApplicationKeyScalar(realm) === applicationKey))
        .map((realm) => String(realm.realmId)));
    const ids = new Set<string>();
    for (const binding of bindings) {
        if (binding.enabled && appRealms.has(String(binding.realmId))) ids.add(String(binding.connectionId));
    }
    return ids;
}

/**
 * 规范化 publicConfig 中的登录域名策略(loginDomains + ssoEnforced)。
 * 两者都未出现时原样返回,不引入新键;ssoEnforced=true 必须至少有一个登录域名。
 */
export function normalizeLoginPolicy(config: Record<string, unknown>): Record<string, unknown> {
    if (config.loginDomains === undefined && config.ssoEnforced === undefined) return config;
    const loginDomains = normalizeLoginDomains(config.loginDomains);
    const ssoEnforced = config.ssoEnforced === undefined ? false : config.ssoEnforced;
    if (typeof ssoEnforced !== "boolean") throw new BadRequestException("ssoEnforced 必须是布尔值");
    if (ssoEnforced && loginDomains.length === 0) throw new BadRequestException("开启强制 SSO 前至少声明一个登录域名");
    return { ...config, loginDomains, ssoEnforced };
}
