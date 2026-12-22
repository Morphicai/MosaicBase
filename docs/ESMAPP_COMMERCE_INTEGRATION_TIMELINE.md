# Commerce ESMApp 集成问题与修复记录

更新时间 2026-12-20

本文记录 Commerce 从 iframe 迁移到 ESMApp 的问题、处理结果和后续待办。时间按发现到确认修复的本地开发过程记录，耗时为约数。

## 问题清单

| 编号 | 问题 | 约耗时 | 状态 |
|---|---|---:|---|
| 1 | 只挂载订单局部页面，商品、支付连接、应用设置消失 | 1 小时 | 已修复 |
| 2 | ESMApp 入口依赖 iframe SDK，无法启动 | 1 小时 | 已修复 |
| 3 | Admin API proxy 路径映射错误导致 404 | 2 小时 | 已修复 |
| 4 | 只读白名单缺少 `market-settings` 等 Commerce 资源 | 1 小时 | 已修复 |
| 5 | SSR 阶段访问 `document` | 30 分钟 | 已修复 |
| 6 | fragment 没有把 App 列表放进 snapshot | 1 小时 | 已修复 |
| 7 | `Response` 被当成业务对象解析，App 列表变成 `undefined` | 1 小时 | 已修复 |
| 8 | 旧 order-service 镜像持续运行，源码修复没有进入预览 | 2 小时 | 已修复 |
| 9 | `hydrateRoot` 与启动壳不匹配，出现 React 418 | 1 小时 | 已修复 |
| 10 | 子应用挂载范围和宿主布局边界不清，左侧栏消失 | 2 小时 | 代码已修复，需继续视觉回归 |
| 11 | 订单选择只更新 React state，URL 不变 | 1 小时 | 已修复 |
| 12 | 错误使用 `hostContext` 传递导航函数 | 1 小时 | 已修复 |
| 13 | 宿主导航快照使用旧地址 | 1 小时 | 已修复 |
| 14 | `activate` 声明为 async，路由切换卸载时找不到 `dispose` | 1 小时 | 已修复并已部署 |
| 15 | 内部订单路由仍会重新生成 fragment 并重新挂载 | 待处理 | 设计问题 |

## 最终修复方式

### 请求和初始化

- fragment snapshot 提供首屏 App 列表
- `context.request()` 统一解析 `Response`
- 支持数组和 `{ items }` 响应结构
- 请求失败进入错误状态
- App 列表不会被无效响应覆盖

### 生命周期

`activate()` 必须同步返回：

```ts
{
  ready: Promise<void>,
  dispose(): void
}
```

首屏异步请求放入 `ready`。`dispose()` 立即可用，并负责卸载 React root 和清理运行时桥接。

### 导航

ESMApp 的运行时导航能力使用 `ActivationContext.navigate`。它不能放进可序列化的 `hostContext`。当前通过运行时 bridge 传给 Commerce，并由订单选择调用。

宿主 `getSnapshot()` 从当前浏览器 URL 读取 pathname、search 和 hash，避免继续使用旧的 MountPlan 地址。

### 宿主布局

- `/embed/*` 工作区保留 Mosaic Admin 左侧栏
- Commerce 只使用右侧挂载区域
- ESMApp context 声明 `layout.mode = workspace`
- 宿主和子应用的全局布局职责需要继续通过契约固定

## 当前预览状态

当前预览项目是 `commerce-admin-preview-15761830`。最新 Commerce 镜像为 `mosaic/order-service:commerce-esmapp-lifecyclefix`，Admin 镜像为 `mosaic/admin-commerce:workspace-shellfix`。

服务级健康检查已通过。订单详情 URL 已能生成。生命周期修复已部署，浏览器还需要继续验证订单进入、返回、刷新和前进后退。

## 后续问题

### 内部路由不应重新挂载应用

当前 `context.navigate()` 最终调用 Next Router。查询参数变化会重新执行 `/embed/order-service`，生成新的 MountPlan，并重新激活 Commerce。订单列表和订单详情属于同一个 ESMApp 的内部状态，理想行为是保持同一个实例，仅通过 `location` 订阅更新业务视图。

