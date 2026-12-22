# ESMApp Issue：Next.js 宿主中的 Commerce 工作区持续停留在加载状态

## Summary

我们在 Mosaic Admin 中将一个完整的 Commerce Admin 作为 ESMApp 第一方子应用嵌入。服务端 fragment、浏览器 ESM 和 Commerce API 都能返回成功，但页面持续显示“正在读取应用”，无法进入商品、订单、支付连接和应用设置页面。

当前截图中唯一明显的浏览器错误是：

```text
GET http://127.0.0.1:62227/logo.svg 404 (Not Found)
```

`logo.svg` 不是 Commerce API，也不是 ESMApp fragment 资源。它看起来像子应用或 CSS 中相对资源路径解析到了宿主页面根路径。即使这个 404 不是主因，也说明子应用资源基址和宿主文档基址之间存在不清晰的边界。

## 使用场景

- 宿主是 Next.js App Router 的 Mosaic Admin。
- 宿主保留左侧导航、顶部栏、登录会话和浏览器主 URL。
- 子应用是独立构建的 React + Vite Commerce Admin。
- 子应用由同一个 `order-service` 服务提供 SSR fragment、ESM、CSS 和业务 API。
- 子应用必须支持商品目录、订单、支付连接、应用设置和 App 切换。
- 子应用需要主题、语言、权限、App 选择、路由和弹层容器。
- 子应用运行在可信第一方场景，宿主和子应用同域 Gateway 下通过 Admin 代理通信。

## 复现步骤

1. 启动 Mosaic Admin 和 Commerce `order-service`。
2. 通过服务入口打开：

   ```text
   http://127.0.0.1:62227/embed/order-service
   ```

3. Admin 服务端请求 Commerce：

   ```text
   GET /admin/commerce/_esmapp/fragment
   ```

4. fragment 返回 `200`，并包含浏览器入口和 CSS。
5. 浏览器成功加载：

   ```text
   GET /esmapp-commerce-entry-*.js       200
   GET /esmapp-commerce-entry-*.css      200
   ```

6. 浏览器进入 ESMApp 入口，但宿主页面持续显示：

   ```text
   正在读取应用
   ```

7. DevTools 只显示一个明显的资源错误：

   ```text
   GET http://127.0.0.1:62227/logo.svg 404
   ```

## 已确认的请求结果

服务端日志已经确认以下请求成功：

```text
GET /admin/_esmapp/fragment                 200
GET /esmapp-commerce-entry-*.js             200
GET /esmapp-commerce-entry-*.css            200
GET /admin/v1/apps                          200
GET /v1/apps/demo/fulfillments              200
GET /v1/apps/demo/refund-changes            200
```

因此当前问题不是容器未启动，也不是 Commerce Gateway 完全不可用。

## 预期行为

- ESMApp 入口激活后，Commerce 应该从 `snapshot` 或 `context.request()` 获取已授权 App 列表。
- App 列表返回后，页面应该离开“正在读取应用”，展示应用选择器和 Commerce 导航。
- 所有子应用静态资源应相对于 ESMApp 的 `assetBase` 解析。
- 子应用的相对 `href`、`src`、CSS `url()` 和字体路径不应意外解析到宿主根路径。
- 资源加载失败时，应提供结构化阶段信息，而不是只显示通用加载状态。

## 当前接入方式

宿主使用：

```tsx
<ESMAppProvider
  context={context}
  navigation={navigation}
  transport={transport}
>
  <ESMAppOverlayHost />
  <ESMApp initial={plan} app="order-service" />
</ESMAppProvider>
```

子应用使用：

```ts
export function activate(context) {
  const snapshot = context.snapshot || {}

  window.__MOSAIC_ESMAPP_CONTEXT__ = snapshot
  window.__MOSAIC_ESMAPP_REQUEST__ = (path, options) =>
    context.request(`v1/${path}`, options)

  const root = createRoot(context.root)
  root.render(<CommerceApp />)

  return {
    ready: Promise.resolve(),
    dispose() {
      root.unmount()
    },
  }
}
```

Commerce 应用使用 `snapshot.apps` 初始化 App 列表，并通过 request bridge 请求业务 API。

## 我们需要 ESMApp 开发者确认的问题

### 1. 资源基址

当 fragment 的 browser entry 和 styles 由宿主页面加载，而子应用内部还存在普通相对 `src`、`href`、CSS `url()` 或 favicon 引用时，ESMApp 是否保证这些资源都按 `browser.assetBase` 解析？

当前 `logo.svg` 被请求到宿主根路径，疑似说明应用 HTML 或 CSS 中存在未经过 `asset()` 处理的资源。

### 2. `createRoot` 与高层 Facade 的生命周期

当前场景的 fragment HTML 是一个启动壳，完整 Commerce 在 `activate()` 中使用 `createRoot` 渲染，而不是 hydration。ESMApp 高层 `ESMApp` 是否明确支持这种 `renderMode: replace` 语义？

如果支持，宿主和应用是否需要声明该模式，避免框架默认按 hydration 或原位激活处理？

### 3. 业务请求失败的诊断

当 `context.request()` 返回 404、发生路径映射错误或应用入口没有更新状态时，如何通过标准 `onDiagnostic` 得到：

- 失败阶段
- 请求地址
- HTTP 状态码
- 应用版本
- requestId
- 可恢复动作

当前页面只保留“正在读取应用”，无法区分 fragment、资源、激活、业务 API 或应用状态错误。

### 4. 是否应由 ESMApp 管理初始数据请求

当前应用需要在激活后请求 `apps`，同时 fragment 也可以返回 `snapshot.apps`。对于后台应用，推荐模式是：

- 所有首屏必需数据由 fragment snapshot 提供
- 激活后只进行增量刷新

还是：

- fragment 只返回 HTML
- 应用统一通过 `context.request()` 获取数据

希望框架对这两种模式给出明确建议和示例。

## 最小复现建议

请提供一个 Next.js host + React/Vite child 的示例，满足：

- SSR 返回一个启动壳
- `activate()` 使用 `createRoot`
- 通过 `context.request()` 请求 `/api/apps`
- 加载一个带相对图片和 CSS background 的组件
- 使用 `ESMAppOverlayHost`
- 业务请求返回 404 时显示结构化错误
- 验证子应用不会请求宿主根路径下的 `logo.svg`

## 额外说明

Mosaic 侧已经验证：

- 两个容器均为 healthy
- fragment 返回 200
- ESM 和 CSS 返回 200
- Commerce 业务 API 本身可以返回 200
- Admin proxy 的 `v1/apps/:appKey/*` 路径已经修正
- SSR 访问 `document` 的问题已经修正
- React hydration mismatch 已改为 `createRoot`

因此希望 ESMApp 侧重点协助确认资源基址、replace 模式和结构化诊断契约。
