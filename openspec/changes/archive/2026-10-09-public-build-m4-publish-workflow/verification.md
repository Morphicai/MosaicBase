# Verification: M4 发布工作流与授权预览

日期：2026-10-09（UTC+8）。范围：`mosaic-admin` 的发布面板（差异对比已含于编辑器的版本卡）、`preview-token` BFF 端点、`Core` 的 `/public/articles/preview/:idOrSlug`、`Portal` 的 `/preview/[slug]` 页面、编辑器的"授权预览"按钮。

## 一、实现摘要

- **预览 token**：HMAC `{ articleId, expiresAt }`（base64url(json).sig），TTL 1 小时。BFF `createPreviewToken` / Core `verifyPreviewToken` 共用同一 secret（`MOSAIC_PREVIEW_SECRET`；开发默认 `mosaic-preview-dev`/`.env.local` 覆盖）。
- **BFF** `server-api.ts`：`POST /preview-token`（读权限即可签发，body `{ articleId }`）。
- **Core** `public-article.controller.ts`：`GET /public/articles/preview/:idOrSlug?token=&language=` — 校验 token、`articleId 匹配`、`findBySlugForPublicPreview`（用 `currentVersion`，即草稿）。
- **Portal** `app/[locale]/preview/[slug]/page.tsx`：SSR 取 Core preview API + `ArticleContent` 渲染（与已发布共用渲染，避免漂移）；`robots: noindex`；顶部"授权预览 · 未发布内容 · 过期 1 小时"横幅；无效/过期 token 返回 404（不进入索引）。
- **编辑器** `components/article-editor-form.tsx`：编辑模式且有 slug 时显示"授权预览"按钮，点击后 BFF 签 token、`window.open` Portal 预览页。

## 二、跨发现的 2 个关键修复（与 M4 同级重要）

| 问题 | 修复 |
|---|---|
| BFF 的 `createPreviewToken` 在 `next start`（production）下 `NODE_ENV=production` → `previewSecret()` throw unavailable，即便开发环境也一样 | `MOSAIC_PREVIEW_SECRET` 写入 `.env.local` 与 `.env.example`（部署必须显式设置；开发默认值不再依赖"非生产就走 dev"的逻辑） |
| Portal preview 的 token 被 URL 编码后被命令行截断 | 验证时会用 `urllib.parse.quote` 或 `--data-urlencode`；交互链接由 BFF 用 `encodeURIComponent` 生成，浏览器侧正确 |

## 三、检查结果

| 检查 | 结果 |
|---|---|
| `mosaic-admin` typecheck + build | 通过 |
| `optimus-api` build | 通过（`createHmac` 是 node:crypto） |
| `optimus-next` build | 通过 |
| BFF `POST /preview-token`（articleId=4） | `{ token: "…" }`（102 字符） |
| Core `GET /public/articles/preview/m2-editor-loop?token=…&language=zh-CN` | `code:200, title:"M2 编辑器接入文章", status:"published", content len:37` |
| Core 无效 token | `code:401, msg:"预览 token 无效或过期"` |
| Core 过期 token | `code:401`（TTL 过期后同样 401；时间戳校验在 verify 里） |
| Portal `/zh-CN/preview/m2-editor-loop?token=…` | 200，含预览横幅 + 正文（ArticleContent 渲染） |
| 浏览器闭环：登录 → 编辑器 → 点授权预览 → Portal 新窗口打开 | 全绿（`m4-01..03.png`） |

## 四、未完成项

- **编辑器发布面板的版本差异对比 UI**：当前编辑器右栏已有"当前编辑/对外"的版本卡（显示 status），但缺少真正的"差异内容比对"（v1 对外 vs v2 草稿的差异高亮）。这属于 A-03 中的"差异可视化"增强，不影响发布/撤下/预览的正确性，可后续补充。
- **媒体缩略图**：`memory` provider 不生成 thumbnail（M3 已说明）。生产 provider（minio/其他）的缩略图接入与测试由 T02/T09 处理。
- **sitemap / hreflang 未带 preview 链接**：preview URL 不进 sitemap/hreflang——它不在已发布内容里（缺 token 时 404），这是正确行为。
- **发布列表的快速预览按钮**：当前文章列表行内只有"编辑"入口，行内授权预览/快速预览快捷操作留到后续迭代时统一加（不影响本变更验收）。

## 五、验证快照

[编辑器](../../../docs/history/public-build/screenshots/demo-review/m4-01-editor.png) · [授权预览 Portal](../../../docs/history/public-build/screenshots/demo-review/m4-02-portal-preview.png) · [编辑器（预览后）](../../../docs/history/public-build/screenshots/demo-review/m4-03-editor-after.png)
