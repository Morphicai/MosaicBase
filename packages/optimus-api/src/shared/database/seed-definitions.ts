import { BRAND_NAME } from "@optimus/brand";
/**
 * Seed_Definition：种子数据的引擎无关描述（onboarding-seed-abstraction spec，Requirement 1.1/1.2）。
 *
 * 本文件是纯数据模块，**不 import 任何 `@nestjs/*`/`typeorm` 符号**（Architecture 决策 1）。
 * 这是为了让 `optimus-ui` 能够直接消费这份数据（见 design.md "跨包消费方案"一节），
 * 不需要引入 `optimus-api` 的 NestJS/TypeORM 运行时依赖。
 *
 * 历史基础数据最初逐行迁移自 `packages/optimus-api/db/optimus-minimal.sql`；此后新增的
 * 权限与服务目录记录也在这里维护。这里是**当前干净安装模板**的唯一事实源，而不是
 * 历史 SQL 的逐字镜像。消费方（`SeedRunnerService`）负责把这些常量写入对应的数据库表。
 */

/**
 * 当前干净安装模板的修订号。它随 Seed Definition 或关系型 Auth baseline 改变而递增，
 * 记录"这个环境最初使用了哪个模板"，不是已有环境的自动升级开关；已有数据的修复
 * 或迁移仍必须使用 TypeORM migration。
 */
export const BOOTSTRAP_DATA_REVISION = "2026-10-05.3";

/**
 * 单张表的种子数据描述。
 */
export interface SeedTableDefinition<T = Record<string, unknown>> {
    /** 目标表名，用于 Seed_Runner 反查对应 entity/唯一键，也用于错误消息定位 */
    table: string;
    /** 判断"记录已存在"的唯一键字段名（camelCase），对应现状 INSERT IGNORE 依赖的唯一索引 */
    uniqueBy: (keyof T)[];
    /** 现状 optimus-minimal.sql 中对应表的全部数据行 */
    rows: T[];
    /**
     * 字段名列表：本表记录首次插入时，这些字段会被强制置为 `null`（忽略
     * `rows` 里写的值），全部 `SEED_DEFINITIONS` 写入完成后由 Seed_Runner
     * 统一执行一次 `UPDATE`，把这些字段的真实值补写回去（见
     * `SeedRunnerService.run()` 的两阶段流程）。
     *
     * 用于解决自引用/循环外键场景——本仓库当前唯一实例：
     * `op_sys_article.current_version_id`/`published_version_id` 指向
     * `op_sys_article_version.id`，而 `op_sys_article_version.article_id`
     * 又指向 `op_sys_article.id`，两表互相引用。现状生产 MySQL 的原始
     * DDL（`db/optimus-minimal.sql`）从未声明这两处外键约束，只是普通
     * `bigint` 列，所以 MySQL 下任意插入顺序都能成功；但 SQLite 分支下
     * TypeORM 从 `@ManyToOne`/`@JoinColumn` 关联自动生成真实外键约束
     * （`synchronize: true` 是 SQLite 场景固定行为），且
     * `BetterSqlite3Driver` 连接时硬编码执行 `PRAGMA foreign_keys = ON`
     * 强制启用外键检查——这意味着任何插入顺序都会在某一步违反外键约束
     * （已用真实内存 SQLite 连接复现确认：`FOREIGN KEY constraint
     * failed`）。这是 Requirement 1.4"三引擎行为一致"下必须新增处理的
     * 跨引擎差异，不是回归：两个字段本身可空（`nullable: true`），先插入
     * `null`（对可空外键列，SQLite/MySQL/PostgreSQL 均不做约束检查）、
     * 等被引用的 `op_sys_article_version` 行写入后再补写真实值，插入
     * 顺序上不再有循环依赖。
     */
    deferredFields?: (keyof T)[];
}

// ============================================================================
// op_sys_role（对应 optimus-minimal.sql 第 249-254 行，3 行）
// ============================================================================

export interface RoleSeedRow {
    id: number;
    name: string;
    remark: string;
}

/**
 * uniqueBy 用 `id`：op_sys_role 除主键外没有其它唯一索引，
 * 现状 INSERT IGNORE 实际依赖的就是主键 id 的唯一性。
 */
export const roleSeed: SeedTableDefinition<RoleSeedRow> = {
    table: "op_sys_role",
    uniqueBy: ["id"],
    rows: [
        { id: 1, name: "管理员", remark: "系统管理员，拥有所有权限" },
        { id: 2, name: "运营", remark: "运营人员，拥有内容管理权限" },
        { id: 3, name: "普通用户", remark: "普通用户，基础权限" },
    ],
};

// ============================================================================
// op_sys_document（对应 optimus-minimal.sql 第 106-141 行，15 行）
// ============================================================================

