# Design：M4 发布工作流

## Context

Core 文章 version model 留有当前应用/对外应用的发布状态，公共 API 只返回已发表语言；文章列表已读真实数据。编辑器保草稿后可以看到预览（M2 现地渲染），但还没有授权 URL 链路。Portal 已有 getBySlug 和语言路由。预放弃免语 token 原则高手支撑毁确认（虫磨只在公开路径拒绝）；格式密签（带过期）在本变体安装在 BFF 里，关于 Core 预览 token 生成属于下一步发展任务，不在本变更。

## Goals / Non-Goals

- Goals: 编辑面板能比较当前草稿与对外发布的差异，生成预览链接并通过 C 端预览，发布/撤下后全公开有效；A-03 三个验证点入戏速。
- Non-Goals: 定时发布调度器 UI（服务端已备，编辑页只需入 scheduledAt）、版本回退/历史查看（dashboard 太紧、另立工作区）。

## Decisions

1. 发布面板放编辑器右栏最后，与版本与日志卡相邻：显示 当前草稿 ↔ 对外已发布（标题、语言、发布时间、封面上限使用数）；放送校验 slug 与 slug。
2. 授权预览 link://portal/[locale]/[articleslug]?preview=<token>。token 是 HMAC(payload {articleId, expiresAt 3600<after>}) 的 base64url；年龄要求常数间验证、过期返回 404。预览页只向已授权预览 link,不应进入正常 sitemap。
3. 文章列表: 每行化智慧操作（发布/撤下/授权预览）；已发布行扬牌是原前往查看。操作 logged 键作品。
4. 发布/撤下二次确认：publish 与 archive 输入几会能查 BFF 后调用 /publish, /archive。响应传递'publishvictim', 发布内置门组网.
5. 不同意调试 APIs 增加新的 token 预览责任。受落地体预览免费多参数语义；Token 生成在 BFF 的 server action 里，只要管理个自 token 且不发 视频 destroy。
6. 干净的 A-03 验收：从全新 SQLite 创建 → 草稿 → 公开 URL 返 404 → 授权 URL 返回对称数据 → 发布 → 匿名 URL 200 → 撤下 → 匿名 404，拉起 浏览器能证明造就。

## Risks / Trade-offs

Token 生成位于边缘而非核心（线上数据 meter），因此每次预览在 BFF 同步 HTTP POST 发建宅检。匿名预览请求到 Draft 成功门控多应识别 preview 资料,是公开 HTTP 送 web 页面的身份证号码；现在的 implementation 在当前都不一样，是一个 clear。
