import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";
import { ServiceTrustLevel } from "./service-trust.constants";
import type { TextReference } from "@mosaic-base/site-contract";

/**
 * 服务目录专表。曾经复用字典集合行,但字典是通用业务数据的地盘——
 * 持 DataCollections 权限的人在数据集合页一个删除就能把整个服务目录端掉,
 * zone 路由/动态菜单/agent 工具发现全部失联。基础设施数据必须物理隔离:
 * 这张表只有 ServiceOps 门后的接口能碰,字典侧的任何操作都够不着它。
 * 字段列化而非 JSON 包:pathPattern 的唯一性下沉到 DB 兜底,应用层校验挂了也撞不进来。
 */
@Entity("op_sys_service_registry")
export class ServiceRegistryEntity {
    /** Management configuration only; observations never advance this revision. */
    @Column({ type: "integer", name: "configuration_revision", default: 1 })
    configurationRevision: number;

    @PrimaryGeneratedColumn()
    id: number;

    /** Generated entry belongs to one application service instance. */
    @Index()
    @Column({ name: "declaration_owner_id", type: "int", nullable: true })
    declarationOwnerId: number | null;

    @Index({ unique: true })
    @Column({ length: 50 })
    key: string;

    /** Gateway 业务域前缀。NULL 表示该服务暂不参与 scope 路由。 */
    @Index({ unique: true })
    @Column({ length: 50, nullable: true })
    scope: string | null;

    @Column({ length: 100 })
    name: string;

    @Column({ name: "base_url", length: 500 })
    baseUrl: string;

    @Column({ name: "health_path", length: 200, nullable: true })
    healthPath: string | null;

    @Column({ name: "metrics_path", length: 200, nullable: true })
    metricsPath: string | null;

    @Column({ name: "tools_path", length: 200, nullable: true })
    toolsPath: string | null;

    @Column({ default: true })
    enabled: boolean;

    /** none=无入口;embed=iframe 嵌入管理基座;zone=C 端路径分区 */
    @Column({ name: "entry_type", length: 10, default: "none" })
    entryType: "none" | "embed" | "zone";

    @Column({ name: "embed_url", length: 500, nullable: true })
    embedUrl: string | null;

    /** The verified release whose Admin entry is explicitly trusted as first-party code. */
    @Column({ name: "admin_esm_app", type: "simple-json", nullable: true })
    adminEsmApp: { appId: string; deploymentId: string; codeTrust: "first-party" } | null;

    @Column({ name: "menu_title", length: 100, nullable: true })
    menuTitle: string | null;

    @Column({ name: "menu_title_reference", type: "simple-json", nullable: true })
    menuTitleReference: TextReference | null;

    @Column({ name: "menu_icon", length: 50, nullable: true })
    menuIcon: string | null;

    @Column({ name: "perm_code", length: 255, nullable: true })
    permCode: string | null;

    /** 顶层应用入口可由多个内部模块权限任一命中；permCode 保留兼容单入口服务。 */
    @Column({ name: "perm_codes", type: "simple-json", nullable: true })
    permCodes: string[] | null;

    /** zone 专用页面命名空间 pattern(静态段/:param/结尾 *)。DB 唯一索引兜底(MySQL 下多个 NULL 不冲突,非 zone 条目留空) */
    @Index({ unique: true })
    @Column({ name: "path_pattern", length: 200, nullable: true })
    pathPattern: string | null;

    /** Operator-approved name. Disabled rows continue to reserve their name. */
    @Index("uq_service_registry_page_entry_name", { unique: true })
    @Column({ name: "page_entry_name", type: "varchar", length: 50, nullable: true })
    pageEntryName: string | null;

    @Column({ name: "portal_asset", type: "boolean", default: false })
    portalAsset: boolean;

    /** Fence an in-progress Commerce bind against release of its disabled registry entry. */
    @Column({ name: "commerce_binding_started", type: "boolean", default: false })
    commerceBindingStarted: boolean;

    /** zone 的主域可见性: primary=参与主域分发与导航; mapped-only=仅允许由已批准映射域挂载 */
    @Column({ name: "portal_visibility", type: "varchar", length: 16, default: "primary" })
    portalVisibility: "primary" | "mapped-only";

    /**
     * 已废弃的迁移列。历史数据保留以便回滚审计，但运行时不再读取或写入；
     * Gateway 的唯一路由事实源是 scope + gateway_targets。
     */
    @Column({ name: "api_path_prefixes", type: "simple-json", nullable: true })
    apiPathPrefixes: string[] | null;

    /** 各 Plane 的目标服务与本地挂载前缀。未配置的 Plane 默认指向本行服务。 */
    @Column({ name: "gateway_targets", type: "simple-json", nullable: true })
    gatewayTargets: Record<string, { serviceKey: string; basePath?: string }> | null;

    /** scope/target 的配置版本；只由平台递增，便于发布、审计和回滚。 */
    @Column({ name: "gateway_config_version", default: 1 })
    gatewayConfigVersion: number;

    /** 当前配置指纹，禁止子应用自声明。 */
    @Column({ name: "gateway_config_revision", length: 64, nullable: true })
    gatewayConfigRevision: string | null;

    /** 最近一次生效配置，作为受控回滚输入而不是人工改 JSON。 */
    @Column({ name: "gateway_config_previous", type: "simple-json", nullable: true })
    gatewayConfigPrevious: { scope: string | null; gatewayTargets: Record<string, unknown> | null; version: number } | null;