export interface DocumentSeedRow {
    id: number;
    docKey: string;
    source: string;
    type: string;
    content: string;
    userId: string;
    description: string;
    isPublic: boolean;
    showOnMenu: boolean;
    isBuiltIn: boolean;
}

/**
 * uniqueBy 用 `docKey`：op_sys_document 的 `idx_doc_key_unique` 唯一索引就是
 * 现状 INSERT IGNORE 真正依赖的唯一约束（不是主键 id）。
 */
export const documentSeed: SeedTableDefinition<DocumentSeedRow> = {
    table: "op_sys_document",
    uniqueBy: ["docKey"],
    // Site configuration lives in op_sys_site; no installation-specific public templates.
    rows: [],
};

// ============================================================================
// op_sys_document_perm（对应 optimus-minimal.sql 第 156-179 行，27 行：管理员 15 条 + 运营 12 条）
// ============================================================================

export interface DocumentPermSeedRow {
    id: number;
    userId: number;
    roleId: number;
    documentId: number;
}

/**
 * uniqueBy 用 `id`：op_sys_document_perm 除主键外没有其它唯一索引，
 * 现状 INSERT IGNORE 实际依赖的就是主键 id 的唯一性。
 */
export const documentPermSeed: SeedTableDefinition<DocumentPermSeedRow> = {
    table: "op_sys_document_perm",
    uniqueBy: ["id"],
    // Site configuration lives in op_sys_site; no installation-specific public templates.
    rows: [],
};

// ============================================================================
// op_sys_role_menu（对应 optimus-minimal.sql 第 316-326 行 + 第 926 行，21 行）
// ============================================================================

export interface RoleMenuSeedRow {
    id: number;
    roleId: number;
    permissionCode: string;
}

/**
 * uniqueBy 用 `id`：op_sys_role_menu 除主键外没有其它唯一索引，
 * 现状 INSERT IGNORE 实际依赖的就是主键 id 的唯一性。
 *
 * `rows` 不仅覆盖 `optimus-minimal.sql` 本体，还并入了 `db/` 目录下 5 个
 * 历史迁移文件里对 `op_sys_role_menu` 的追加 `INSERT IGNORE`（`agent_seed.sql`/
 * `form_tables.sql`/`i18n_tables.sql`/`perm_hardening_20260824.sql`/
 * `service_ops_tables.sql`）——这些文件本身仍然是"不属于 Requirement 1
 * 改造范围的历史一次性迁移脚本"（不会被拆成 SeedRunner 消费的表定义，
 * 不影响本 spec Requirement 1 的写入实现），但它们的授权结果是生产环境
 * 里角色真实持有的权限码集合的一部分。`optimus-ui` 的
 * `routes.perm-consistency.test.js` 断言的是"角色权限 × 菜单可达性"的
 * 完整一致性，必须看到角色的完整持码集合，否则会把 `platform:agent:*`/
 * `platform:backup:*`/`platform:form:*`/`platform:short-link:*` 等真实
 * 存在、真实被授权的码误判为"无人可用"（Requirement 5.2 的回归要求：
 * 改造后 `loadSeedRoles()` 解析结果必须与改造前对全部 `db/*.sql` 解析
 * 结果完全一致）。`perm_three_segment_20260906.sql`/
 * `marketing_permission_namespace_migration_20260912.sql` 两个文件只是
 * UPDATE/DELETE 迁移（把旧扁平码改写成三段码），`optimus-minimal.sql`
 * 本体已经是迁移后的最终三段码形态，这两个文件不再贡献任何新增行，
 * 因此不需要在这里体现。
 */