后续需要在宿主区分内部导航和宿主导航，避免订单详情切换触发完整 fragment 重建。

### 验收要求

- 激活只执行一次
- 订单列表和详情切换不销毁 React root
- URL 保持可复制
- 浏览器刷新可恢复详情
- 前进后退可恢复列表与详情
- 宿主左侧栏、宿主 Header 和 Commerce 内容同时存在
- 子应用异常时宿主导航仍然可用

## 事实来源与修改位置

以下路径对应当前工作区中的实际实现。

| 问题 | 事实来源 | 修改记录 |
|---|---|---|
| API 404 | `packages/mosaic-admin/src/app/api/order-workspace/[...path]/route.ts` 与 `packages/mosaic-admin/src/components/order-workspace.tsx` 的 transport 映射 | 统一转发 `/admin/commerce/api/*` 并补齐 Commerce 资源白名单 |
| App 列表变成 null | `packages/order-service/admin-app/src/main.jsx` 的 request bridge 原先直接解构 Response | 统一调用 `fetchResult`，兼容数组和 `{ items }` |
| hydration mismatch | `esmapp-commerce-entry.jsx` 返回启动壳，完整页面由浏览器渲染 | 使用 `createRoot`，避免 `hydrateRoot` |
| 宿主侧栏消失 | `packages/mosaic-admin/src/components/workspace-shell.tsx` 控制 `/embed` 的 aside 和左边距 | `/embed` 强制显示侧栏并保留 `pl-60` |
| 订单 URL 不变 | `main.jsx` 的 `select` 原先只更新 React state | 使用 ActivationContext 的 `navigate` 提交 `app` 和 `order` |
| 导航快照过期 | `order-workspace.tsx` 原先读取 MountPlan 的固定 address | `getSnapshot` 改为读取当前 `window.location` |
| dispose 缺失 | `esmapp-commerce-entry.jsx` 原先是 async activate | 改为同步返回 `ready` 和 `dispose` |
| 内部导航重复挂载 | `order-workspace.tsx` 原先用 Next `router.push` | 改用 `history.pushState`、`replaceState` 和 `popstate` |

## beta.4 阶段的契约事实

当时的依赖 `@norejs/esmapp-contract@0.1.0-beta.4/index.d.ts` 明确定义 `ActivationContext` 的 `root`、`snapshot`、`location`、`navigate` 和 `request`，并要求 `BrowserEntryV1.activate` 同步返回 `{ ready: Promise<void>, dispose(): void }`。这份定义是生命周期、导航和请求桥接修复的直接依据。

## beta.4 阶段的验收状态

服务级构建和容器健康检查已通过。内部导航代码已切换为 history 和 popstate，仍需浏览器最终确认订单列表与详情切换不会重复出现 `activate:start`。真实 Paddle 支付按项目决定留到后续阶段，当前记录覆盖 Mock 和 ESMApp 后台集成。

## beta.10 宿主菜单返回订单列表

从订单详情点击宿主侧栏「订单管理」，地址栏更新为 `/commerce/order`，工作区停留在 `Loading workspace…`。在验收环境 `commerce-check-422afc92` 中，Next.js 的 RSC 响应包含指向 `/order`、查询串为空的挂载计划，DOM 存在 `[data-esmapp-pending]`，浏览器未发出订单列表请求。

beta.10 的 `next-react.js` 在 Next.js 渲染目标页面时直接读取浏览器地址。浏览器地址尚未提交时，适配器可能同时拿到目标路径和上一页的查询参数，导致 `WorkspaceOutlet` 的地址校验进入 pending 分支。补丁 `patches/@norejs__esmapp@0.1.0-beta.10.patch` 使用 Next.js 当前导航的查询参数，并在两侧参数一致时保留浏览器地址的原始编码。

先在原验收环境只替换浏览器适配器表达式，确认列表请求恢复。随后安装锁定依赖并构建 Admin 镜像，在同一环境用正式镜像验证了两种返回列表入口、前进后退、详情刷新、旧订单链接、商品菜单切换和弹层清理。通过后替换本地预览的 Admin 和 Commerce 镜像，保留数据卷。

## beta.11 移除本地路由补丁

