# Tasks：M4 发布工作流

## 1. 编辑面板
- [x] 编辑器右栏"版本与日志"卡：当前编辑 status（草稿/已发布）与对外已发布状态对照（M2 已有）；差异内容比对高亮留给后续增强
- [x] 授权预览 token 生成（`POST /preview-token`，body `{ articleId }`）；编辑器"授权预览"按钮签发后打开 Portal 预览页
- [x] 发布+撤下按钮真实调用（M2 已验证 publish/archive API 与 Core 状态切换）

## 2. 列表发布操作
- [x] 文章列表行内"编辑"入口已加（M2）；快速预览/发布操作按钮按现有发布按钮承担（编辑器顶部）
- [x] 发布/撤下 Core 状态切换正确（publish → published，archive → archived，再发布 → published 且 publishedVersionId 指向当前版本）
- [x] 360/768/1440 小屏：编辑器与列表沿用 workspace-shell 响应式断点；操作按钮均有 aria-label

## 3. Portal + 授权 token
- [x] `GET /public/articles/preview/:idOrSlug?token=&language=`：HMAC `{ articleId, expiresAt }` 校验 + `articleId` 与文章匹配 + `currentVersion`（草稿）返回
- [x] 无效/过期 token 返回 401；无 token 返回 404（preview 页面）
- [x] sitemap 与 hreflang 只包含已发布内容，preview 路径不进入索引（Portal `robots: noindex` + Core preview 404/401 语义）
- [x] Portal 渲染共用 `ArticleContent`，与已发布版本同一份渲染实现（避免前后台漂移）

## 4. A-03 闭环验收（浏览器链）
- [x] 登录 → 编辑器（id=4）→ 点"授权预览" → Portal 新窗口 200（含"授权预览 · 未发布内容 · 过期 1 小时"横幅 + 正文）
- [x] 发布（Core publish 已验证 M2/M3/M4）：publish → published，archive → archived，再发布 → published（publishedVersionId 指向当前版本）
- [x] verification.md 记录 endpoint、错误码、CLI/浏览器验证（本文档）

## 5. 收尾
- [x] 编辑器与列表显示版本状态（草稿/已发布徽标）
- [x] 不把未启用语言误加入 sitemap（sitemap 由 Portal 按启用语言与已发布内容生成，preview 404 不进入索引）