export const roleMenuSeed: SeedTableDefinition<RoleMenuSeedRow> = {
    table: "op_sys_role_menu",
    uniqueBy: ["id"],
    rows: [
        // 管理员角色（role_id=1）拥有所有权限 —— 对应现状第 316-321 行，11 条记录
        { id: 2, roleId: 1, permissionCode: "platform:permission:write" },
        { id: 3, roleId: 1, permissionCode: "platform:user:read" },
        { id: 1005, roleId: 1, permissionCode: "platform:user:write" },
        { id: 4, roleId: 1, permissionCode: "platform:role:read" },
        { id: 1006, roleId: 1, permissionCode: "platform:role:write" },
        { id: 5, roleId: 1, permissionCode: "platform:content:read" },
        { id: 1007, roleId: 1, permissionCode: "platform:content:write" },
        { id: 8, roleId: 1, permissionCode: "platform:document:read" },
        { id: 1008, roleId: 1, permissionCode: "platform:document:write" },
        { id: 9, roleId: 1, permissionCode: "platform:file:read" },
        { id: 1009, roleId: 1, permissionCode: "platform:file:write" },
        // 运营角色（role_id=2）拥有内容管理权限 —— 对应现状第 324-326 行，6 条记录
        { id: 12, roleId: 2, permissionCode: "platform:content:read" },
        { id: 1010, roleId: 2, permissionCode: "platform:content:write" },
        { id: 15, roleId: 2, permissionCode: "platform:document:read" },
        { id: 1011, roleId: 2, permissionCode: "platform:document:write" },
        { id: 16, roleId: 2, permissionCode: "platform:file:read" },
        { id: 1012, roleId: 2, permissionCode: "platform:file:write" },
        // dictionary 权限码 —— 对应现状第 926 行，4 条记录
        { id: 60, roleId: 1, permissionCode: "platform:dictionary:read" },
        { id: 1013, roleId: 1, permissionCode: "platform:dictionary:write" },
        { id: 61, roleId: 2, permissionCode: "platform:dictionary:read" },
        { id: 1014, roleId: 2, permissionCode: "platform:dictionary:write" },
        // agent_seed.sql：智能助理控制台权限码
        { id: 66, roleId: 1, permissionCode: "platform:agent:read" },
        { id: 1000, roleId: 1, permissionCode: "platform:agent:write" },
        { id: 67, roleId: 2, permissionCode: "platform:agent:read" },
        { id: 1001, roleId: 2, permissionCode: "platform:agent:write" },
        // i18n_tables.sql：多语言管理菜单权限码
        { id: 64, roleId: 1, permissionCode: "platform:i18n:read" },
        { id: 1003, roleId: 1, permissionCode: "platform:i18n:write" },
        { id: 65, roleId: 2, permissionCode: "platform:i18n:read" },
        { id: 1004, roleId: 2, permissionCode: "platform:i18n:write" },
        // form_tables.sql：表单管理权限码
        { id: 31, roleId: 1, permissionCode: "platform:form:read" },
        { id: 1002, roleId: 1, permissionCode: "platform:form:write" },
        // perm_hardening_20260824.sql：权限收权迭代补发的权限码
        // order-service 独立化(Gateway Scope Routing 迭代)后命名空间由
        // platform:order:* 迁移为 order-service:order:*，见
        // order_service_permission_migration_20260912.sql
        { id: 74, roleId: 1, permissionCode: "order-service:order:read" },
        { id: 75, roleId: 2, permissionCode: "order-service:order:read" },
        { id: 76, roleId: 1, permissionCode: "marketing-service:appointment:read" },
        { id: 77, roleId: 2, permissionCode: "marketing-service:appointment:read" },
        { id: 78, roleId: 1, permissionCode: "platform:contact:read" },
        { id: 1015, roleId: 1, permissionCode: "platform:contact:write" },
        { id: 79, roleId: 2, permissionCode: "platform:contact:read" },
        { id: 1016, roleId: 2, permissionCode: "platform:contact:write" },
        { id: 80, roleId: 1, permissionCode: "marketing-service:reward-claim:read" },
        { id: 1017, roleId: 1, permissionCode: "marketing-service:reward-claim:write" },
        { id: 81, roleId: 2, permissionCode: "marketing-service:reward-claim:read" },
        { id: 1018, roleId: 2, permissionCode: "marketing-service:reward-claim:write" },
        { id: 82, roleId: 1, permissionCode: "marketing-service:activity:read" },
        { id: 83, roleId: 2, permissionCode: "marketing-service:activity:read" },
        { id: 84, roleId: 1, permissionCode: "partner-service:partner:read" },
        { id: 1019, roleId: 1, permissionCode: "partner-service:partner:write" },
        { id: 85, roleId: 2, permissionCode: "partner-service:partner:read" },
        { id: 1020, roleId: 2, permissionCode: "partner-service:partner:write" },
        // PartnerDataManagement 迁移后的码：没有对应页面（合伙人页面已迁 embed），
        // 但仍是活的接口码——守着 partner-service 的
        // POST /biz/partner/admin/cache/refresh，删掉会导致除超管外没人能刷新
        // 积分缓存（见 perm_hardening_20260824.sql 原始注释）
        { id: 86, roleId: 1, permissionCode: "partner-service:cache:write" },
        { id: 87, roleId: 2, permissionCode: "partner-service:cache:write" },
        { id: 88, roleId: 1, permissionCode: "partner-service:external-task:read" },
        { id: 1021, roleId: 1, permissionCode: "partner-service:external-task:write" },
        { id: 89, roleId: 2, permissionCode: "partner-service:external-task:read" },
        { id: 1022, roleId: 2, permissionCode: "partner-service:external-task:write" },
        { id: 90, roleId: 1, permissionCode: "platform:operation-log:read" },
        { id: 91, roleId: 2, permissionCode: "platform:operation-log:read" },
        // service_ops_tables.sql：ServiceOps/DatabaseBackup/ContentShortLink 权限码
        { id: 68, roleId: 1, permissionCode: "platform:service:read" },
        { id: 1023, roleId: 1, permissionCode: "platform:service:write" },
        { id: 69, roleId: 2, permissionCode: "platform:service:read" },
        { id: 1024, roleId: 2, permissionCode: "platform:service:write" },
        { id: 70, roleId: 1, permissionCode: "platform:backup:read" },
        { id: 1025, roleId: 1, permissionCode: "platform:backup:write" },
        { id: 71, roleId: 2, permissionCode: "platform:backup:read" },
        { id: 1026, roleId: 2, permissionCode: "platform:backup:write" },
        { id: 72, roleId: 1, permissionCode: "platform:short-link:read" },
        { id: 1027, roleId: 1, permissionCode: "platform:short-link:write" },
        { id: 73, roleId: 2, permissionCode: "platform:short-link:read" },
        { id: 1028, roleId: 2, permissionCode: "platform:short-link:write" },
        // order_service_product_permission_seed.sql：商品目录管理权限码
        { id: 1030, roleId: 1, permissionCode: "order-service:product:read" },
        { id: 1031, roleId: 1, permissionCode: "order-service:product:write" },
        { id: 1032, roleId: 1, permissionCode: "order-service:order:write" },
    ],
};