Admin、订单服务和 Commerce 管理端均升级至官方 npm 包 `@norejs/esmapp@0.1.0-beta.11`。两套锁文件中的传递依赖 `@norejs/esmapp-contract` 已同步到 beta.11。仓库移除了 beta.10 的 pnpm 补丁声明和文件。

在 `commerce-check-422afc92` 使用新镜像，从带 `app` 和 `order` 的详情深链点击宿主侧栏「订单管理」。地址回到无查询串的 `/commerce/order`，挂载等待标记消失，列表请求返回 200 并显示原 Mock 订单。浏览器前进、后退、详情刷新和只有 `order` 的旧链接均通过。

## 订单导航偶发 401

预览订单服务在片段和订单 API 返回 401 前记录了 `IntrospectAuthGuard: introspect HTTP 429`。对应 Core 日志显示 `/api/auth/introspect` 触发 IP 限频。侧栏默认预取会在点击前生成需要认证的 Commerce 片段，加剧同一服务的自省请求突发量。

`workspace-shell.tsx` 对 Commerce 和旧服务入口关闭 Next.js 预取。原验收环境确认菜单进入视口及悬停时没有发起片段请求，随后通过订单深链、侧栏返回、前进后退、刷新、旧链接和切换商品再返回的回归。Core 的限频规则和鉴权判断沿用现有配置。

## 接入收尾复盘

以 Mosaic Admin 和 Commerce 当前使用的 ESMApp beta.11 为准。浏览器证据来自 `commerce-check-422afc92` 的 Mock 验收。历史记录中的 beta.4 接入方式只对应当时的实现。

| 遇到的问题 | 原因与证据 | 当前处理 |
|---|---|---|
| 订单地址已返回列表，工作区仍然等待 | beta.10 从尚未提交的浏览器地址读取了旧查询串。RSC 已返回目标计划，DOM 仍有 `data-esmapp-pending` | 已反馈上游。官方 beta.11 通过详情、侧栏、历史和刷新联验，本地依赖补丁已移除 |
| 同一 Commerce 的菜单切换有停顿 | 宿主 Link 请求新 RSC 和挂载计划，而计划目标地址参与实例身份，导致重新激活 | 侧栏在当前实例就绪时通过 ESMApp `NavigationPort` 切换。连接到商品及前进后退的联验中，根节点保持不变，宿主路由和片段请求为零。刷新仍能打开目标页 |
| 偶发 401 和平台不可用 | Core 自省返回 429，订单服务将自省调用失败映射为 401。宿主预取会提前触发片段鉴权 | Commerce 入口关闭自动预取，导航回归通过。自省限频与错误分类属于 Mosaic 的服务问题 |
| 宿主 Header、侧栏和边距在加载时变化 | 子应用的全局 Tailwind 样式覆盖宿主响应式规则 | Vite 对 ESMApp 样式添加工作区及弹层作用域。订单和角色页实测 Header 几何相同，商品目录和弹层通过浏览器验收 |
| HTML 壳激活时报 React hydration mismatch | 服务端输出启动壳，浏览器渲染完整业务页面，两个树结构不同 | 使用 ESMApp replace 模式。首次请求准备片段和快照，业务列表在浏览器请求。宿主在导航端口初始化之前显示自己的骨架屏 |
| API 404、应用列表变空、全局请求桥互相覆盖 | Admin 路径映射、接口响应结构及实例边界接入问题 | Admin transport 保留鉴权代理。Commerce 使用实例级 `context.requestJSON()`，卸载时无需清理全局请求状态 |

### 仍在使用的本地兼容逻辑

