import { BUILTIN_APPLICATION_KEYS } from "./entities/auth-application.entity";

/**
 * 行级应用归属读取：Realm/Connection 持标量 applicationKey（D9）。
 * fail-closed：缺失或未知归属一律回退内置 client-app——未知值永远不被当作 admin-app。
 * 代码中禁止按该返回值做「=== admin-app」式行为分支；行为分流只经应用行的能力引用。
 */
export function authApplicationKeyOf(row: { applicationKey?: string | null } | null | undefined): string {
    return row?.applicationKey === BUILTIN_APPLICATION_KEYS.admin ? BUILTIN_APPLICATION_KEYS.admin : BUILTIN_APPLICATION_KEYS.client;
}

/**
 * 行级应用归属的原始标量（按应用隔离的比较基准）：保留注册应用的任意 key
 * （如 partner-app），仅缺失时回退内置 client-app。跨行归属判定一律用本函数的
 * 返回值做同值比较（事务归属 ↔ Realm 归属、发布集合求交），不做值分支。
 */
export function authApplicationKeyScalar(row: { applicationKey?: string | null } | null | undefined): string {
    const key = row?.applicationKey;
    return typeof key === "string" && key.trim().length > 0 ? key : BUILTIN_APPLICATION_KEYS.client;
}

/** 控制面写入解析：缺省视为 client-app；非法值返回 null 由调用方拒绝。 */
export function parseAuthApplicationKey(value: unknown): string | null {
    if (value === undefined || value === BUILTIN_APPLICATION_KEYS.client) return BUILTIN_APPLICATION_KEYS.client;
    if (value === BUILTIN_APPLICATION_KEYS.admin) return BUILTIN_APPLICATION_KEYS.admin;
    return null;
}