// ============================================================================
// op_sys_category（对应 optimus-minimal.sql 第 226-231 行，3 行）
// ============================================================================

export interface CategorySeedRow {
    id: number;
    name: string;
    code: string;
    description: string;
    isBuiltIn: boolean;
    config: Record<string, unknown>;
    sortWeight: number;
}

/**
 * uniqueBy 用 `code`：op_sys_category 的 `idx_code`（`code` 列 `UNIQUE`）
 * 是现状 INSERT IGNORE 真正依赖的唯一约束（不是主键 id）。
 */
export const categorySeed: SeedTableDefinition<CategorySeedRow> = {
    table: "op_sys_category",
    uniqueBy: ["code"],
    rows: [
        {
            id: 1,
            name: "News",
            code: "news",
            description: "News and information articles",
            isBuiltIn: true,
            config: { maxCoverImages: 3, maxVersions: 10 },
            sortWeight: 100,
        },
        {
            id: 2,
            name: "Activity",
            code: "activity",
            description: "Activity related articles",
            isBuiltIn: true,
            config: { maxCoverImages: 5, maxVersions: 15 },
            sortWeight: 90,
        },
        {
            id: 3,
            name: "Announcement",
            code: "announcement",
            description: "Announcement and notice articles",
            isBuiltIn: true,
            config: { maxCoverImages: 1, maxVersions: 5 },
            sortWeight: 80,
        },
    ],
};

// ============================================================================
// op_sys_article（对应 optimus-minimal.sql 第 251-256 行，1 行）
// ============================================================================

export interface ArticleSeedRow {
    id: number;
    slug: string;
    language: string;
    translationGroup: string;
    status: string;
    publishedAt: string;
    currentVersionId: number;
    publishedVersionId: number;
    categoryId: number;
    userId: string;
    isDeleted: boolean;
}

/**
 * uniqueBy 用 `language` + `slug`：`slug` 的唯一性自
 * 1791170000000-ArticleLocalization 起是**语言内**的（`uk_article_language_slug`），
 * 不再是全局唯一，单查 `slug` 会漏判其他语言的同名行。
 */
export const articleSeed: SeedTableDefinition<ArticleSeedRow> = {
    table: "op_sys_article",
    uniqueBy: ["language", "slug"],
    // 见 SeedTableDefinition.deferredFields 头注释：与 op_sys_article_version
    // 互相引用，先插入 null，article_version 写入后由 Seed_Runner 统一补写。
    deferredFields: ["currentVersionId", "publishedVersionId"],
    rows: [
        {
            id: 1,
            slug: "welcome-to-morphix",
            language: "zh-CN",
            // 与迁移回填规则一致（`translation_group = id`）：种子行是全新安装
            // 路径下的「第一行」，升级路径下 id=1 那一行也回填成同一个值，
            // 两条路径得到同一个译文组标识，排查时不会出现同一篇文章两个组 id。
            translationGroup: "1",
            status: "published",
            publishedAt: "2024-01-01 10:00:00",
            currentVersionId: 1,
            publishedVersionId: 1,
            categoryId: 1,
            userId: "1",
            isDeleted: false,
        },
        {
            // 同一篇文章的英文译文：共享译文组 "1"，可复用同一个 slug
            // （slug 唯一性只在该语言内成立，见 design.md D2）。两行各自独立
            // 持有发布状态——这是「分语言发布」在种子数据里的范例。
            id: 2,
            slug: "welcome-to-morphix",
            language: "en-US",
            translationGroup: "1",
            status: "published",
            publishedAt: "2024-01-01 10:00:00",
            currentVersionId: 2,
            publishedVersionId: 2,
            categoryId: 1,
            userId: "1",
            isDeleted: false,
        },
    ],
};

