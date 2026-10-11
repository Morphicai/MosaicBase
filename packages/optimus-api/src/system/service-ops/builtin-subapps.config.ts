/**
 * Builtin_Subapp:随平台代码交付但接入 manifest/install 流程的应用。
 *
 * `key`/`baseUrl` 是 Discovery_Anchor 的最小锚点；`scope`/`gatewayTargets`/
 * `menuTitle`/`menuIcon`/`permCode`/`permCodes` 是**平台裁决字段的初始值**——
 * 严格来说这些字段本该只由平台管理员在 ServiceOps 页面填写（manifest 拉取
 * 协议本身永远不会自动填充 `scope`/`gatewayTargets`，这是设计使然，见
 * `service-registry.service.ts` 头注释"平台裁决字段"一节），但内置服务是
 * 随平台代码一起交付的，它们该用哪个 Gateway scope 在写代码的时候就已经
 * 确定，不应该要求管理员在一个全新环境走完 setup 后还要手动操作一次才能
 * 让菜单出现——那样"内置"就名不副实。这里的值必须与对应服务自己的
 * `optimus-manifest.json`（menuTitle/menuIcon/permCode 等自声明字段）保持
 * 一致，manifest 拉取到之后经 REVIEW_FIELDS 裁决流程只是把这些初始值原样
 * "确认"一遍，不存在冲突。
 *
 * 可变观测状态（install_status、manifest 拉取结果等）仍然走数据库，与
 * 第三方动态接入服务走同一条 Install_Reconciler 路径(Requirement 7)——
 * 这里只提供两条路径（`ensureBuiltinSubappsRegistered()` 占位插入 / 种子
 * 数据首次写入）都需要用到的一致初始值，不是绕过该路径。
 */
export interface BuiltinSubappConfig {
    key: string;
    baseUrl: string;
    /** Gateway 业务域 scope，与该服务自己 manifest 声明的入口配套 */
    scope: string;
    menuTitle: string;
    menuIcon: string;
    permCode: string;
    permCodes: string[];
    gatewayTargets: Record<string, { serviceKey: string; basePath?: string }>;
}

export function builtinSubapps(): BuiltinSubappConfig[] {
    return [
        {
            key: "partner-service",
            baseUrl: process.env.PARTNER_SERVICE_BASE_URL || "http://localhost:8100",
            scope: "partner",
            menuTitle: "Partner service",
            menuIcon: "TeamOutlined",
            permCode: "partner-service:partner:read",
            permCodes: ["partner-service:partner:read"],
            gatewayTargets: {
                publicApi: { serviceKey: "partner-service", basePath: "" },
                admin: { serviceKey: "partner-service", basePath: "/admin" },
                internal: { serviceKey: "partner-service", basePath: "" },
                page: { serviceKey: "partner-service", basePath: "/admin" },
            },
        },
        {
            key: "marketing-service",
            baseUrl: process.env.MARKETING_SERVICE_BASE_URL || "http://localhost:8102",
            scope: "marketing",
            menuTitle: "Marketing service",
            menuIcon: "NotificationOutlined",
            permCode: "marketing-service:activity:read",
            permCodes: ["marketing-service:activity:read"],
            gatewayTargets: {
                publicApi: { serviceKey: "marketing-service", basePath: "" },
                admin: { serviceKey: "marketing-service", basePath: "/admin" },
                internal: { serviceKey: "marketing-service", basePath: "" },
                page: { serviceKey: "marketing-service", basePath: "/admin" },
            },
        },
        {
            key: "order-service",
            baseUrl: process.env.ORDER_SERVICE_BASE_URL || "http://localhost:8104",
            scope: "order",
            menuTitle: "Orders",
            menuIcon: "ShoppingCartOutlined",
            permCode: "order-service:order:read",
            permCodes: ["order-service:order:read", "order-service:product:read"],
            gatewayTargets: {
                publicApi: { serviceKey: "order-service", basePath: "" },
                admin: { serviceKey: "order-service", basePath: "/admin" },
                internal: { serviceKey: "order-service", basePath: "" },
                page: { serviceKey: "order-service", basePath: "/admin" },
            },
        },
    ];
}
