/**
 * 体验版 mock 数据（PRP-01.1）。只服务界面评审，不与 Core 通信。
 * 结构化数据的设计尽量贴近 site-contract 与 article 实体，方便直功能实施时替换。
 */
export type DemoArticle = {
  id: string; group: string; language: "zh-CN" | "en-US";
  title: string; slug: string; status: "draft" | "published" | "archived";
  translation: "both" | "missing-en" | "missing-zh";
  category: string; updated: string; cover: string;
};

export const demoArticles: DemoArticle[] = [
  { id: "2101", group: "g-intro", language: "zh-CN", title: "Mosaic Base 自部署指南", slug: "self-hosting-guide", status: "published", translation: "both", category: "产品更新", updated: "2026-10-05 14:32", cover: "sand" },
  { id: "2102", group: "g-intro", language: "en-US", title: "Self-hosting Mosaic Base", slug: "self-hosting-guide", status: "published", translation: "both", category: "产品更新", updated: "2026-10-05 14:32", cover: "sand" },
  { id: "2110", group: "g-auth", language: "zh-CN", title: "认证接入：四种来源的取舍", slug: "auth-sources-tradeoff", status: "draft", translation: "missing-en", category: "技术笔记", updated: "2026-10-06 09:11", cover: "violet" },
  { id: "2103", group: "g-release", language: "zh-CN", title: "v0.1.0-alpha 发布说明", slug: "v0-1-alpha", status: "published", translation: "both", category: "产品更新", updated: "2026-10-04 18:02", cover: "mint" },
  { id: "2104", group: "g-release", language: "en-US", title: "v0.1.0-alpha Release Notes", slug: "v0-1-alpha", status: "published", translation: "both", category: "产品更新", updated: "2026-10-04 18:02", cover: "mint" },
  { id: "2115", group: "g-editor", language: "zh-CN", title: "编辑器为什么换 Tiptap", slug: "why-tiptap", status: "draft", translation: "missing-en", category: "技术笔记", updated: "2026-10-07 08:41", cover: "slate" },
  { id: "2120", group: "g-docker", language: "zh-CN", title: "Docker 全新安装演练记录", slug: "docker-clean-install", status: "archived", translation: "both", category: "部署", updated: "2026-09-28 16:20", cover: "sand" },
  { id: "2121", group: "g-docker", language: "en-US", title: "Clean Docker install rehearsal", slug: "docker-clean-install", status: "archived", translation: "both", category: "部署", updated: "2026-09-28 16:20", cover: "sand" },
  { id: "2130", group: "g-i18n", language: "en-US", title: "Translation groups in practice", slug: "translation-groups", status: "published", translation: "missing-zh", category: "技术笔记", updated: "2026-10-02 11:05", cover: "violet" },
  { id: "2133", group: "g-media", language: "zh-CN", title: "媒体库引用检查规则", slug: "media-reference-rules", status: "published", translation: "both", category: "产品更新", updated: "2026-10-01 15:47", cover: "mint" },
  { id: "2131", group: "g-media", language: "en-US", title: "Media reference checks", slug: "media-reference-rules", status: "published", translation: "both", category: "产品更新", updated: "2026-10-01 15:47", cover: "mint" },
];

export const demoCategories = [
  { id: 1, name: "技术笔记", code: "tech-notes", articles: 6, maxCover: 3, maxVersions: 10, parent: null as string | null },
  { id: 2, name: "产品更新", code: "product-updates", articles: 5, maxCover: 1, maxVersions: 10, parent: null },
  { id: 3, name: "部署", code: "deployment", articles: 2, maxCover: 1, maxVersions: 5, parent: null },
  { id: 4, name: "Docker", code: "deployment-docker", articles: 1, maxCover: 1, maxVersions: 5, parent: "部署" },
  { id: 5, name: "公告", code: "announcements", articles: 3, maxCover: 1, maxVersions: 3, parent: null },
];