// ============================================================================
// op_sys_article_version（对应 optimus-minimal.sql 第 279-282 行，1 行）
// ============================================================================

export interface ArticleVersionSeedRow {
    id: number;
    articleId: number;
    versionNumber: number;
    title: string;
    summary: string;
    content: string;
    publicationMeta: { slug: string; categoryId: number };
    coverImages: string[] | null;
    sortWeight: number;
    seoTitle: string;
    seoDescription: string;
    seoKeywords: string;
    status: string;
    isCurrent: boolean;
    userId: string;
}

/**
 * uniqueBy 用 `articleId`+`versionNumber` 组合：op_sys_article_version 的
 * `uk_article_version`（`UNIQUE (article_id, version_number)`）复合唯一索引
 * 是现状 INSERT IGNORE 真正依赖的唯一约束（不是主键 id）。
 */
export const articleVersionSeed: SeedTableDefinition<ArticleVersionSeedRow> = {
    table: "op_sys_article_version",
    uniqueBy: ["articleId", "versionNumber"],
    rows: [
        {
            id: 1,
            articleId: 1,
            versionNumber: 1,
            // 这是一篇中文文章的版本内容，标题与正文都用中文——文案语言必须与
            // 文章行的 `language` 一致，否则访客按语言取到的是另一种语言的正文。
            title: `欢迎使用 ${BRAND_NAME}`,
            summary:
                `${BRAND_NAME} 是可以自部署的应用平台，内置身份、权限、服务接入与内容管理。`,
            content: `欢迎使用 ${BRAND_NAME}

${BRAND_NAME} 是面向现代 Web 应用的可自部署应用平台。后端使用 NestJS，管理后台使用 React，面向访客的前端使用 Next.js，为内容、用户、权限与文件的管理提供了坚实的基础。

主要能力：
- 带版本管理的内容编辑
- 基于角色的访问控制与权限
- 文件上传与存储管理
- 现代管理后台
- RESTful API 架构
- 全程 TypeScript，类型安全

${BRAND_NAME} 让开发者与内容创作者都能轻松构建和运营复杂的 Web 应用。`,
            publicationMeta: { slug: "welcome-to-morphix", categoryId: 1 },
            coverImages: null,
            sortWeight: 100,
            seoTitle: `欢迎使用 ${BRAND_NAME}`,
            seoDescription: `${BRAND_NAME} —— 可自部署的应用平台`,
            seoKeywords: `${BRAND_NAME},应用平台,内容管理,NestJS,React,Next.js`,
            status: "published",
            isCurrent: true,
            userId: "1",
        },
        {
            // 英文译文的第一版：与中文版本各自独立，互不影响发布状态。
            id: 2,
            articleId: 2,
            versionNumber: 1,
            title: `Welcome to ${BRAND_NAME}`,
            summary:
                `${BRAND_NAME} is a self-hosted application platform with shared identity, permissions, service integration and content management.`,
            content: `Welcome to ${BRAND_NAME}

${BRAND_NAME} is a self-hosted application platform designed for modern web applications. Built with cutting-edge technologies including NestJS for the backend, React for the admin interface, and Next.js for the client-facing frontend, ${BRAND_NAME} provides a robust foundation for managing content, users, permissions, and more.

Key Features:
- Flexible content management with article versioning
- Role-based access control and permissions
- File upload and storage management
- Modern admin dashboard
- RESTful API architecture
- TypeScript throughout for type safety

${BRAND_NAME} empowers developers and content creators to build and manage sophisticated web applications with ease.`,
            publicationMeta: { slug: "welcome-to-morphix", categoryId: 1 },
            coverImages: null,
            sortWeight: 100,
            seoTitle: `Welcome to ${BRAND_NAME}`,
            seoDescription: `${BRAND_NAME} - A self-hosted application platform`,
            seoKeywords: `${BRAND_NAME},Application Platform,Content Management,NestJS,React,Next.js`,
            status: "published",
            isCurrent: true,
            userId: "1",
        },
    ],
};

// ============================================================================
// op_sys_dictionary_collection（现状 0 行 —— 演示数据治理清空，见下方说明）
// ============================================================================

export interface DictionaryCollectionSeedRow {
    id: number;
    name: string;
    displayName: string;
    description: string;
    dataType: string;
    accessType: string;
    status?: string;
    schema?: Record<string, unknown>;
}

