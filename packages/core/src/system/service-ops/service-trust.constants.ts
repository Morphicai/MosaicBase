/**
 * 服务信任模型的常量与默认授权集。
 *
 * 三个概念各管一件事,不要混用:
 * - 用户权限码(perm_code + CASL) —— 这个**人**能做什么
 * - 信任级别(trustLevel)         —— 这个服务的**代码提供方**有多可信
 * - 能力授权(grants)             —— 这个**服务**能访问什么
 *
 * 信任级别只提供新登记服务的默认授权集,以及与级别绑定的硬约束;
 * **运行时的授权判据始终是 grants**,不是级别。这是刻意的:
 * "可以访问什么"必须是可配置的,不能焊死在级别上。
 */

export const SERVICE_TRUST_LEVELS = ["first-party", "second-party", "third-party"] as const;

export type ServiceTrustLevel = (typeof SERVICE_TRUST_LEVELS)[number];

export const DEFAULT_TRUST_LEVEL: ServiceTrustLevel = "first-party";

/**
 * 首批 grant code。只定义确实已有消费方的项——新增一个 grant 成本很低,
 * 预先设计一整套权限体系成本很高,而且大概率设计的不是实际需要的那套。
 */
export const GRANT_CODES = [
    "user-profile:read-basic",
    "user-profile:read-full",
    "points:grant",
    "oss:upload",
    "shortlink:create",
    "cache:read",
    "cache:write",
    "order:create",
    "order:verify",
    "commerce:product-extensions:write",
    "commerce:transaction:prepare",
    "commerce:transaction:price",
    "commerce:refund:request",
    "commerce:fulfillment:report",
    "commerce:provider-control",
    "commerce:provider-events",
    "auth:introspect",
    // 仅 Remote Provider 显式获授；绝不能因 first-party 默认集合而自动拥有。
    "identity:assert",
    // 仅经显式授予且绑定白名单的服务可读取当前 Generic OIDC 会话已核验的外部主体。
    "auth:oidc-actor:read",
    // Node bootstrap is private to explicitly granted application owners.
    "shell-config:read",
    // 应用用自己的服务身份提交模型声明、读写本应用的记录。
    // 属于应用数据边界内的能力，只对声明了它的应用显式授予。
    "content-model:define",
    "content-record:read",
    "content-record:write",
    "messaging:send",
    "messaging:send-direct",
    "messaging:read",
    "portal-domain:request",
] as const;

export type GrantCode = (typeof GRANT_CODES)[number];

/**
 * 只能显式授予的能力：不进入任何信任级别的默认集合。
 * 新增这类 grant 时在这里登记，而不是依赖默认集合里的逐项排除。
 */
const EXPLICIT_ONLY_GRANTS: readonly string[] = [
    "auth:oidc-actor:read",
    "order:verify",
    "commerce:product-extensions:write",
    "commerce:transaction:prepare",
    "commerce:transaction:price",
    "commerce:refund:request",
    "commerce:fulfillment:report",
    "commerce:provider-control",
    "commerce:provider-events",
    "identity:assert",
    "shell-config:read",
    "content-model:define",
    "content-record:read",
    "content-record:write",
    "messaging:send",
    "messaging:send-direct",
    "messaging:read",
    "portal-domain:request",
];

/**
 * 各信任级别的默认授权集。
 *
 * third-party **默认为空**:外部供应商的每一项能力都必须显式授予,
 * 不存在"因为登记了所以自动能用"的能力。
 */
export const DEFAULT_GRANTS_BY_TRUST_LEVEL: Record<ServiceTrustLevel, string[]> = {
    "first-party": GRANT_CODES.filter((grant) => !EXPLICIT_ONLY_GRANTS.includes(grant)),
    "second-party": ["user-profile:read-basic", "oss:upload", "shortlink:create"],
    "third-party": [],
};

export function isServiceTrustLevel(value: unknown): value is ServiceTrustLevel {
    return SERVICE_TRUST_LEVELS.includes(value as ServiceTrustLevel);
}

export function defaultGrantsFor(trustLevel: ServiceTrustLevel): string[] {
    return [...(DEFAULT_GRANTS_BY_TRUST_LEVEL[trustLevel] ?? [])];
}