export type DemoMedia = { id: string; name: string; kind: "image"; access: "public" | "private"; refs: { article: string; where: string }[]; sizeKB: number; color: "sand" | "violet" | "mint" | "slate" };
export const demoMedia: DemoMedia[] = [
  { id: "m-01", name: "hero-home-light.png", kind: "image", access: "public", refs: [{ article: "自部署指南", where: "封面" }], sizeKB: 312, color: "sand" },
  { id: "m-02", name: "architecture-layers.svg", kind: "image", access: "public", refs: [{ article: "自部署指南", where: "正文插图" }, { article: "编辑器为什么换 Tiptap", where: "正文插图" }], sizeKB: 48, color: "violet" },
  { id: "m-03", name: "brand-mark-b2.png", kind: "image", access: "public", refs: [], sizeKB: 96, color: "violet" },
  { id: "m-04", name: "draft-screenshot-editor.png", kind: "image", access: "private", refs: [{ article: "编辑器为什么换 Tiptap", where: "草稿正文" }], sizeKB: 420, color: "slate" },
  { id: "m-05", name: "release-banner.png", kind: "image", access: "public", refs: [{ article: "v0.1.0-alpha 发布说明", where: "封面" }], sizeKB: 268, color: "mint" },
  { id: "m-06", name: "unused-placeholder.png", kind: "image", access: "public", refs: [], sizeKB: 154, color: "sand" },
];

export const demoResources = [
  { resource: "platform:content", purpose: "分类与文章的创建、发布与撤下", held: "full" as const, actions: ["read", "write"] },
  { resource: "platform:file", purpose: "媒体上传、删除与访问", held: "read" as const, actions: ["read", "write"] },
  { resource: "platform:site", purpose: "站点名称、导航、页脚、SEO 与语言", held: "partial" as const, actions: ["read", "write"] },
  { resource: "platform:form", purpose: "表单定义与填报数据", held: "none" as const, actions: ["read", "write"] },
  { resource: "platform:operation-log", purpose: "系统操作日志", held: "read" as const, actions: ["read"] },
  { resource: "platform:backup", purpose: "数据库备份任务", held: "none" as const, actions: ["read", "write"] },
];

export const demoAuthSources = [
  { kind: "supabase", name: "Supabase", state: "已发布", panel: "supabase-connect", fields: "Project URL → anon key → 回调白名单" },
  { kind: "better-auth", name: "Better Auth", state: "已发布", panel: "better-auth-connect", fields: "服务地址 → 回调域 → 供应商" },
  { kind: "auth0", name: "Auth0 / OIDC", state: "草稿", panel: "oidc-connect", fields: "域名 → Client ID/Secret → Audience" },
  { kind: "username-password", name: "用户名密码", state: "已发布", panel: "native-connect", fields: "标识允许项 → 密码长度与找回" },
];

export const demoForms = [
  { name: "活动报名", slug: "event-signup", responses: 128, state: "启用", lastAt: "今天 09:12" },
  { name: "合作申请", slug: "partner-apply", responses: 34, state: "启用", lastAt: "昨天 18:40" },
  { name: "内测反馈", slug: "beta-feedback", responses: 17, state: "关闭", lastAt: "2026-09-30" },
];

export const demoSiteCopy = {
  home: [
    { field: "品牌", zh: "站点名称：Mosaic Base 示例站", en: "Site name: Mosaic Base Demo" },
    { field: "主页标题", zh: "自部署应用平台", en: "Self-hosted application platform" },
    { field: "主页介绍", zh: "统一身份、权限与内容管理。", en: "Identity, permissions and content in one place." },
  ],
  navigation: [
    { label: "首页", href: "/" }, { label: "博客", href: "/blog" }, { label: "文档", href: "/docs" },
  ],
  seo: [
    { field: "默认描述", value: "Mosaic Base 是可自部署的应用平台，内置内容管理。" },
    { field: "索引", value: "允许收录 /blog 与启用语言的已发布文章" },
    { field: "生效", value: "内容更新后 60 秒内对前台生效" },
  ],
};

export const demoEmbedServices = [
  { key: "partner", name: "合伙人服务", type: "embed", health: "ok", note: "iframe 握手 · introspect" },
  { key: "marketing", name: "营销域", type: "embed", health: "ok", note: "iframe 握手 · introspect" },
  { key: "order", name: "订单域", type: "embed", health: "degraded", note: "manifest 拉取失败" },
];