/**
 * uniqueBy 用 `name`：op_sys_dictionary_collection 的 `idx_name`（`UNIQUE`）
 * 是现状 INSERT IGNORE 真正依赖的唯一约束（不是主键 id）。
 *
 * `rows` 现为空数组：`dynamic-content`（optimus-next 官网首页 Hero 文案）、
 * `site-features`（官网首页 Features 卡片文案）、`demo-activity-config`
 * （子应用嵌入协议验收示例，且 `access_type` 是 `public_write`——匿名可写，
 * 是不必要的匿名写入口）三个集合都是"平台自己的演示/营销内容"，不属于
 * 通用 CMS 应该内置的初始化种子（真实用户走安装向导时不需要也不应该看到
 * 别人官网的产品介绍文案），已在一次演示数据治理里整体移除（用户实测
 * 全新环境安装向导流程后确认）。`op_sys_dictionary_collection`/
 * `op_sys_dictionary` 两张表本身是通用字典功能表，用户仍会用它们管理
 * 自己的业务数据字典——字典管理功能对应的 `platform:dictionary:read`/
 * `platform:dictionary:write` 权限码（见 `roleMenuSeed`）不受此次清理
 * 影响，继续保留。
 *
 * 保留这个空数组条目（而非从 `SEED_DEFINITIONS` 里整条移除）：
 * `Seed_Runner.run()` 对空 `rows` 是安全的（`for...of` 空数组直接跳过，
 * 见 `seed-runner.service.ts`），且保留占位可以在未来需要内置字典集合时
 * 直接在这里补充，不需要重新接入 `SEED_DEFINITIONS` 数组。
 */
export const dictionaryCollectionSeed: SeedTableDefinition<DictionaryCollectionSeedRow> = {
    table: "op_sys_dictionary_collection",
    uniqueBy: ["name"],
    rows: [],
};

// ============================================================================
// op_sys_dictionary（现状 0 行 —— 演示数据治理清空，见下方说明）
// ============================================================================

export interface DictionarySeedRow {
    collection: string;
    key: string;
    value: Record<string, unknown>;
    remark?: string;
    sortOrder?: number;
}

/**
 * uniqueBy 用 `collection`+`key` 组合：op_sys_dictionary 的 `uk_collection_key_user`
 * 复合唯一索引里，本批种子数据均不携带 `user_id`（对应通用字典项，非 user_private
 * 类型），因此这里只需以 `collection`+`key` 判断唯一性即可等价覆盖 INSERT IGNORE 的语义。
 *
 * `rows` 现为空数组：原有的 `dynamic-content`（首页 Hero 标题/副标题文案，2 条）与
 * `site-features`（首页 Features 卡片文案，16 条）都是这两个字典集合名下的数据行，
 * 随 `dictionaryCollectionSeed` 一并清空（详见该常量头注释——这些是
 * optimus-next 官网自己的营销站内容，不是通用 CMS 的初始化数据）。`demo-activity-config`
 * 集合原本就没有预置数据行，不影响本次清空范围。
 */
export const dictionarySeed: SeedTableDefinition<DictionarySeedRow> = {
    table: "op_sys_dictionary",
    uniqueBy: ["collection", "key"],
    rows: [],
};

// ============================================================================
// SEED_DEFINITIONS：全部种子表定义的有序集合（Seed_Runner 消费方按此顺序写入）
// ============================================================================

// ============================================================================
// op_sys_service_registry（对应 db/service_ops_tables.sql 的 INSERT IGNORE 段，
// 9 行原始数据中的 7 行——partner-service/marketing-service 不搬，见下方说明）
// ============================================================================

