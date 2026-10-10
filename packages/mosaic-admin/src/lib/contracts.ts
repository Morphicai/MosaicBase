export type AdminSelf = {
  id: string; account: string; fullName: string; email: string; phoneNum: string;
  avatar: string; type: number; perms: string[];
};
export type SetupStatus = { isInitialized: boolean; databaseStatus: { connected: boolean } };
/** 同一译文组里某种语言的文章及其状态（后台列表用；包含自己）。 */
export type ArticleTranslation = { id: string; language: string; status: string };
export type ArticleRow = { id: string; title: string; slug: string; status: string; language: string; updateDate: string; translations: ArticleTranslation[] };
/** 站点的默认语言与启用语言。 */
export type SiteLanguages = { defaultLanguage: string; enabledLanguages: string[] };
export type ArticlePage = { items: ArticleRow[]; total: number; page: number; pageSize: number; totalPages: number };

/** 文章当前编辑版本（编辑态读取），对应后端 article.currentVersion。 */
export type ArticleDraft = {
  id: string;
  title: string;
  summary: string;
  content: string;
  coverImages: string[];
  slug: string;
  categoryId: number;
  language: string;
  translationGroup?: string;
  seoTitle?: string;
  seoDescription?: string;
  seoKeywords?: string;
  sortWeight: number;
  status: string;
  scheduledAt?: string | null;
  updateDate?: string;
};

/** 编辑/创建的提交体（不含 id，由路由提供）。 */
export type ArticleInput = {
  title: string;
  summary?: string;
  content: string;
  coverImages?: string[];
  slug?: string;
  categoryId: number;
  language: string;
  translationGroup?: string;
  seoTitle?: string;
  seoDescription?: string;
  seoKeywords?: string;
  sortWeight?: number;
  scheduledAt?: string | null;
};

export type CategoryRow = {
  id: number; name: string; code: string; description?: string;
  parentId?: number | null; isBuiltIn: boolean; sortWeight: number;
  config?: { maxCoverImages?: number; maxVersions?: number } | null;
  children?: CategoryRow[];
};
export type CategoryPage = { items: CategoryRow[]; total: number };

export type CategoryInput = {
  name: string;
  code: string;
  description?: string;
  parentId?: number | null;
  sortWeight?: number;
  config?: { maxCoverImages?: number; maxVersions?: number };
};

// ── 媒体（OSS / M3） ────────────────────────────────────────────────

export type MediaItem = {
  id: string;
  fileKey: string;      // Core 返回 ossKey
  fileName: string;     // 显示名：上传时的原始文件名；历史记录没有原名时回退到存储键名
  originalName?: string | null; // 原始文件名（UTF-8）；null 表示历史记录
  url: string;          // Core 返回 url（memory:// 或 provider 实际 URL）
  thumbnailUrl?: string;
  size: number;
  mimeType: string;     // Core 返回 type
  accessType: "public" | "private";
  userAccount: string;
  createDate?: string;
};

export type MediaPage = { items: MediaItem[]; total: number; page: number; pageSize: number; totalPages: number };

/** 编辑器/封面选图的返回值（MediaPicker onSelect）。 */
export type MediaPick = { fileKey: string; url: string; alt?: string; mimeType: string };

// ── 站点配置（M5/T06） ──────────────────────────────────────────────
// 与 packages/site-contract/src/index.ts 的形状保持一致；由 BFF 透传，不引入额外适配。

export type SiteIcon =
  | "Zap" | "Layout" | "FileText" | "Link2" | "Edit3" | "Users" | "Code2" | "Shield" | "Gauge"
  | "Database" | "Building2" | "Briefcase" | "Sparkles" | "Key" | "Workflow" | "Puzzle" | "Boxes" | "CreditCard";

export interface SiteHighlight {
  title: string;
  description: string;
  icon?: SiteIcon;
}

export interface SiteLink {
  label: string;
  href: string;
}

/** 与语言绑定的可运营文案（切换语言整体替换，不做逐字段合并）。 */
export interface LocalizedCopy {
  name: string;
  description: string;
  home: {
    eyebrow: string;
    title: string;
    description: string;
    imageUrl: string;
    action: SiteLink;
    highlights: SiteHighlight[];
  };
  navigation: SiteLink[];
  footer: { text: string; links: SiteLink[] };
  seo: { title: string; description: string };
}

/** 站点设置的存储形状（读/写共用）。 */
export interface SiteConfig {
  publicUrl: string;
  logoUrl: string;
  defaultLanguage: string;
  enabledLanguages: string[];
  copy: Record<string, LocalizedCopy>;
  seo: { imageUrl: string };
}

// ── T08 用户 / 角色 / C 端用户 / 认证来源 ────────────────────────────

/** 平台运营账号行（列表页用）。 */
export interface AdminUserRow {
  id: string;
  account: string; fullName?: string; email?: string; phoneNum?: string;
  status: 0 | 1; type: 0 | 1; avatar?: string;
  createDate?: string; lastLoginTime?: string;
}
export interface AdminUserPage { items: AdminUserRow[]; total: number; page: number; pageSize: number; totalPages: number }

/** 新建运营账号请求。 */
export interface AdminUserCreateInput { account: string; fullName?: string; password: string; email?: string; phoneNum?: string }
/** 编辑运营账号。 */
export interface AdminUserUpdateInput { fullName?: string; email?: string; phoneNum?: string; avatar?: string; roleIds?: string[] }

export interface RoleRow { id: number; name: string; remark?: string; createDate?: string; updateDate?: string }
export interface RolePage { items: RoleRow[]; total: number; page: number; pageSize: number; totalPages: number }
export interface RoleCreateInput { name: string; remark?: string }
export interface RoleUpdateInput { name?: string; remark?: string }

export interface PermCatalogEntry { resource: string; purpose: string; actions: string[]; dynamic?: boolean }

/** C 端（门户/客户端）用户行。 */
export interface ClientUserRow {
  userId: string; username?: string; nickname?: string; email?: string;
  status: "active" | "inactive" | "banned"; registerSource?: string;
  lastLoginAt?: string; createdAt?: string;
  externalIdentity?: { issuer: string; connectionId: string } | null;
}
export interface ClientUserPage { items: ClientUserRow[]; total: number; page: number; pageSize: number }
export interface ClientUserDetail extends ClientUserRow {
  identities: Array<{ id: string; issuer: string; connectionId: string; verifiedAt?: string; lastAuthenticatedAt?: string }>;
}

/** 认证来源（Connections）面板用的最小形状；读的是 auth/control/summary 的 connections 部分。 */
export interface AuthConnectionRow {
  connectionKey: string;
  displayName?: string;
  driverKey?: string;
  methodKind?: string;
  enabled: boolean;
  archived?: boolean;
  hasSecret?: boolean;   // 是否已配置 runtime secret（不回显）
  realmKeys?: string[];   // 被哪些 Realm 绑定
}
export interface AuthControlSummary {
  realms: Array<{ realmKey: string; name: string; enabled?: boolean }>;
  connections: AuthConnectionRow[];
}

/** 公开使用时按语言摊平的形状（公开面用；后台不直接用，先看 SiteConfig）。 */
export interface ResolvedSiteConfig {
  name: string;
  description: string;
  publicUrl: string;
  logoUrl: string;
  home: LocalizedCopy["home"];
  navigation: SiteLink[];
  footer: LocalizedCopy["footer"];
  seo: { title: string; description: string; imageUrl: string };
  language: string;
  copyMissing: boolean;
  enabledLanguages: string[];
}
