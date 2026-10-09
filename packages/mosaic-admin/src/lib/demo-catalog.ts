/**
 * 体验版静态导航与模块目录（PRP-01.1）。
 *
 * 这是界面探索用的**外观稿**，不是真实权限的菜单：预览路由使用 Fake 超管，
 * 所有入口一律展示，方便一次浏览完整信息架构。真实功能实施时按
 * `docs/public-build/ADMIN_MIGRATION_REFERENCE.md` 的模块划分逐项替换。
 *
 * 页内标注的 coverage 与旧后台路径来自该参考表，用于对照功能去留。
 */
import {
  FileText,
  FolderTree,
  Globe,
  HardDriveUpload,
  History,
  House,
  Image,
  Inbox,
  KeyRound,
  Layers,
  Link2,
  Logs,
  MessageSquareText,
  Puzzle,
  Save,
  ScanSearch,
  Users,
  ShieldCheck,
  Settings2,
  TableProperties,
} from "lucide-react";

export type DemoEntry = { href: string; label: string; key: string; icon: typeof House; legacy: string; coverage: string };
export type DemoGroup = { label: string; key: string; entries: DemoEntry[] };

const entry = (href: string, label: string, key: string, icon: typeof House, legacy: string, coverage: string): DemoEntry =>
  ({ href, label, key, icon, legacy, coverage });

export const DEMO_HOME: DemoEntry = entry("/", "工作台", "home", House, "/", "统计卡片从零设计，旧版为数据聚合页");

export const DEMO_GROUPS: DemoGroup[] = [
  {
    label: "内容",
    key: "content",
    entries: [
      entry("/articles", "文章", "articles", FileText, "/articles + news + activity", "列表升级为按语言/译文状态管理；news/activity 并入分类筛选"),
      entry("/articles/editor", "文章编辑器", "editor", Layers, "/articles/edit/:id", "Quill → Tiptap 预览稿；语言 Tabs、预览 Drawer、侧栏版本归属"),
      entry("/categories", "分类", "categories", FolderTree, "/articles/categories", "树形、含封面与版本上限配置"),
      entry("/media", "媒体库", "media", Image, "/files", "删除已引用图片的拦截提示"),
    ],
  },
  {
    label: "站点",
    key: "site",
    entries: [
      entry("/site", "站点配置", "site", Globe, "document + preview-editor + config-center", "三页合并；按语言编辑文案、标生效范围"),
    ],
  },
  {
    label: "用户与访问",
    key: "access",
    entries: [
      entry("/roles", "角色授权", "roles", Users, "/sys/user + /sys/role", "用户并入角色页；三档矩阵直接编辑"),
      entry("/auth", "认证接入", "auth", KeyRound, "/auth-console", "面板注册协议保留，四个面板重实现稿"),
    ],
  },
  {
    label: "收集",
    key: "collect",
    entries: [
      entry("/collect", "表单", "collect", Inbox, "/form + /f/:slug", "表单定义与公开填报预览"),
      entry("/collect#collections", "数据集合", "collections", TableProperties, "/data-collections", "schema 驱动 CRUD"),
      entry("/collect#shortlinks", "短链", "shortlinks", Link2, "/content/short-link + /sys/short-token", "内容短链与 ShortToken 合页"),
    ],
  },
  {
    label: "系统",
    key: "system",
    entries: [
      entry("/system", "服务状态", "services", ScanSearch, "/service-ops", "探测 + 目录登记"),
      entry("/system#agent", "智能助理", "agent", MessageSquareText, "/agent", "agent-service 控制台接入位"),
      entry("/system#logs", "操作日志", "logs", History, "/sys/operation-log", "—"),
      entry("/embed", "子应用", "embed", Puzzle, "/embed/:serviceKey", "embed 宿主预览态"),
      entry("/personal", "个人与帮助", "personal", HardDriveUpload, "/sys/profile + /help + /sys/dictionary + /sys/database-backup", "个人资料/密码、使用说明、字典、备份"),
    ],
  },
];

const hiddenWorkbench: DemoEntry[] = [
  entry("/publish", "发布工作流", "publish", Save, "/articles 发布/撤下动作", "草稿隔离、授权预览、发布撤下轮次"),
  entry("/site-editor", "站点编辑器（站内对照）", "siteEditor", Settings2, "document-preview-editor", "对照只读台：站点配置最终落点，此处不复刻"),
];

/** 体验版全部可路由页（含不进侧栏的对照页）。 */
export const DEMO_PAGES: DemoEntry[] = [DEMO_HOME, ...DEMO_GROUPS.flatMap(g => g.entries), ...hiddenWorkbench];

export const demoEntry = (href: string) => DEMO_PAGES.find(p => p.href === href);