/**
 * 服务目录种子——2026-09-20 补齐：`onboarding-seed-abstraction`（Requirement 1）
 * 当时把 `service_ops_tables.sql` 划为"不属于本 spec 改造范围的历史一次性迁移
 * 脚本"（design.md 有记录），但那份判断只覆盖了它的 `CREATE TABLE`/权限码
 * `INSERT` 两段——权限码那段确实已经在 `roleMenuSeed` 里了，`CREATE TABLE`
 * 那段本身也不需要迁移（TypeORM `synchronize` 在 sqlite 分支固定为 true，
 * 表结构由 entity 装饰器自动同步，不依赖这份 SQL 里的 DDL）。
 *
 * 但**服务目录本身的种子数据**被这份"不用管 SQL 文件"的判断误连带排除了，
 * 这张表在 TypeORM 种子体系里完全没有对应条目——全新 SQLite 环境走完安装向导
 * 后 `op_sys_service_registry` 是空的（`ServiceInstallReconcilerService` 自动
 * 登记的 2 条 `entry_type=none` 最小记录不算），动态菜单/embed 入口/Gateway
 * 跳转这些依赖服务目录数据的功能因此测不出真实效果。这是种子数据要做到
 * "不依赖 MySQL 就能闭环"这个目标下必须堵上的缺口，不是可以维持现状的选择。
 *
 * **只补 7 条，不是 SQL 版本的全部 9 条**：`service_ops_tables.sql` 里
 * `partner-service`/`marketing-service` 两行的完整信息（`embedUrl`/`permCode`/
 * `gatewayTargets` 等）故意不搬进来——`ServiceRegistryService.
 * ensureBuiltinSubappsRegistered()` 的设计本来就是只登记 key+baseUrl 最小锚点、
 * `entryType` 占位成 `"none"`，真正的完整信息交给 manifest 拉取协议动态补全
 * （`service-manifest.service.ts` 的拉取范围明确包含"从未拉取过"的 `none`
 * 服务，拉到后经 `REVIEW_FIELDS` 裁决升级 `entryType`）。种子数据如果预填这
 * 两行的完整值，会造成"种子写的值"和"manifest 真实拉取到的值"两个事实源
 * 打架——种子数据的 `uniqueBy: key` 幂等判断会让 `ensureBuiltinSubappsRegistered()`
 * 抢先插入的占位行挡住种子数据，即便种子数据真写了完整值也不会生效，这不是
 * bug，是"谁先谁说话"的幂等语义在正确工作，只是提醒不要在种子里给这两个 key
 * 填非占位值（填了也没用，且会误导读种子数据的人）。
 *
 * `permCodes`/`gatewayTargets`/`grants`/`apiPathPrefixes` 等字段直接用嵌套对象/
 * 数组表达（`SeedRunnerService.runTable()` 最终调用 `queryRunner.manager.insert()`，
 * TypeORM 按 entity 的 `simple-json` 列类型自动序列化，三引擎写法一致，不需要
 * 像 SQL 版本那样手写 `JSON_ARRAY()`/`JSON_OBJECT()` 函数）。
 */
export interface ServiceRegistrySeedRow {
    key: string;
    scope: string | null;
    name: string;
    baseUrl: string;
    healthPath: string | null;
    metricsPath: string | null;
    toolsPath: string | null;
    enabled: boolean;
    entryType: "none" | "embed" | "zone";
    embedUrl: string | null;
    menuTitle: string | null;
    menuIcon: string | null;
    permCode: string | null;
    permCodes: string[] | null;
    pathPrefix: string | null;
    gatewayTargets: Record<string, { serviceKey: string; basePath?: string }> | null;
    trustLevel: "first-party" | "second-party" | "third-party";
    grants: string[] | null;
    sortOrder: number;
}

/** 对应 service_ops_tables.sql 的 `@first_party_grants`，与 service-trust.constants.ts 的 GRANT_CODES 一致 */
const FIRST_PARTY_GRANTS = [
    "user-profile:read-basic",
    "user-profile:read-full",
    "points:grant",
    "oss:upload",
    "shortlink:create",
    "cache:read",
    "cache:write",
    "order:create",
];

