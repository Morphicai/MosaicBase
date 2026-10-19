# 管理子应用嵌入 SDK

Mosaic Base 新后台通过服务目录加载 `/embed/{key}`，管理页与管理 API 均走同源 `/admin/{scope}/`。包名和 `optimus:*` 协议字符串沿用当前运行契约。

构建来源与其他SDK的分工见[接入入口](../../docs/SDK.md)。Portal `/docs/sdk/server` 提供当前中英管理接入示例；此协议不作为C端Zone身份协议使用。

## 子应用使用

```js
const context = await OptimusAdminEmbed.init({
  baseOrigin: new URL(document.baseURI).origin,
  timeoutMs: 10000,
});

const apiUrl = new URL("api/records", document.baseURI);
const response = await fetch(apiUrl, {
  headers: { Authorization: "Bearer " + context.token },
});

const stop = OptimusAdminEmbed.onContextChange(({ locale, theme }) => {
  document.documentElement.lang = locale;
  document.documentElement.dataset.theme = theme;
});
// 需要续期时调用；失败必须终止受保护操作。
const token = await OptimusAdminEmbed.requestToken();
// 卸载消费者回调时调用 stop()。
```

也可用模块导出的 `init`、`requestToken`、`onTokenRefresh`、`getContext` 和 `onContextChange`。不要把 token 放入 URL、本地持久化存储或日志。`perms` 用于页面展示；后端仍须对每项业务操作鉴权。

## 身份与协议

宿主先经已登录主会话及目录入口授权签发 120 秒身份。委托绑定目录 owner、实际目标 serviceKey 和 scope，平台管理接口拒绝它。子应用后端通过 server-sdk 自省，固定自身服务 key 作为 admin audience，并授予该服务 `auth:introspect`。目录停用、用户停用或当前权限不再满足时拒绝访问；本地自省缓存可能延迟权限变化，要求立即检查时设 `cacheTtlMs: 0`。

双方校验具体窗口 source 和 origin。子应用发送 `optimus:ready`，宿主回复版本 1 的 `optimus:handshake`；宿主用 `optimus:host-ready` 处理监听安装时序。宿主在到期前自动续期，子应用也可使用 `optimus:refresh-token` → `optimus:token` 主动续期；身份失败返回 `optimus:error`。宿主语言或主题改变时发送 `optimus:context`，消费者用 `onContextChange` 订阅。

第一方页面按同源信任运行。第二/第三方 iframe 使用 sandbox 并移除 allow-same-origin，父页面认证取得 HTML 后经 srcDoc 加载，以 base URL 解析相对资源。子窗口为 opaque origin，宿主只接受登记 iframe window 的 null origin 消息；发向该具体窗口时使用 `*`。第三方子应用应通过相对 Gateway URL 加 Bearer 访问 API，不依赖 Cookie、浏览器持久化或父页面 DOM。

代理剥离平台 Cookie 与子服务 Set-Cookie，拒绝跨 scope、过期、伪造和非委托身份。匿名静态资产不注入身份。响应 CSP 对第二/第三方 HTML/SVG 保持隔离；直接打开管理页也不能借它读取平台会话。

短期委托绑定管理员父会话：续期保持父 sid，父会话退出、全部退出或凭据版本变化后，Core 自省拒绝旧委托；受限恢复会话不能签发委托。子应用继续通过 SDK 自省，不自行解析主身份或接收平台 Cookie。缓存的变化感知受所选 SDK TTL 约束，见[管理员会话](../../docs/ADMIN_LOGIN.md)。

Mosaic宿主对初始身份、HTML和刷新提供15秒请求上限与重试；失败显示连接不可用，不继续展示成功身份状态。宿主只接受登记Gateway根路径的会话描述，拒绝内部/跨origin URL。续期失败会通知SDK并停止重发旧身份；消费方需捕获`requestToken()`拒绝，显示可重试状态。SDK不替应用吞掉业务错误。

## 本地验证

可运行的独立示例见 [mosaic-service](../../examples/mosaic-service/README.md)，正式行为见 [嵌入协议](../../openspec/specs/admin-embed-protocol/spec.md)。

```sh
node --test packages/admin-embed/tests/*.test.cjs
MOSAIC_ACCEPTANCE_PHASE=embed MOSAIC_ACCEPTANCE_PRODUCTION=true mx-env run --no-global -- node packages/mosaic-admin/scripts/foundation-acceptance.mjs
```

验收使用完整 Core、独立 SQLite、真实示例后端及新后台，不写已有开发库。

仓库内 partner/order/marketing 管理页的 UMD 资产由 `scripts/sync-admin-embed.mjs` 在服务构建前同步；不要维护各自独立的协议实现。服务目录按现有规则仅允许两层分组。
