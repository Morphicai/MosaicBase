import { authApplicationKeyOf, parseAuthApplicationKey } from "./auth-application-domain";

/**
 * 应用归属（P2/D9）：Realm/Connection 持标量 applicationKey，归属即应用。
 * AuthEntryDomain 保留为「内置应用」的具名常量（CLIENT=client-app / ADMIN=admin-app）——
 * 应用是数据不是类型，新增应用不需要枚举扩展；代码中禁止按归属值做行为分支
 * （行为分流只经应用行的能力引用，见 D4）。
 */
export enum AuthEntryDomain {
    // 字面量必须与 BUILTIN_APPLICATION_KEYS 一致（auth-entry-domain.spec 钉死该不变量）；
    // TS 字符串枚举不允许计算成员，故此处重复字面量。
    CLIENT = "client-app",
    ADMIN = "admin-app",
}

/**
 * 读取行级应用归属;缺省(迁移前旧行、部分构造的实体、未写归属的旧事务)一律回退 client-app。
 * fail-closed:未知值永远不被当作 admin-app。
 */
export function authEntryDomainOf(row: { applicationKey?: string | null } | null | undefined): AuthEntryDomain {
    return authApplicationKeyOf(row) as AuthEntryDomain;
}

/** 解析控制面写入的归属字面量(兼容 client/admin 与 client-app/admin-app);非法值返回 null。 */
export function parseAuthEntryDomain(value: unknown): AuthEntryDomain | null {
    if (value === "client") return AuthEntryDomain.CLIENT;
    if (value === "admin") return AuthEntryDomain.ADMIN;
    return parseAuthApplicationKey(value) as AuthEntryDomain | null;
}
