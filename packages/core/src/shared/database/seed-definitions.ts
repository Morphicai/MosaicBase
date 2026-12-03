import { BRAND_NAME } from "@mosaic-base/brand";
import { PUBLIC_SITE_NAMESPACE, publicSiteCopy, type CategoryTranslations } from "@mosaic-base/site-contract";
/**
 * Seed_Definition：种子数据的引擎无关描述（onboarding-seed-abstraction spec，Requirement 1.1/1.2）。
 *
 * 本文件是纯数据模块，**不 import 任何 `@nestjs/*`/`typeorm` 符号**（Architecture 决策 1）。
 * 其他包和测试可以复用这些定义，不必引入 `mosaic-core` 的 NestJS/TypeORM 运行时依赖。
 *
 * 历史基础数据最初逐行迁移自 `packages/core/db/mosaic-minimal.sql`；此后新增的
 * 权限与服务目录记录也在这里维护。这里是**当前干净安装模板**的唯一事实源，而不是
 * 历史 SQL 的逐字镜像。消费方（`SeedRunnerService`）负责把这些常量写入对应的数据库表。
 */

/**
 * 当前干净安装模板的修订号。它随 Seed Definition 或关系型 Auth baseline 改变而递增，
 * 记录"这个环境最初使用了哪个模板"，不是已有环境的自动升级开关；已有数据的修复
 * 或迁移仍必须使用 TypeORM migration。
 */
export const BOOTSTRAP_DATA_REVISION = "2026-11-30.1";

/**
 * 单张表的种子数据描述。
 */
