# 已替代草案

2026-10-10：原任务清单未完成，部分文字不可作为实现依据。当前四条闭环按 TASKS.md 中的 Public Build 基础能力索引执行。以下保留原始未完成事实。

# Tasks：i18n 词条管理闭环（后台 → C 端）

> 后台能管词条 → Portal 吃词条；Portal 先把部分位置换到多语言管理，后续接入 AI 翻译。

## 范围

- **新后台 mosaic-admin**：`/i18n` 管理页（namespace 列表、键分页、按 locale 缺失提示、新建/编辑/删除、导入/导出）。
- **BFF**：mosaic-admin 的 `/api/i18n*` 转发到 Core 的 `/system/i18n/*`（`platform:i18n:read` / `platform:i18n:write` 门控）。
- **Portal**：`lib/ui-text.ts` 里的静态文案换成 `portal` 这个 namespace，通过 `client-sdk` 的 `I18nSDK.load` 从 `/api/i18n/:namespace` 读，读不到时 fallback 到原 ui-text 的 ZH/EN（不丢兜底）。
- **核心**：为后续"AI 翻译"做准备：`I18nEntry` 的数据形状不变（namespace/key/translations JSON）。

## 1. BFF（mosaic-admin）

| BFF route | 方法 | Core | 用途 | 权限 |
|---|---|---|---|---|
| `/api/i18n/namespaces` | GET | `/system/i18n/namespaces` | list + key 数 | i18n:read |
| `/api/i18n/entries` | GET | `/system/i18n/entries` | 分页/搜索 | i18n:read |
| `/api/i18n/entries` | POST | `/system/i18n/entries` | 新建 key | i18n:write |
| `/api/i18n/entries/:id` | PUT | `/system/i18n/entries/:id` | 更新 | i18n:write |
| `/api/i18n/entries/:id` | DELETE | `/system/i18n/entries/:id` | 删除 | i18n:write |
| `/api/i18n/missing` | GET | `/system/i18n/missing` | 按 locale 缺 key | i18n:read |
| `/api/i18n/translation` | PUT | `/system/i18n/translation` | Agent 补一条（不动已有译文） | i18n:write |
| `/api/i18n/export` | GET | `/system/i18n/export`（新） | 导出 namespace 全量 JSON | i18n:read |
| `/api/i18n/import` | POST | `/system/i18n/import`（新） | 批量写入（merge/replace） | i18n:write |

## 2. Core 增量

- `GET /system/i18n/export?namespace=` — 把该 namespace 全部 entry 序列化成 JSON（按 key 排序）
- `POST /system/i18n/import` — body `{ namespace, entries: Record<key, Record<locale, text>>, mode: "merge" | "replace" }`，批量校验后面写入；merge 模式不覆盖已存在的 locale，返回新建/更新/跳过计数
- Portal 的 `public-i18n.controller` 已是 `/i18n/:namespace?locale=`，不动

## 3. mosaic-admin 页面 `/i18n`

- 顶部 namespace 下拉 + 新建 namespace（namespace 隐式由第一个 key 创建）
- 表格列：key / remark / `zh-CN` / `en-US` / 其他 locale（固定顺序，追加在后）
- 每行按 locale 缺失高亮；编辑弹窗按 locale 编辑；新建/删除按钮
- 导入：上传 JSON 或粘贴文本；merge / replace 二选一；返回新建/更新/跳过计数
- 导出：namespace 全 locale 的 JSON（支持单个 locale 的 flat JSON）
- 权限守卫：无 `platform:i18n:read` 显示「无权访问」

## 4. Portal 部分位置换到 `portal` namespace

**先做的 3 个位置**（够小，能验证「后台改 → 前台生效」）：

| 位置 | 现有来源 | CMS namespace key |
|---|---|---|
| Blog 搜索/清空/空态 | `ui-text.ts` | `portal.blog.searchPlaceholder` / `portal.blog.searchButton` / `portal.blog.clearSearch` / `portal.blog.emptyArticles` / `portal.blog.noMatches` |
| 404 页 | `ui-text.ts` | `portal.notFound.title` / `portal.notFound.description` / `portal.notFound.backToHome` |
| Hero CTA（"查看文档"） | `ui-text.ts` | `portal.nav.viewDocs` |

- Portal layout（`app/[locale]/layout.tsx`）服务端并发预拉 `portal` ns，注入各组件
- 上述组件优先读 CMS 的 `portal` ns，缺失时 fallback 到 `ui-text` 同名键
- Portal 通过 client-sdk `I18nSDK.load(namespace, locale)`（已有 cache）来拉文案

## 5. 文档

- 更新 `docs/PUBLIC_BUILD_REQUIREMENTS.md`：「CMS i18n 词条管理已回到新后台；Portal 部分位置从 CMS 词条获取」
- 完成 `openspec/changes/<this-change>/verification.md`

## 6. 验证

- tsc：`optimus-api` / `mosaic-admin` / `optimus-next` 均无新增错误
- Jest：`optimus-api` 白名单 suites 过；`optimus-next` 19 suites + 新增 `useI18n` fallback tests
- Playwright：
  1. 导出 namespace → `portal-blog` 里的 key 正确
  2. 清空 namespace → import → 词条恢复
  3. 后台新建一条 `portal.blog.searchPlaceholder` → Portal zh-CN blog 页显示后台输入的文案
  4. Portal en-US 页显示 fallback（后台没填 en-US）
  5. 切换语言后 portal ns 按 locale 正确切
EOF
