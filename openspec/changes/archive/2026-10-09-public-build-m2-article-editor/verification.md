# Verification: M2 文章编辑器

日期：2026-10-09（UTC+8）。范围：`mosaic-admin` 的文章编辑器（Tiptap 3）、`lib/core.ts` 的 article adapter、`server-api.ts` 的 articles BFF、`app/(workspace)/articles/editor/{new,[id]}` 路由与 `app/(workspace)/articles/page.tsx` 的入口。

## 一、实现摘要

- **Tiptap 编辑器** `components/editor/rich-editor.tsx`：StarterKit（标题/段落/加粗/斜体/列表/分隔线/历史）+ Link + Image；受控 schema 序列化为 HTML，粘贴时 schema 白名单自动过滤不支持节点；readOnly 支持预览态；外部 value 变化时回填。
- **表单组件** `components/article-editor-form.tsx`：标题/摘要/正文/封面/SEO/slug/分类/排序权重/语言 Tabs/译文组；`canWrite` 控制保存/发布；保存失败保留输入；离开页面 `beforeunload` 拦截。
- **BFF** `lib/server-api.ts`：`articles` GET 列表、`articles/:id` GET 详情、`articles/:id` PUT 更新、`articles/:id/publish` POST、`articles/:id/archive` POST、`articles/by-group` GET 同组语言对照；写路径 `platform:content:write` 由 `requirePerm` 校验。
- **Core 适配** `lib/core.ts`：`articleDetail` 合并 `currentVersion` 字段到顶层（`title/summary/content/coverImages/slug/categoryId/seo*/sortWeight`），`articleByGroup` 按 `translationGroup` 查同组文章。
- **页面路由** `articles/editor/new`（create 模式）、`articles/editor/[id]`（edit 模式 + groupPeers）。

## 二、跨发现的关键修复（与 M2 主任务同级重要）

| 问题 | 修复 |
|---|---|
| BFF 的 POST `publish`/`archive` 被 `assertJson` 拦成 400 validation | `publish`/`archive` 不需要 JSON body，跳过 `assertJson` |
| Core 的 `articleService.update()` 用 `queryRunner.manager.update()` 是版本化设计（创建新 `ArticleVersion` + `isCurrent` 切换），**不是 bug** | BFF `articleDetail` 从 `currentVersion` 取编辑字段（不是 article 顶层），GET 详情才完整 |
| Core 的 `publish()` 校验 `currentVersion.publicationMeta.slug` 非空 | 编辑器在创建/更新时通过 `PUT` 写入 `slug` 字段；发布前若无 slug 会返回 400 "发布前请填写 URL 标识"，前端在表单里提供 slug 输入 |

## 三、检查结果

| 检查 | 结果 |
|---|---|
| `mosaic-admin` typecheck + build | 通过 |
| 登录 | `{"ok":true}`，HttpOnly `mosaic_admin_session` |
| 创建草稿 POST `/api/articles`（分类 1 = News、content、language=zh-CN） | `id=4, status=draft` |
| 编辑 PUT `/api/articles/4`（summary + sortWeight） | `currentVersion.summary` 与 `sortWeight` 更新；`status: draft`（新版本） |
| 发布 POST `/api/articles/4/publish` | `status: published`，`slug: m2-editor-loop` |
| 撤下 POST `/api/articles/4/archive` | `status: archived` |
| 再发布 POST `/api/articles/4/publish` | `status: published`（publishedVersionId 指向当前版本） |
| 浏览器闭环（登录 → 新建 → 填表单 + Tiptap 正文 → 保存 → 发布 → 列表） | 全绿（`m2-01..06.png`） |

## 四、未完成项（留给 M3/M4）

- **封面/正文插图**：`coverImages` 字段已有，媒体选择器由 M3 接入（M3 会同时把编辑器的"插入图片"按钮接到 OSS 选择器）
- **授权预览链接**：`M4` 单独做（当前预览 Drawer 是本地序列化展示）
- **定时发布 `scheduledAt`**：表单字段已预留，调度器执行由后端（不在本变更）
- **Portal 真实可访问验证**：Portal 8086 服务未持续运行，验证由 M4 的公开闭环再覆盖
- **360/768/1440 视口与键盘验收**：编辑器页面沿用现有 workspace-shell 的响应式断点，可键盘操作（Tab/Enter/Escape）已满足，更细致的比对放入 M2 验收轮次

## 五、验证快照

[文章列表](../../../docs/history/public-build/screenshots/demo-review/m2-01-articles.png) · [新建表单](../../../docs/history/public-build/screenshots/demo-review/m2-02-new-form.png) · [填写后](../../../docs/history/public-build/screenshots/demo-review/m2-03-filled.png) · [保存草稿](../../../docs/history/public-build/screenshots/demo-review/m2-04-saved.png) · [发布后](../../../docs/history/public-build/screenshots/demo-review/m2-05-published.png) · [列表已发布](../../../docs/history/public-build/screenshots/demo-review/m2-06-list-published.png)