export const serviceRegistrySeed: SeedTableDefinition<ServiceRegistrySeedRow> = {
    table: "op_sys_service_registry",
    uniqueBy: ["key"],
    rows: [
        {
            key: "optimus-api",
            scope: null,
            name: "平台服务(optimus-api)",
            baseUrl: "http://localhost:8084/api",
            healthPath: "/health",
            metricsPath: "/metrics-lite",
            toolsPath: "/system/agent/tools",
            enabled: true,
            entryType: "none",
            embedUrl: null,
            menuTitle: null,
            menuIcon: null,
            permCode: null,
            permCodes: null,
            pathPrefix: null,
            gatewayTargets: null,
            trustLevel: "first-party",
            grants: FIRST_PARTY_GRANTS,
            sortOrder: 0,
        },
        // partner-service/marketing-service/order-service 三个都不在这里：
        // 它们的完整信息（scope/gatewayTargets/entryType/menuTitle/menuIcon/
        // permCode 等）由 `builtin-subapps.config.ts` 声明，经
        // `ServiceRegistryService.ensureBuiltinSubappsRegistered()`
        // 在应用启动时写入，加上 manifest 拉取协议做后续确认。
        //
        // 2026-09-21 之前这里曾单独给 order-service 补过一条种子行（值与
        // `builtin-subapps.config.ts` 完全相同），当时的理由是"作为 manifest
        // 拉取成功前的静态兜底值"——但这个理由本身是错的：
        // `ensureBuiltinSubappsRegistered()` 在 `onApplicationBootstrap()`
        // 阶段运行，早于任何 HTTP 请求（包括 `/api/setup/initialize`
        // 本身），种子数据的写入时机在此之后，`uniqueBy:["key"]` 幂等判断会
        // 让 bootstrap 占位的行永远抢先、种子这条永远被跳过——它从写下的
        // 那一刻起就是死数据，不会有任何环境真正读到它的值，反而会让人误以为
        // "种子数据"是这条记录的事实源。已删除，统一交给
        // `builtin-subapps.config.ts` 一处声明（详见 TASKS.md 2026-09-21
        // 记录）。
        //
        // 其余 6 个内置服务（optimus-api/agent-service/optimus-ui/optimus-next
        // 是纯后端能力或纯静态前端，demo-activity/zone-activity 是纯静态
        // embed）没有 manifest 自声明能力，不接入 manifest 拉取协议，继续
        // 走这里的种子数据。
        {
            key: "agent-service",
            scope: null,
            name: "智能体服务(agent-service)",
            baseUrl: "http://localhost:8088",
            healthPath: "/health",
            metricsPath: "/metrics-lite",
            toolsPath: null,
            enabled: true,
            entryType: "none",
            embedUrl: null,
            menuTitle: null,
            menuIcon: null,
            permCode: null,
            permCodes: null,
            pathPrefix: null,
            gatewayTargets: null,
            trustLevel: "first-party",
            grants: FIRST_PARTY_GRANTS,
            sortOrder: 10,
        },
        {
            key: "optimus-ui",
            scope: null,
            name: "管理基座(optimus-ui)",
            baseUrl: "http://localhost:8082",
            healthPath: "/",
            metricsPath: null,
            toolsPath: null,
            enabled: true,
            entryType: "none",
            embedUrl: null,
            menuTitle: null,
            menuIcon: null,
            permCode: null,
            permCodes: null,
            pathPrefix: null,
            gatewayTargets: null,
            trustLevel: "first-party",
            grants: FIRST_PARTY_GRANTS,
            sortOrder: 20,
        },
        {
            key: "optimus-next",
            scope: null,
            name: "C端官网(optimus-next)",
            baseUrl: "http://localhost:8086",
            healthPath: "/",
            metricsPath: null,
            toolsPath: null,
            enabled: true,
            entryType: "none",
            embedUrl: null,
            menuTitle: null,
            menuIcon: null,
            permCode: null,
            permCodes: null,
            pathPrefix: null,
            gatewayTargets: null,
            trustLevel: "first-party",
            grants: FIRST_PARTY_GRANTS,
            sortOrder: 30,
        },
        {
            key: "demo-activity",
            scope: "demo-activity",
            name: "演示活动(外部团队)",
            baseUrl: "http://localhost:8182",
            healthPath: "/",
            metricsPath: null,
            toolsPath: null,
            enabled: true,
            entryType: "embed",
            embedUrl: "http://localhost:8182",
            menuTitle: "演示活动",
            menuIcon: "AppstoreAddOutlined",
            permCode: "demo-activity:app:read",
            permCodes: ["demo-activity:app:read"],
            pathPrefix: null,
            gatewayTargets: {
                admin: { serviceKey: "demo-activity", basePath: "" },
            },
            trustLevel: "first-party",
            grants: FIRST_PARTY_GRANTS,
            sortOrder: 40,
        },
        {
            key: "zone-activity",
            scope: "activity",
            name: "活动中心(zone)",
            baseUrl: "http://localhost:8180",
            healthPath: "/activity",
            metricsPath: null,
            toolsPath: null,
            enabled: true,
            entryType: "zone",
            embedUrl: null,
            menuTitle: null,
            menuIcon: null,
            permCode: null,
            permCodes: null,
            pathPrefix: null,
            gatewayTargets: {
                page: { serviceKey: "zone-activity", basePath: "/activity" },
            },
            trustLevel: "first-party",
            grants: FIRST_PARTY_GRANTS,
            sortOrder: 50,
        },
    ],
};

/**
 * 全部 10 张通用系统种子表的定义，按依赖顺序排列：
 * - `documentSeed` 先于 `documentPermSeed`（后者的 `documentId` 外键引用前者）
 * - `articleSeed` 先于 `articleVersionSeed`（后者的 `articleId` 外键引用前者）
 * - `dictionaryCollectionSeed` 先于 `dictionarySeed`（后者的 `collection` 引用前者的 `name`）
 * - `serviceRegistrySeed` 无跨表依赖，放在最后
 *
 * 当前共 128 条记录。需要运行时解析外键的 Auth baseline 另由
 * `auth-bootstrap-seed.ts` 定义并在同一个 SeedRunner 事务内执行，不能靠硬编码
 * 自增 ID 塞进本数组。
 *
 * 数组元素类型宽化为 `SeedTableDefinition`（默认 `T = Record<string, unknown>`），
 * 因为各常量的具体 `T` 类型不同，无法用单一具体类型参数统一表达。
 */
export const SEED_DEFINITIONS: SeedTableDefinition[] = [
    roleSeed,
    documentSeed,
    documentPermSeed,
    roleMenuSeed,
    categorySeed,
    articleSeed,
    articleVersionSeed,
    dictionaryCollectionSeed,
    dictionarySeed,
    serviceRegistrySeed,
] as unknown as SeedTableDefinition[];
