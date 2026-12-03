# Proposal

## Why

C 端已有站点语言配置和公开词条 SDK，但访客只能看到站点默认文案或应用自己按 URL 决定的语言。需要让 Shell 和独立子应用共享访客的语言偏好，同时保留应用对路由和内容语言的控制。

## What Changes

- 增加 `platform.locale`：浏览器读取、设置、订阅语言，服务端按请求只读；Core 的 `/api/public/locale` 同源接口以 Cookie 保存显式选择，访客无须登录。
- 有效的手动选择优先；其次根据浏览器语言匹配已启用语言；没有匹配则使用英文 `en-US`。SSR 和浏览器首屏使用同一个解析结果。
- 默认站加入不改地址的语言切换入口；部署博客作为独立应用示例，评论界面跟随偏好，已有语言路由仍决定文章语言。
- 复用后台 `/i18n` 和 `i18n.messages`。应用显式传语言；不改变词条 SDK、公开词条 API 或缺少译文时回退 `zh-CN` 的行为。

## Capabilities

### New Capabilities

- `public-locale-preference`：C 端语言协商、同站持久化、Shell SDK 和子应用消费契约。

### Modified Capabilities

- `portal-content-rendering`：默认站按访客偏好渲染并提供切换入口，增加独立应用消费的验收要求。

## Impact

Core 负责语言协商、偏好接口和站点启用列表；Portal 保持路径分发，透传公开语言请求和 Cookie。Shell、Site Kit、默认站与部署博客需要接入；SDK 文档和 OKF 应用指南需要补充用法。已有应用按修订号补绑模块，不覆盖原有选择。站点配置、翻译和内容数据无需迁移。