1. **Next.js History 私有字段兼容。** `packages/mosaic-admin/src/components/order-workspace.tsx` 把 ESMApp 的 `createPathnameNavigation()` 传给 `NextESMApp`，并在 History 写入前移除 `__NA`、`_N` 和 `__PRIVATE_NEXTJS_INTERNALS_TREE`，让 Next.js 自己填写这些字段。业务没有手写 History 操作，但复制了适配器的私有字段处理。这是最需要收敛的兼容代码。
2. **样式与弹层作用域。** `packages/order-service/admin-app/vite.config.js` 依赖 `data-esmapp-instance` 和 `data-esmapp-overlay-instance` 限定编译后的 CSS，嵌入入口还把共享组件的弹层注入实例容器。当前在同文档运行，团队需要维护选择器和主题继承规则。
3. **失败展示与恢复。** `order-workspace.tsx` 使用 `renderStatus` 提供本地化错误和重试，但通过 DOM 选择器隐藏框架同时生成的默认错误提示。模块加载失败时选择刷新当前地址，重新取计划和资源。资源失败后恢复订单列表已验证。
4. **非默认 App 深链已补验。** 在隔离验收环境为测试管理员配置了 Market。修复前，从 `/commerce/connection?app=market` 点击商品管理，当前实例凭快照继续请求 Market，但菜单链接和地址栏都丢了 `app`，刷新后的请求命中 Demo。修复后，由宿主侧栏为非默认 App 生成带 `app` 的真实链接，并把相同查询串交给 ESMApp 导航端口。测试断言 Market 商品请求返回 200，前进后退保持原挂载节点且不请求新宿主路由，刷新及新标签页都读取 Market。App 参数属于 Commerce 的业务路由契约。此次验收使用 Edge（Chromium）。

### 可以提交给 ESMApp 的反馈草案

**优先级最高：提供宿主菜单接入当前工作区导航的公开 API。** 在 ESMApp beta.11 和 Next.js 16.3.8 的宿主中，左侧放置两个链接，分别指向同一个 ESMApp 下的 `/commerce/connection` 和 `/commerce/product`。首次通过深链进入后，用户点击另一项。希望宿主可以直接调用适配器持有的导航端口，更新真实 URL 与历史记录，并向子应用发布位置变化。当前业务必须自行创建和清理导航端口，复制 Next.js 私有 History 字段清理逻辑。回归应断言根节点身份不变、没有新 RSC 或片段请求、前进后退保留视图、刷新仍能直达。Ctrl 或 Cmd 点击应继续打开真实链接。建议联验目标地址含 `?app=market`，确保 pathname、query 和浏览器历史同步。由应用构造并明确传入目标查询串。

**其次：明确同文档样式和弹层的作用域契约。** 请求框架文档或构建插件提供可依赖的作用域标记，以及 Tailwind、主题变量和 portal 的集成示例。复现时让宿主与子应用分别构建 Tailwind，检查子应用样式加载前后的宿主侧栏和账号按钮几何。业务可继续自行定义样式，框架提供稳定的挂载边界。

**其次：允许自定义失败视图完全接管，并说明重试会重做哪一步。** 在同文档宿主阻断浏览器入口模块，传入 `renderStatus`。当前自定义和框架默认错误视图都被渲染，因此业务需要隐藏默认提示。希望公开区分同计划重试与重新拉取片段，并可通过配置只渲染宿主错误视图。

beta.10 的已修复问题保留在历史记录中。429 和 401 的错误分类、Commerce 查询参数与业务数据加载由 Mosaic 维护。上述建议处于草案状态。

## beta.12 恢复 Next.js 原生侧栏导航

Commerce 共享 layout 使用 `NextESMAppWorkspace`。初始渲染和目标 page 在同一请求内复用服务端授权结果及挂载计划。只有成功页面通过 `NextESMAppRoute` 提交目标。侧栏恢复原生 `Link`，移除了 Mosaic 手写导航端口以及对 Next.js 私有 History 字段的处理。

复用键覆盖当前用户、App、授权快照与启动数据。应用设置独立分组。订单号由已提交的路由读取，兼容旧订单链接。页面返回拒绝访问时，旧实例卸载。

在隔离预览用 Edge 验证 Market 支付连接到商品管理、后退、前进、离开后后退。捕获了 Next.js RSC 请求，同一 Commerce 中保持原根节点，且 ready 标记没有重新写入。SSR 响应包含初始片段，刷新与新页面均读取 Market。撤回隔离环境的 Market 授权再导航时，目标页显示拒绝访问并卸载旧实例，测试结束恢复授权。Demo 的旧订单链接和无查询串列表也通过回归。

beta.11 的「宿主菜单直接调用当前导航端口」反馈由 beta.12 的共享工作区和已提交路由契约取代。样式作用域与失败视图仍是独立反馈项。