    /**
     * 代码提供方的可信程度,**不是业务重要性**——一方服务可以处理核心支付,
     * 三方服务可以只做活动页。它只决定新登记时的默认 grants,以及与级别绑定的
     * 硬约束(third-party 不得与平台共用数据库实例)。运行时授权判据始终是 grants。
     */
    @Column({ name: "trust_level", length: 20, default: "first-party" })
    trustLevel: ServiceTrustLevel;

    /**
     * 该服务被授予的平台能力,形如 `["user-profile:read-basic", "points:grant"]`。
     * 这是**服务的**权限码,与用户权限码(perm_code + CASL)平行但体系独立:
     * 服务的授权不能通过转发一个高权限用户的 token 获得。
     */
    @Column({ name: "grants", type: "simple-json", nullable: true })
    grants: string[] | null;

    /**
     * 归组到哪条记录之下(指向另一行的 key)。空 = 顶层。
     *
     * 自引用而不是建"分组表":这里的关系是"多条记录归同一个父",一个可空字段就够了,
     * 建表反而要多维护一份主键与一层 join。
     *
     * **只支持两层**(父 → 子,子不能再有子)——父必须是顶层记录,写入时校验。
     * 层数放开会让侧边栏和权限过滤的组合情况迅速变多,而现在没有这个需求。
     */
    @Column({ name: "parent_key", length: 50, nullable: true })
    parentKey: string | null;

    @Column({ name: "sort_order", default: 0 })
    sortOrder: number;

    /**
     * 当前生效的 manifest,**只有自声明字段**。
     *
     * 不复用 `grants`:那是「平台授予这个服务的能力」,方向与 manifest 相反
     * (manifest 是「这个服务自称有什么能力」)。混一个字段,下一个人一定搞错——
     * 一边是平台裁决、子应用自报无效,另一边正是子应用自报的内容。
     *
     * 平台裁决字段(key/baseUrl/enabled/trustLevel/grants/parentKey/sortOrder)
     * 一律不落这里:存进去会让读库的人以为它们生效了。被忽略了什么、为什么,
     * 记在 manifest 历史的 `ignoredFields` 里给管理员看——拉取模式**没有**
     * 回给子应用的通道,不给管理员看的话作者会一直以为自己配生效了。
     */
    @Column({ name: "manifest", type: "simple-json", nullable: true })
    manifest: Record<string, unknown> | null;

    @Column({ name: "manifest_version", type: "int", nullable: true })
    manifestVersion: number | null;

    /**
     * 当前生效指纹。**判等只看它,不看子应用自报的 `revision`**——
     * 验证依据不能交给被验证方:子应用完全可以改了内容而不递增版本号,
     * 平台唯一能自己确认的就是内容本身。
     */
    @Column({ name: "manifest_fingerprint", length: 64, nullable: true })
    manifestFingerprint: string | null;

    /** 上次拉取**成功**的时间。与 health 探测是两回事,展示上也要分开 */
    @Column({ name: "manifest_fetched_at", type: "datetime", nullable: true })
    manifestFetchedAt: Date | null;

    /** 上次失败的时间。没有它,`manifestError` 说不清是刚失败还是三天前 */
    @Column({ name: "manifest_failed_at", type: "datetime", nullable: true })
    manifestFailedAt: Date | null;

    /**
     * 最近一次失败原因,拉取成功时清空。
     *
     * **拉取失败不清除 `manifest`**:一份半年前的 manifest 被当成现状,比拉不到
     * 更危险——所以现状留着,同时把「它已经半年没更新过」明确写出来。
     */
    @Column({ name: "manifest_error", length: 500, nullable: true })
    manifestError: string | null;

    /**
     * 最近一次包含需裁决字段的自声明。它不会改变线上路由/入口，直到管理员批准。
     */
    @Column({ name: "manifest_pending", type: "simple-json", nullable: true })
    manifestPending: Record<string, unknown> | null;

    @Column({ name: "manifest_pending_fingerprint", length: 64, nullable: true })
    manifestPendingFingerprint: string | null;

    @Column({ name: "manifest_pending_fields", type: "simple-json", nullable: true })
    manifestPendingFields: Array<{ field: string; from: unknown; to: unknown; reason: string }> | null;

    @Column({ name: "manifest_pending_at", type: "datetime", nullable: true })
    manifestPendingAt: Date | null;

    /**
     * Observed_Install_State。与 manifest* 字段组物理分列——
     * 两者性质不同:manifest* 记录"平台上次拉取到了什么",install* 记录
     * "平台上次尝试调用安装端点的结果",复用同一组列会让"拉取成功但安装
     * 失败"这种常见的中间态无法表达。
     */
    @Column({ name: "install_status", length: 20, default: "not_declared" })
    installStatus: "not_declared" | "pending" | "in_progress" | "installed" | "failed";

    /**
     * Desired_Install_State 的窄指纹(installFingerprint()计算),不是
     * manifestFingerprint。为 null 表示"从未成功安装过"。
     */
    @Column({ name: "install_fingerprint", length: 64, nullable: true })
    installFingerprint: string | null;

    /** 上次安装**成功**的时间 */
    @Column({ name: "installed_at", type: "datetime", nullable: true })
    installedAt: Date | null;

    /** 上次安装失败的时间。与 manifestFailedAt 同样的理由:没有它说不清是刚失败还是很久以前 */
    @Column({ name: "install_failed_at", type: "datetime", nullable: true })
    installFailedAt: Date | null;

    /** 最近一次失败原因,安装成功时清空 */
    @Column({ name: "install_error", length: 500, nullable: true })
    installError: string | null;

    @CreateDateColumn({ name: "created_at" })
    createdAt: Date;

    @UpdateDateColumn({ name: "updated_at" })
    updatedAt: Date;
}