export interface SeedTableDefinition<T = Record<string, unknown>> {
    /** 目标表名，用于 Seed_Runner 反查对应 entity/唯一键，也用于错误消息定位 */
    table: string;
    /** 判断"记录已存在"的唯一键字段名（camelCase），对应现状 INSERT IGNORE 依赖的唯一索引 */
    uniqueBy: (keyof T)[];
    /** 现状 mosaic-minimal.sql 中对应表的全部数据行 */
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
     * DDL（`db/mosaic-minimal.sql`）从未声明这两处外键约束，只是普通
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
// Editable role templates for a new workspace. The first account's super-admin
// status is independent of the Administrator role's grants.
// ============================================================================

export interface RoleSeedRow {
    id: number;
    name: string;
    remark: string;
    icon: string;
}

const readWrite = (...resources: string[]) =>
    resources.flatMap(resource => [`platform:${resource}:read`, `platform:${resource}:write`]);

const editorialPermissions = readWrite("content", "file");
const reviewerPermissions = ["platform:content:read", "platform:file:read", "platform:document:read"];
const operationsVisibility = ["platform:service:read", "platform:deploy:read", "platform:mf:read"];
export const BOOTSTRAP_ADMIN_ROLE_ID = 1;

const roleTemplates: Array<RoleSeedRow & { permissions: string[] }> = [
    {
        id: BOOTSTRAP_ADMIN_ROLE_ID,
        name: "Administrator",
        icon: "shield-check",
        remark: "Manage the workspace, its access, services and rollout approvals.",
        permissions: [
            ...readWrite("user", "role", "client-user", "content", "file", "document", "i18n",
                "dictionary", "contact", "form", "short-link", "service", "storage", "deploy"),
            "platform:permission:write", "platform:deploy:approve", "platform:operation-log:read",
            "platform:mf:read", "platform:mf:grant", "platform:mf:activate",
            "platform:messaging:read", "platform:messaging:connection", "platform:messaging:credential",
            "platform:messaging:scene", "platform:messaging:template", "platform:messaging:publish",
            "platform:messaging:test", "platform:messaging:grant", "platform:messaging:records", "platform:messaging:hook",
        ],
    },
    { id: 2, name: "Content editor", icon: "file-pen-line", remark: "Create and publish articles, organize categories and manage media.", permissions: [...editorialPermissions, "platform:messaging:read", "platform:messaging:template"] },
    { id: 3, name: "Read-only reviewer", icon: "eye", remark: "Review articles, site copy and media without making changes.", permissions: reviewerPermissions },
    {
        id: 4,
        name: "Operations",
        icon: "server-cog",
        remark: "Maintain deployment configuration and inspect service, storage and operation status.",
        permissions: [...operationsVisibility, "platform:deploy:write", "platform:storage:read", "platform:operation-log:read",
            "platform:messaging:read", "platform:messaging:connection", "platform:messaging:credential",
            "platform:messaging:scene", "platform:messaging:test", "platform:messaging:records", "platform:messaging:hook"],
    },
    {
        id: 5,
        name: "Developer",
        icon: "code-xml",
        remark: "Inspect services and deployments. Deploy access is assigned per app and environment.",
        permissions: operationsVisibility,
    },
    {
        id: 6,
        name: "Product manager",
        icon: "compass",
        remark: "Review content, translations and releases.",
        permissions: [...reviewerPermissions, "platform:i18n:read", "platform:deploy:read"],
    },
    {
        id: 7,
        name: "Growth marketer",
        icon: "megaphone",
        remark: "Publish campaign content, manage media and create campaign links.",
        permissions: [...editorialPermissions, ...readWrite("short-link")],
    },
];

export const roleSeed: SeedTableDefinition<RoleSeedRow> = {
    table: "op_sys_role",
    uniqueBy: ["id"],
    rows: roleTemplates.map(({ id, name, remark, icon }) => ({ id, name, remark, icon })),
};

// ============================================================================
// op_sys_document（对应 mosaic-minimal.sql 第 106-141 行，15 行）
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
// op_sys_document_perm（对应 mosaic-minimal.sql 第 156-179 行，27 行：管理员 15 条 + 运营 12 条）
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
// Role permissions are persisted as concrete codes and edited like any role.
// ============================================================================

export interface RoleMenuSeedRow {
    id: number;
    roleId: number;
    permissionCode: string;
}

const roleMenuRows = roleTemplates.flatMap(role =>
    role.permissions.map(permissionCode => ({ roleId: role.id, permissionCode })),
);
export const roleMenuSeed: SeedTableDefinition<RoleMenuSeedRow> = {
    table: "op_sys_role_menu",
    uniqueBy: ["id"],
    rows: roleMenuRows.map((row, index) => ({ id: index + 1, ...row })),
};

// ============================================================================
// Suggested editorial categories. Each has the same controls as a user-created category.
// ============================================================================

export interface CategorySeedRow {
    id: number;
    name: string;
    code: string;
    description: string;
    translations: CategoryTranslations;
    icon: string;
    isBuiltIn: boolean;
    config: Record<string, unknown>;
    sortWeight: number;
}

const starterCategories = [
    ["blog", "book-open", "Blog", "Editorial posts, explainers and practical guides.", "博客", "文章、观点与实用指南。"],
    ["announcements", "megaphone", "Announcements", "Company news, important notices and events.", "公告", "公司新闻、重要通知和活动。"],
    ["product", "rocket", "Product updates", "New features, launches and release notes.", "产品动态", "新功能、产品发布和版本说明。"],
    ["research", "flask-conical", "Research", "Research findings, evaluations and technical reports.", "研究", "研究成果、评估和技术报告。"],
    ["safety", "shield-check", "Safety & trust", "Safety, privacy and responsible use updates.", "安全与信任", "安全、隐私与负责任使用方面的更新。"],
    ["case-studies", "briefcase-business", "Customer stories", "Real-world applications and customer case studies.", "客户案例", "实际应用和客户案例。"],
] as const;

export const categorySeed: SeedTableDefinition<CategorySeedRow> = {
    table: "op_sys_category",
    uniqueBy: ["code"],
    rows: starterCategories.map(([code, icon, name, description, chineseName, chineseDescription], index) => ({
        code, icon, name, description,
        translations: { "en-US": { name, description }, "zh-CN": { name: chineseName, description: chineseDescription } },
        id: index + 1,
        isBuiltIn: false,
        config: { maxCoverImages: 3, maxVersions: 10 },
        sortWeight: 100 - index * 10,
    })),
};

export const publicSiteMessageSeed = {
    table: "op_sys_i18n_entry",
    uniqueBy: ["namespace", "key"],
    rows: Object.entries(publicSiteCopy).map(([key, [english, chinese]]) => ({
        namespace: PUBLIC_SITE_NAMESPACE, key, translations: { "en-US": english, "zh-CN": chinese },
    })),
} satisfies SeedTableDefinition<{ namespace: string; key: string; translations: Record<string, string> }>;

// ============================================================================
// op_sys_article（对应 mosaic-minimal.sql 第 251-256 行，1 行）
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
// op_sys_article_version（对应 mosaic-minimal.sql 第 279-282 行，1 行）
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
 * `rows` 现为空数组：`dynamic-content`（mosaic-portal 官网首页 Hero 文案）、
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
 * mosaic-portal 官网自己的营销站内容，不是通用 CMS 的初始化数据）。`demo-activity-config`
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
// 5 行默认数据；延期业务不随默认安装登记）
// ============================================================================

/**
 * Setup 仍写入两条旧核心服务登记；服务目录合并时，部署声明覆盖同 key 的数据库行。
 * 合伙人、营销和订单服务不在登记种子或自动接入清单中；角色种子仍保留它们的授权。
 * JSON 字段由 SeedRunner 通过 Entity 元数据序列化，SQLite/MySQL/PostgreSQL 共用定义。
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
    pathPattern: string | null;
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
            key: "mosaic-core",
            scope: null,
            name: "Platform API (mosaic-core)",
            baseUrl: "http://localhost:8084/api",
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
            pathPattern: null,
            gatewayTargets: null,
            trustLevel: "first-party",
            grants: FIRST_PARTY_GRANTS,
            sortOrder: 0,
        },
        {
            key: "mosaic-portal",
            scope: null,
            name: "Portal (mosaic-portal)",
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
            pathPattern: null,
            gatewayTargets: null,
            trustLevel: "first-party",
            grants: FIRST_PARTY_GRANTS,
            sortOrder: 30,
        },
    ],
};

/**
 * 通用系统种子表的定义，按依赖顺序排列：
 * - `documentSeed` 先于 `documentPermSeed`（后者的 `documentId` 外键引用前者）
 * - `articleSeed` 先于 `articleVersionSeed`（后者的 `articleId` 外键引用前者）
 * - `dictionaryCollectionSeed` 先于 `dictionarySeed`（后者的 `collection` 引用前者的 `name`）
 * - `serviceRegistrySeed` 无跨表依赖，放在最后
 *
 * 需要运行时解析外键的 Auth baseline 另由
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
    publicSiteMessageSeed,
    articleSeed,
    articleVersionSeed,
    dictionaryCollectionSeed,
    dictionarySeed,
    serviceRegistrySeed,
] as unknown as SeedTableDefinition[];
