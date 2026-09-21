/**
 * Seed_Definition：种子数据的引擎无关描述（onboarding-seed-abstraction spec，Requirement 1.1/1.2）。
 *
 * 本文件是纯数据模块，**不 import 任何 `@nestjs/*`/`typeorm` 符号**（Architecture 决策 1）。
 * 这是为了让 `optimus-ui` 能够直接消费这份数据（见 design.md "跨包消费方案"一节），
 * 不需要引入 `optimus-api` 的 NestJS/TypeORM 运行时依赖。
 *
 * 字段值逐行迁移自 `packages/optimus-api/db/optimus-minimal.sql` 第 102-939 行现状数据
 * （角色名称、权限码字符串、内置分类的 `code`/`name` 等业务含义与现状完全一致，不做改写）。
 * 消费方（`SeedRunnerService`，任务 2）负责把这些常量写入对应的数据库表。
 */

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
    rows: [
        {
            id: 1,
            docKey: "copyright",
            source: "home",
            type: "html",
            content: "<p>© 2024 Optimus CMS. Built with modern technologies for powerful content management.</p>",
            userId: "1",
            description: "Copyright",
            isPublic: true,
            showOnMenu: true,
            isBuiltIn: true,
        },
        {
            id: 2,
            docKey: "site_title",
            source: "seo",
            type: "text",
            content: "Optimus CMS - Modern Content Management System",
            userId: "1",
            description: "Site Title",
            isPublic: true,
            showOnMenu: false,
            isBuiltIn: true,
        },
        {
            id: 3,
            docKey: "site_description",
            source: "seo",
            type: "text",
            content:
                "Optimus CMS is a powerful, full-stack content management system built with NestJS, React, and Next.js. Manage your content, users, and permissions with ease.",
            userId: "1",
            description: "Site Description",
            isPublic: true,
            showOnMenu: false,
            isBuiltIn: true,
        },
        {
            id: 4,
            docKey: "site_keywords",
            source: "seo",
            type: "text",
            content:
                "Optimus CMS, Content Management System, CMS, NestJS, React, Next.js, TypeScript, Web Development",
            userId: "1",
            description: "Site Keywords",
            isPublic: true,
            showOnMenu: false,
            isBuiltIn: true,
        },
        {
            id: 5,
            docKey: "og_image",
            source: "seo",
            type: "url",
            content: "https://example.com/images/optimus-cms-og-image.jpg",
            userId: "1",
            description: "OG Image",
            isPublic: true,
            showOnMenu: false,
            isBuiltIn: true,
        },
        {
            id: 6,
            docKey: "favicon_url",
            source: "seo",
            type: "url",
            content: "https://example.com/favicon.ico",
            userId: "1",
            description: "Favicon",
            isPublic: true,
            showOnMenu: false,
            isBuiltIn: true,
        },
        {
            id: 7,
            docKey: "site_name",
            source: "config",
            type: "text",
            content: "Optimus CMS",
            userId: "1",
            description: "Site Name",
            isPublic: true,
            showOnMenu: false,
            isBuiltIn: true,
        },
        {
            id: 8,
            docKey: "site_logo",
            source: "config",
            type: "url",
            content: "https://example.com/images/optimus-cms-logo.png",
            userId: "1",
            description: "Site Logo",
            isPublic: true,
            showOnMenu: false,
            isBuiltIn: true,
        },
        {
            id: 9,
            docKey: "contact_email",
            source: "config",
            type: "text",
            content: "contact@optimus-cms.com",
            userId: "1",
            description: "Contact Email",
            isPublic: true,
            showOnMenu: false,
            isBuiltIn: true,
        },
        {
            id: 10,
            docKey: "contact_phone",
            source: "config",
            type: "text",
            content: "+1 (555) 123-4567",
            userId: "1",
            description: "Contact Phone",
            isPublic: true,
            showOnMenu: false,
            isBuiltIn: true,
        },
        {
            id: 11,
            docKey: "terms_of_service",
            source: "legal",
            type: "html",
            content:
                "<h1>Terms of Service</h1><p>Welcome to Optimus CMS. By accessing and using this platform, you agree to comply with and be bound by the following terms and conditions.</p><h2>1. Acceptance of Terms</h2><p>By using Optimus CMS, you acknowledge that you have read, understood, and agree to be bound by these Terms of Service.</p><h2>2. Use License</h2><p>Permission is granted to temporarily use Optimus CMS for personal or commercial purposes. This is the grant of a license, not a transfer of title.</p><h2>3. User Responsibilities</h2><p>Users are responsible for maintaining the confidentiality of their account credentials and for all activities that occur under their account.</p><h2>4. Limitation of Liability</h2><p>Optimus CMS shall not be liable for any indirect, incidental, special, consequential, or punitive damages resulting from your use of the platform.</p><p>Last updated: January 2024</p>",
            userId: "1",
            description: "Terms of Service",
            isPublic: true,
            showOnMenu: true,
            isBuiltIn: true,
        },
        {
            id: 12,
            docKey: "privacy_policy",
            source: "legal",
            type: "html",
            content:
                "<h1>Privacy Policy</h1><p>Optimus CMS is committed to protecting your privacy. This Privacy Policy explains how we collect, use, and safeguard your information when you use our platform.</p><h2>1. Information We Collect</h2><p>We collect information that you provide directly to us, including account information, content you create, and usage data.</p><h2>2. How We Use Your Information</h2><p>We use the information we collect to provide, maintain, and improve Optimus CMS services, process transactions, and communicate with you.</p><h2>3. Data Security</h2><p>We implement appropriate technical and organizational measures to protect your personal information against unauthorized access, alteration, disclosure, or destruction.</p><h2>4. Your Rights</h2><p>You have the right to access, update, or delete your personal information at any time through your account settings.</p><h2>5. Cookies and Tracking</h2><p>Optimus CMS uses cookies and similar tracking technologies to enhance your experience and analyze usage patterns.</p><p>Last updated: January 2024</p>",
            userId: "1",
            description: "Privacy Policy",
            isPublic: true,
            showOnMenu: true,
            isBuiltIn: true,
        },
        {
            id: 13,
            docKey: "footer_links",
            source: "config",
            type: "json",
            content:
                '{"links": [{"title": "Home", "url": "/"}, {"title": "About", "url": "/about"}, {"title": "Terms of Service", "url": "/terms"}, {"title": "Privacy Policy", "url": "/privacy"}, {"title": "Contact", "url": "/contact"}]}',
            userId: "1",
            description: "Footer Links",
            isPublic: true,
            showOnMenu: false,
            isBuiltIn: true,
        },
        {
            id: 14,
            docKey: "social_media",
            source: "config",
            type: "json",
            content:
                '{"platforms": [{"name": "Twitter", "url": "https://twitter.com/optimuscms", "icon": "twitter"}, {"name": "GitHub", "url": "https://github.com/optimus-cms", "icon": "github"}, {"name": "LinkedIn", "url": "https://linkedin.com/company/optimus-cms", "icon": "linkedin"}]}',
            userId: "1",
            description: "Social Media",
            isPublic: true,
            showOnMenu: false,
            isBuiltIn: true,
        },
        {
            id: 15,
            docKey: "site_settings",
            source: "config",
            type: "json",
            content:
                '{"theme": {"primaryColor": "#1890ff", "secondaryColor": "#52c41a"}, "features": {"enableComments": true, "enableNotifications": true, "enableAnalytics": true}, "localization": {"defaultLanguage": "en", "supportedLanguages": ["en", "zh-CN"]}}',
            userId: "1",
            description: "Site Settings",
            isPublic: false,
            showOnMenu: false,
            isBuiltIn: true,
        },
    ],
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
    rows: [
        // 管理员角色（role_id=1）拥有全部文档的访问权限
        { id: 1, userId: 0, roleId: 1, documentId: 1 },
        { id: 2, userId: 0, roleId: 1, documentId: 2 },
        { id: 3, userId: 0, roleId: 1, documentId: 3 },
        { id: 4, userId: 0, roleId: 1, documentId: 4 },
        { id: 5, userId: 0, roleId: 1, documentId: 5 },
        { id: 6, userId: 0, roleId: 1, documentId: 6 },
        { id: 7, userId: 0, roleId: 1, documentId: 7 },
        { id: 8, userId: 0, roleId: 1, documentId: 8 },
        { id: 9, userId: 0, roleId: 1, documentId: 9 },
        { id: 10, userId: 0, roleId: 1, documentId: 10 },
        { id: 11, userId: 0, roleId: 1, documentId: 11 },
        { id: 12, userId: 0, roleId: 1, documentId: 12 },
        { id: 13, userId: 0, roleId: 1, documentId: 13 },
        { id: 14, userId: 0, roleId: 1, documentId: 14 },
        { id: 15, userId: 0, roleId: 1, documentId: 15 },
        // 运营角色（role_id=2）拥有公开文档与配置文档的访问权限
        { id: 16, userId: 0, roleId: 2, documentId: 1 },
        { id: 17, userId: 0, roleId: 2, documentId: 2 },
        { id: 18, userId: 0, roleId: 2, documentId: 3 },
        { id: 19, userId: 0, roleId: 2, documentId: 4 },
        { id: 20, userId: 0, roleId: 2, documentId: 7 },
        { id: 21, userId: 0, roleId: 2, documentId: 8 },
        { id: 22, userId: 0, roleId: 2, documentId: 9 },
        { id: 23, userId: 0, roleId: 2, documentId: 10 },
        { id: 24, userId: 0, roleId: 2, documentId: 11 },
        { id: 25, userId: 0, roleId: 2, documentId: 12 },
        { id: 26, userId: 0, roleId: 2, documentId: 13 },
        { id: 27, userId: 0, roleId: 2, documentId: 14 },
    ],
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
    status: string;
    publishedAt: string;
    currentVersionId: number;
    publishedVersionId: number;
    categoryId: number;
    userId: string;
    isDeleted: boolean;
}

