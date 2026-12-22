# ESMApp 与 Mosaic Admin 接入问题记录

更新时间 2026-12-20

## 范围

本文记录 Commerce Admin 从 iframe SDK 迁移到 ESMApp beta.3 的本地接入过程。问题分为 Mosaic 接入实现问题和 ESMApp 框架契约改进建议。两类问题不应混为一谈。

## 已遇到并修复的问题

### 1. 将局部订单页面误当成完整子应用

最初的 ESMApp fragment 只渲染订单列表和订单详情。切换到 ESMApp 后，商品目录、支付连接、应用设置和 App 切换消失。

根因是宿主接入边界错误。Commerce 应以完整后台作为一个子应用，订单只是其中一条路由。

修复方向是让 Commerce 共享同一个 App 根，并让 iframe 和 ESMApp 只负责不同启动方式。

### 2. ESMApp 入口依赖 iframe SDK

Commerce 原入口通过 `MosaicAdminEmbed` 握手、获取 token 和监听宿主消息。直接加载 ESMApp 入口时没有该对象，导致应用无法初始化。

修复方式是把启动上下文、请求、路由和生命周期从 iframe SDK 中抽象出来。iframe 继续使用旧适配器，ESMApp 使用 `activate(context)` 和 `context.request()`。

### 3. API proxy 路径映射错误

浏览器请求经过宿主后形成了：

```text
/api/order-workspace/v1/apps/demo/market-settings
```

最初 proxy 把 `v1` 或 `apps` 当成 App key，返回 404。之后又发现只读白名单只覆盖订单和订阅，`market-settings` 仍被主动拒绝。

修复方式是统一把 `v1/apps/:appKey/*` 映射为 Commerce Gateway 的 `/v1/apps/:appKey/*`，并将 Commerce 现有只读资源纳入明确白名单。

### 4. SSR 阶段访问 `document`

宿主组件在服务端渲染时直接访问 `document`，导致：

```text
ReferenceError: document is not defined
```

修复方式是所有浏览器对象访问都放入客户端生命周期，或使用 `typeof document !== "undefined"` 保护。

### 5. App 列表没有放进首屏上下文

fragment 已经成功返回，但 Commerce 仍显示“正在读取应用”。应用列表只在浏览器启动后异步请求，首屏 snapshot 没有包含授权 App。

修复方式是服务端生成 snapshot 时加入授权 App 列表，浏览器入口用 snapshot 初始化应用选择器。

### 6. Hydration mismatch

服务端 fragment 返回加载占位 HTML，浏览器入口拿到 snapshot 后直接渲染完整 Commerce。使用 `hydrateRoot` 时服务端和客户端 DOM 不一致，出现 React 418。

当前 fragment 只是启动壳，不是完整的同构 HTML，因此应使用 `createRoot` 接管工作区。若未来需要真正 SSR hydration，服务端必须输出和客户端完全一致的 Commerce 页面及初始数据。

### 7. 入口布局问题

ESMApp 试点只接管了订单工作区，导致完整 Commerce 页面功能消失。另一个阶段还出现宿主服务端异常，造成左侧导航缺失。

工作区布局、菜单和导航必须由 Admin 宿主持续负责。子应用失败时，宿主导航也必须保持可用。

## 对 ESMApp 框架的改进建议

### A. 明确 `initial` 的渲染语义

当前 API 同时支持 SSR plan、`ESMApp` 和浏览器激活，但没有强制区分：

- 服务端 HTML 已经与客户端一致，需要 `hydrateRoot`
- 服务端只返回启动壳，客户端需要 `createRoot`

建议在协议或高层 API 中增加明确字段，例如 `renderMode: "hydrate" | "replace"`，避免接入方自行判断。

### B. 提供标准 Next.js 路由与导航适配器

当前宿主仍然需要手写：

- `NavigationPort`
- `popstate` 订阅
- Next.js `push` 和 `replace`
- 查询参数和 hash 保留
- 过期请求丢弃

建议 `@norejs/esmapp/next` 提供一个稳定的 `createNextNavigation` 或 `NextESMAppNavigation`，让宿主只传入当前 pathname 和路由回调。

### C. 提供标准请求代理适配器

当前每个宿主仍需手写 `context.request()` 到 Gateway 的路径映射、身份附加和 CSRF 处理。路径错误很容易表现成普通 404。

建议提供：

- API base 的标准代理配置
- 结构化的 `upstreamPath` 和 `applicationPath`
- 统一的错误码，区分 host proxy 404、应用 404、权限 403 和资源不存在
- 在开发模式显示完整映射链路

### D. 提供资源加载失败的可操作诊断

曾经出现 fragment 200，但 JS 和 CSS 被 Gateway 拒绝。页面只显示“工作区加载失败”，难以定位。

建议诊断至少包含：

- fragment、style、browser module、activation、request 各阶段
- HTTP 状态码
- 资源 URL
- 应用版本和请求 ID
- 可恢复动作是重试当前计划、重新获取 fragment 还是整页刷新

### E. 统一 host context 的服务端和浏览器定义

主题、语言、App 和权限需要由宿主传递。当前可以通过 `snapshot` 和 `WorkspaceProvider` 组合实现，但缺少标准字段约定。

建议定义可扩展的 `HostContextV1`，至少包含：

```ts
{
  locale: string,
  theme: "light" | "dark",
  appKey?: string,
  permissions: string[]
}
```

并规定哪些字段可更新、哪些字段变化必须重新获取 fragment。

### F. 提供完整应用接入示例

当前示例容易让接入方只实现一个简单目录或局部页面。Mosaic 需要的是真实后台应用，包含菜单、列表、详情、弹窗、API mutation 和权限变化。

建议 ESMApp 提供一个完整后台示例，覆盖：

- 多级路由
- 详情深链
- 表单提交
- Dialog 内嵌 Select
- App/租户切换
- 语言和主题切换
- API 失败恢复
- A → B → A 版本回滚

## 当前结论

ESMApp 的核心架构是可行的。它把服务端片段、浏览器激活、资源清单和宿主路由分开，适合 Mosaic 的第一方后台应用。

当前接入成本主要来自宿主适配层，而不是业务页面。高层 Facade 已经减少了挂载、弹层和生命周期代码，但路由、API proxy、SSR/CSR 模式和上下文约定仍需要 Mosaic 自己收敛。

在完成这些约定前，Commerce 应保留 iframe 作为稳定回退入口。ESMApp 不应默认替换完整 Commerce，直到完整后台通过商品、订单、支付连接、应用设置、App 切换和履约操作的连续验收。
