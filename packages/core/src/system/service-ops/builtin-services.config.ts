import { DEFAULT_GRANTS_BY_TRUST_LEVEL } from "./service-trust.constants";
import { ServiceRegistryEntity } from "./service-registry.entity";

/**
 * Builtin_Core_Service:平台自身组成部分,entry_type=none,不接 manifest/
 * install 流程,字段永不由平台运行时写回。随代码走,不占用
 * op_sys_service_registry 数据库行(Requirement 6)。
 *
 * baseUrl 允许环境变量覆盖——部署拓扑决定实际地址,这是这些服务与
 * db/service_ops_tables.sql 种子数据里硬编码 localhost 端口的现状问题
 * 的直接修复:种子数据从未支持按环境变量区分部署环境,配置声明用
 * `${VAR:default}` 式写法(与现有 shared/config/*.yml 的占位符约定一致)。
 */
export interface BuiltinCoreServiceConfig {
    key: string;
    name: string;
    baseUrl: string;
    healthPath?: string;
    metricsPath?: string;
    toolsPath?: string;
    grants?: string[];
    sortOrder: number;
}

export function builtinCoreServices(): BuiltinCoreServiceConfig[] {
    return [
        { key: "mosaic-admin", name: "Mosaic Admin", baseUrl: process.env.MOSAIC_ADMIN_BASE_URL || "http://localhost:8090", healthPath: "/api/health", sortOrder: 15 },
        {
            key: "mosaic-core",
            name: "Mosaic Core",
            baseUrl: process.env.MOSAIC_API_URL || "http://localhost:8084/api",
            healthPath: "/health",
            metricsPath: "/metrics-lite",
            sortOrder: 0,
        },
        {
            key: "mosaic-portal",
            name: "Mosaic Portal",
            baseUrl: process.env.MOSAIC_PORTAL_BASE_URL || "http://localhost:8086",
            healthPath: "/api/health",
            grants: ["shell-config:read"],
            sortOrder: 30,
        },
    ];
}

const BUILTIN_CORE_SERVICE_KEYS = new Set(builtinCoreServices().map((s) => s.key));

/** 供 upsert()/remove() 拦截判断用(Requirement 6.3),零数据库往返 */
export function isBuiltinCoreServiceKey(key: string): boolean {
    return BUILTIN_CORE_SERVICE_KEYS.has(key);
}

/** 转换为 rows() 合并视图需要的伪 entity 形状(其余治理字段取安全默认值) */
export function toBuiltinCoreServiceRow(cfg: BuiltinCoreServiceConfig): ServiceRegistryEntity {
    const row = new ServiceRegistryEntity();
    Object.assign(row, {
        id: -1, // 配置声明没有数据库自增 id,-1 是一个显式的"非数据库行"标记
        configurationRevision: 0,
        key: cfg.key,
        name: cfg.name,
        baseUrl: cfg.baseUrl,
        healthPath: cfg.healthPath ?? null,
        metricsPath: cfg.metricsPath ?? null,
        toolsPath: cfg.toolsPath ?? null,
        enabled: true,
        entryType: "none",
        embedUrl: null,
        menuTitle: null,
        menuIcon: null,
        permCode: null,
        pathPattern: null,
        portalVisibility: "primary",
        apiPathPrefixes: null,
        trustLevel: "first-party",
        grants: cfg.grants ?? DEFAULT_GRANTS_BY_TRUST_LEVEL["first-party"],
        parentKey: null,
        sortOrder: cfg.sortOrder,
        manifest: null,
        manifestVersion: null,
        manifestFingerprint: null,
        manifestFetchedAt: null,
        manifestFailedAt: null,
        manifestError: null,
        manifestPending: null,
        manifestPendingFingerprint: null,
        manifestPendingFields: null,
        manifestPendingAt: null,
        installStatus: "not_declared",
        installFingerprint: null,
        installedAt: null,
        installFailedAt: null,
        installError: null,
        createdAt: new Date(0),
        updatedAt: new Date(0),
    });
    return row;
}