/**
 * uniqueBy 用 `slug`：op_sys_article 的 `idx_slug`（`UNIQUE`）
 * 是现状 INSERT IGNORE 真正依赖的唯一约束（不是主键 id）。
 */
export const articleSeed: SeedTableDefinition<ArticleSeedRow> = {
    table: "op_sys_article",
    uniqueBy: ["slug"],
    // 见 SeedTableDefinition.deferredFields 头注释：与 op_sys_article_version
    // 互相引用，先插入 null，article_version 写入后由 Seed_Runner 统一补写。
    deferredFields: ["currentVersionId", "publishedVersionId"],
    rows: [
        {
            id: 1,
            slug: "welcome-to-optimus-cms",
            status: "published",
            publishedAt: "2024-01-01 10:00:00",
            currentVersionId: 1,
            publishedVersionId: 1,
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
            title: "Welcome to Optimus CMS",
            summary:
                "Optimus CMS is a powerful, modern content management system built with NestJS, React, and Next.js",
            content: `Welcome to Optimus CMS

Optimus CMS is a full-stack content management system designed for modern web applications. Built with cutting-edge technologies including NestJS for the backend, React for the admin interface, and Next.js for the client-facing frontend, Optimus CMS provides a robust foundation for managing content, users, permissions, and more.

Key Features:
- Flexible content management with article versioning
- Role-based access control and permissions
- File upload and storage management
- Modern admin dashboard
- RESTful API architecture
- TypeScript throughout for type safety

Optimus CMS empowers developers and content creators to build and manage sophisticated web applications with ease.`,
            coverImages: null,
            sortWeight: 100,
            seoTitle: "Welcome to Optimus CMS",
            seoDescription: "Optimus CMS - A modern content management system built with NestJS, React, and Next.js",
            seoKeywords: "Optimus,CMS,Content Management System,NestJS,React,Next.js",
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
        // partner-service/marketing-service 不在这里：见上方头注释，它们的完整
        // 信息交给 ServiceRegistryService.ensureBuiltinSubappsRegistered() +
        // manifest 拉取协议动态补全。
        // order-service 同样已接入 builtin-subapps 注册 + manifest 拉取协议
        // （见 builtin-subapps.config.ts 与其自身 optimus-manifest.json 的
        // entryType:"embed"），下面这条种子只是首次启动前的静态兜底值——
        // manifest 拉取成功后会被覆盖，保留在此是为了在 manifest 尚未拉取到时
        // 菜单/权限仍有可用的初始值，行为对齐 SQL 版本原样保留。
        // 其余 6 个内置服务（optimus-api/agent-service/optimus-ui/optimus-next
        // 是纯后端能力或纯静态前端，demo-activity/zone-activity 是纯静态
        // embed）没有 manifest 自声明能力，不接入 manifest 拉取协议。
        {
            key: "order-service",
            scope: "order",
            name: "订单服务(order-service)",
            baseUrl: "http://localhost:8091",
            healthPath: "/health",
            metricsPath: "/metrics-lite",
            toolsPath: null,
            enabled: true,
            entryType: "embed",
            embedUrl: "http://localhost:8084/admin/order/",
            menuTitle: "订单管理",
            menuIcon: "ShoppingCartOutlined",
            permCode: "order-service:order:read",
            permCodes: ["order-service:order:read", "order-service:product:read"],
            pathPrefix: null,
            gatewayTargets: {
                publicApi: { serviceKey: "order-service", basePath: "" },
                admin: { serviceKey: "order-service", basePath: "/admin" },
                internal: { serviceKey: "order-service", basePath: "" },
                page: { serviceKey: "order-service", basePath: "/admin" },
            },
            trustLevel: "first-party",
            grants: FIRST_PARTY_GRANTS,
            sortOrder: 70,
        },
        {
            key: "agent-service",
            scope: null,
            name: "智能体服务(agent-service)",
            baseUrl: "http://localhost:8087",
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
            baseUrl: "http://localhost:5190",
            healthPath: "/",
            metricsPath: null,
            toolsPath: null,
            enabled: true,
            entryType: "embed",
            embedUrl: "http://localhost:5190",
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
            baseUrl: "http://localhost:8088",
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
 * 全部 10 张种子表的定义，按依赖顺序排列：
 * - `documentSeed` 先于 `documentPermSeed`（后者的 `documentId` 外键引用前者）
 * - `articleSeed` 先于 `articleVersionSeed`（后者的 `articleId` 外键引用前者）
 * - `dictionaryCollectionSeed` 先于 `dictionarySeed`（后者的 `collection` 引用前者的 `name`）
 * - `serviceRegistrySeed` 无跨表依赖，放在最后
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
