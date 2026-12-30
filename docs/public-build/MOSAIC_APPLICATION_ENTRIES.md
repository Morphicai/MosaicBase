# Mosaic 应用入口与导航

本文描述应用入口和导航 major 2 的契约。共享 Dev 已启用导航 major 2。开发者按目标环境选中的 major 使用对应的 SDK 写法。导航 major 2 与官方命名独立切换。官方命名的 legacy 代际使用 `platform.navigation`，Mosaic 代际使用 `mosaic.navigation`。 [SDK 导航接口](../SDK.md#unified-page-navigation) · [MF 注册表](../MF_REGISTRY.md)

应用只表达要去的页面。管理员决定入口在哪里公开，基座负责把目标解析为真实地址。一个服务可以提供多个页面入口，每个页面入口保留稳定的逻辑路径。只提供 API 的应用无需申请页面。

## 开发者怎样写链接

以下示例使用已审批的入口名 `shop` 和 `blog`，实际接入时以目标环境的审批记录为准。假设同一家店同时挂在 `store.example.com/mall` 和 `shop.example.com/`，后者是首选。访客正在前者的 `/mall/products/42`。

| 意图 | major 1 | major 2 | 解析结果示例 |
| --- | --- | --- | --- |
| 返回当前店面 | `local to="/"` | `to="/"` | `https://store.example.com/mall` |
| 查看本店订单 | `local to="/orders"` | `to="/orders"` | `https://store.example.com/mall/orders` |
| 去指定店铺的首选地址 | `to="/shop/orders"` | `to="mosaic://shop/orders"` | `https://shop.example.com/orders` |
| 共享 Logo 回主站 | `to="/"` | `to="mosaic://"` | `https://www.example.com/` |
| 阅读另一应用的文章 | `to="/blog/first-article"` | `to="mosaic://blog/first-article"` | `https://blog.example.com/first-article` |

```tsx
<MosaicLink to="/orders">本店订单</MosaicLink>
<MosaicLink to="mosaic://blog/first-article">阅读文章</MosaicLink>
<MosaicLink to="mosaic://">返回主站</MosaicLink>
```

```ts
// bootstrap 是当前文档已固定的投影，跨命名回滚仍可解析
const nav = await getOfficialSdk(shell, bootstrap, "mosaic.navigation")
const [orders, home] = await nav.hrefs(["/orders", "mosaic://"])
await nav.go("/orders") // 仅浏览器执行跳转
```

`/orders` 从当前挂载根起算，与当前文档目录无关。要去别的店，使用该安装实例获批的入口名。可复用组件从宿主取得目标，避免写死某个站点的 `shop`。无需传入域名、`local`、`app` 或 `primaryRoot`。React 和普通 JS 使用同一个解析器。服务端按请求、浏览器按文档提供上下文。批量解析去重并按输入顺序返回结果，找不到目标返回 `null`，网络或响应契约错误交由调用方处理。解析失败时不输出猜测的地址。

### 协议边界

首版只定位页面。语法为 `mosaic://<入口名>/<应用内路径>`。入口名是站点内唯一的小写 slug；主站首页用 `mosaic://`（等价接受 `mosaic:///`，首版拒绝 `mosaic:///` 下的非根路径，不额外保留 `portal` 或 `host` 入口名）。入口名不参与 DNS 查询。普通 HTTPS 外链沿用外链策略。真实链接支持复制、右键新开与无脚本的服务端首屏，不依赖操作系统协议处理器。

- 只在 Mosaic 导航 API 和明确接入的编辑器解析。普通 HTML、框架链接、表单、fetch、已经解析好的菜单 href 保留原语义。禁止全局点击拦截和二次解释。
- 沿用公开链接的 `page`、`lang` 和简单片段限制。拒绝用户信息、端口、路径穿越、协议相对地址和非法编码。登录回调、支付会话、Webhook、写操作与服务调用各走原契约。
- 未来可以扩展内容引用等表达。先定义目标类型、版本、权限与解析规则，并检查已有入口名冲突。当前不预留任意命令，也不把 URI 当作授权。Markdown 和富文本按渲染链路逐项接入，禁止全局放宽协议白名单。

### V2 声明与审批

页面可以在 V2 声明中建议入口名。资源独立声明，由管理员在对应域名添加资源挂载。

```json
{
  "manifestVersion": 2,
  "appKey": "shops",
  "name": "Store",
  "entries": [
    { "id": "store", "type": "page", "entryName": "shop", "pathPattern": "/shop/*", "basePath": "/storefront" },
    { "id": "assets", "type": "asset", "pathPattern": "/_next/*", "basePath": "/_next" }
  ]
}
```

在服务管理批准页面时，确认入口名、逻辑路径和主站可见性。MCP 的 `service_approve_application` 与 `deploy_approve_application` 都接受 `pageEntries` 数组，例如 `[{ "id": "store", "name": "shop", "portalVisibility": "mapped-only", "pathMode": "internal" }]`。配置域名时，页面挂载可以指定 `entryName: "shop"`，发布版本记录对应的实际入口。资源挂载按批准的资源条目选择 `kind: "asset"` 与 `zoneKey`。不同应用可以在不同域名各自使用 `/_next/*`。

## 管理员怎样发布入口

1. 核对安装实例与页面声明。批准一个稳定入口名，将它绑定到实际 Page Zone。相同服务的两个店铺可以分别叫 `shop` 和 `enterprise-shop`。一个应用内部的 entryId 不足以唯一定位安装实例。
2. 配置主域可见性、公开挂载和首选位置。需要关闭主域直访时选 `mapped-only`。需要全站链接时为该入口批准唯一完整的首选挂载。首选配置不强制重定向旧地址。
3. 在共享菜单选择获批页面和应用内路径。具名页面也可用 `mosaic://shop/orders` 添加。保存时记录安装实例的页面 ID、`zoneKey` 和应用内路径，公开读取时解析真实链接。应用停用后，菜单保留绑定，访客暂时看不到该链接。
4. 预览首页、订单深链及静态资源的最终归属。独立审批站点身份和 API 范围。可访问页面不代表可以登录、核单或购买。

### 迁移旧菜单

1. 发布前导出 `builtin.site.navigation/_singleton` 的完整内容与 revision。核对每项原本对应的服务、页面 ID、逻辑路径、域名挂载和实际深链，保留回滚副本。
2. 升级后，只有 `zoneKey` 的旧条目留在编辑器中待核对，从公开菜单隐藏。当前目录中出现同一 key 时，仍需确认原安装实例。明确归属后，在编辑器重新选择实际页面和应用内路径。通过 MCP 可提交已审批的 `mosaic://shop/orders`，也可提交 `entry: { zoneKey, id }` 加应用内 `href: "/orders"`。后者也适用于未命名的获批页面。无法确认时，保留原项待核对或移除。
3. 读取最新 revision，按原顺序写回完整菜单，原样保留其余项目及翻译引用。发布后从主域和映射域核对首页、深链及失效项。普通字面链接维持原浏览器行为，逐项确认后再改为绑定。
4. 单独回滚导航 MF 时继续使用当前 Core。若回滚的 Core 还不支持未命名页面的入口 ID 绑定，在维护窗口配套恢复兼容菜单。先比较当前 revision 与迁移后记录的 revision，处理期间的编辑，再按部署的数据恢复流程恢复菜单记录。 [注册表回滚步骤](../MF_REGISTRY.md#navigation-major-2)

### 同一个店铺的四种路径

| 层次 | 示例 | 用途 |
| --- | --- | --- |
| 导航目标 | `mosaic://shop/orders` | 业务表达意图，入口名由目录解析到获批页面 |
| 逻辑路径 | `/shop/orders` 或迁移后的 `/_apps/commerce/demo-shop/orders` | 基座在现有页面目录内判断归属 |
| 公开地址 | `https://shop.example.com/orders` | 浏览器访问的完整 URL |
| 上游地址 | `order-service /storefront/orders` | 去掉挂载前缀后拼接服务声明的 basePath |

## 迁移与回滚

### 把主站 /shop 交接给另一应用

以下顺序适用于已登记店铺 A 迁往独立域、再由 B 接管主站 `/shop`。5.3 使用隔离夹具调用现有目录事务；部署时应通过受控目录迁移和现有域名审批执行，常规开店表单不提供旧路径强制移交。

1. **保存基线。** 记录 A 的页面记录 ID、签名 scope、目录和域配置修订、菜单 revision、站点身份和 API 授权。备份 Core 与 Commerce 数据，以及当前可回滚的镜像和静态资源。确认原路径、子域和收银台在切换前可用。
2. **清点回跳依赖。** 暂停依赖旧路径的新交易。检查 Commerce 回单模板、支付连接的恢复地址和已发给供应商的在途会话。用原地址结清或按供应商流程处理未完成付款，再撤下旧模板并核对保留的托管收银台地址。任一必要返回仍依赖 `/shop` 时延后交接。
3. **移动 A。** 仅设置 `mapped-only` 会保留旧逻辑路径的占用。把 A 的页面改到获批的 `/_apps/{appKey}/{entryKey}`，保留记录 ID 和签名 scope。显式批准静态资源，发布独立域映射和首选地址。目录迁移遇到既有身份或受影响的协议委派会返回 409。按原审批权限显式撤销或调整旧配置，再按新挂载重新审批所需授权。
4. **验证后移交。** 通过 A 的域名实测资源、登录回原页、已付订单、订阅，以及从 A 发起、经托管收银台完成的新回跳。核对菜单和具名链接仍指向 A，直访隐藏路径返回 404。确认 `/shop` 的回退演练成功后，再允许 B 接管。
5. **按当前所有者回滚。** B 接管前，确认旧根和深链仍可恢复，使用当前目录与域名修订协调恢复。B 接管后，A 的回退必须拒绝覆盖 B 的主路由或更具体的深链。恢复 A 时优先使用其独立域、已保存的挂载和兼容制品，必要时按新配置重新审批身份。A 停用、被遮蔽或无法确认目的地时，具名链接显示不可用。

隔离验收使用实际 Core、Portal、Order Service、Edge 与 Mock 支付。共享 Dev 上的店铺移交和真实支付供应商恢复流程需要在对应环境另行复验。 [Commerce 隔离验收](../../openspec/changes/archive/2026-12-31-unify-mosaic-application-entries/tasks.md#phase-53-commerce-主站路径移交隔离验收)

## 基座怎样分发

```mermaid
sequenceDiagram
    participant App as 发起链接的页面
    participant Nav as Shell 导航
    participant Core as Core 与页面目录
    participant Browser as 浏览器
    participant Portal as Portal
    participant Target as 目标应用
    App->>Nav: /orders 或 mosaic://shop/orders
    Nav->>Core: 批量解析当前挂载或指定入口
    Core->>Core: 校验归属、可见性和深链反向匹配
    Core-->>Nav: 真实 URL 或不可用
    Nav-->>App: 渲染可访问的 href
    opt 用户点击可用链接
        Browser->>Portal: 请求 Host 与公开路径
        Portal->>Core: 按已发布配置分发
        Core->>Target: 转发至目标应用的 basePath 与剩余路径
    end
```

复用 Page Zone、site-links 和域名版本。缺少可信上下文、当前入口被覆盖或映射的目标前缀发生变化时，当前应用链接解析为不可用。显式指定的普通入口仅可回退到仍归该入口的主域地址。仅映射入口不可回退。入口在生成链接与实际访问之间可能变化，请求时仍校验实时路由和权限。

- 保留 `/api/{scope}`、`/admin/{scope}`、`/internal/{scope}` 与现有协议、发现、资源和回调。统一注册、试配与实际分发规则。主域渲染器资源和映射域显式资源按各自 Host 校验。
- `/_mosaic` 继续由平台专用。新增 `/_apps/{appKey}/{entryKey}` 供平台按需生成隐藏逻辑路径，entryKey 区分安装实例。对官方与第三方实行相同的分配规则。禁止直接占用和公网直访。下划线本身没有权限含义。
- 无冲突的自然路径可继续使用。保留 `/storefront`，将逻辑入口、签名 scope、公开挂载与交易回跳分别处理。主域任意别名、替换个人页和拆分登录展示页另行评估，认证回调继续保留。

## 官方 SDK 迁移表

下表按发布方列出全部目标能力。官方身份来自可信发行记录。第三方沿用 `app.{appKey}.{capability}`。包名 `@mosaic-base/*`、服务名、权限码和 API scope 不跟随 MF 改名。

| Mosaic 发布方 | 旧 ID | Mosaic ID | 运行端 |
| --- | --- | --- | --- |
| mosaic.shell | platform.shell | mosaic.shell | Browser + Node，启动项 |
| mosaic.shell | platform.http | mosaic.http | Browser + Node |
| mosaic.shell | platform.navigation | mosaic.navigation | Browser + Node |
| mosaic.shell | platform.locale | mosaic.locale | Browser + Node |
| mosaic.shell | platform.storage | mosaic.storage | Browser |
| mosaic.auth | auth.client | mosaic.auth | Browser + Node |
| mosaic.content | site.config | mosaic.site.config | Browser + Node |
| mosaic.content | i18n.messages | mosaic.i18n | Browser + Node |
| mosaic.content | content.articles | mosaic.content.articles | Browser + Node |
| mosaic.content | content.dynamic | mosaic.content.dynamic | Browser + Node |
| mosaic.content | content.entries | mosaic.content.entries | Browser + Node |
| mosaic.commerce | commerce.buyer | mosaic.commerce.buyer | Browser |

旧发布方分别为 `platform.shell`、`platform.auth`、`platform.content` 和 `platform.commerce`。发布方与能力 ID 是独立字段。目录按运行时 MF、服务端 SDK、UI 包和开发工具分组。ESMApp 表示管理端加载方式。字典和内容模型分开。一次性购买优先 CheckoutFlow V2，订阅和在途恢复保留所需 V1。

## 统一接入与生命周期

- **固定服务和默认站点。** 工作台区分 Core、Portal、Admin 等固定服务与默认站点。默认站点提供首页、登录、个人资料和站点兜底。
- **可选应用。** Blog 用 V2 声明页面和显式资源，Commerce 用 V2 声明固定 API、权限和管理入口。Shop 与 Checkout 按实例审批，仅交易的应用可以没有页面。Notes 展示网站、API、管理入口和 SDK 发布。Commerce Mock 展示 API-only 接入及独立 MF 选择。
- **分开操作。** 页面暂停、整个接入停用、可信 ESMApp 撤销、SDK 取消选中与凭据撤销各自有生效记录。服务工作台显示实际入口、域名挂载、健康、发布和选中状态。SDK 加载尚无消费者反馈。卸载前查看直接引用与部署来源，再按现有授权处理各项配置。

[应用接入与工作台](../APPLICATIONS.md#service-catalog-writes-and-operations-reads) · [实施与验收清单](../../openspec/changes/archive/2026-12-31-unify-mosaic-application-entries/tasks.md) · [多域名最终验收报告](PORTAL_MULTI_DOMAIN_FINAL_REPORT.html)
