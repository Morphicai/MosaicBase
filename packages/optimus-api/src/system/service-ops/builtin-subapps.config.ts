/**
 * Builtin_Subapp:随平台代码交付但接入 manifest/install 流程的应用。
 * 只声明 key+baseUrl(Discovery_Anchor 的最小锚点),可变观测状态仍走
 * 数据库,与第三方动态接入服务走同一条 Install_Reconciler 路径
 * (Requirement 7)。
 */
export interface BuiltinSubappConfig {
    key: string;
    baseUrl: string;
}

export function builtinSubapps(): BuiltinSubappConfig[] {
    return [
        { key: "partner-service", baseUrl: process.env.PARTNER_SERVICE_BASE_URL || "http://localhost:8089" },
        { key: "marketing-service", baseUrl: process.env.MARKETING_SERVICE_BASE_URL || "http://localhost:8090" },
        { key: "order-service", baseUrl: process.env.ORDER_SERVICE_BASE_URL || "http://localhost:8091" },
    ];
}
