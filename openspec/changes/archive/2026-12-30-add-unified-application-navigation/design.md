## Context

Core 已有 Page Zone、主域目录、域版本和 links 正反向校验。mapped-only 当前同时禁止主域分发和全站首选，Shell 各实例缺少统一的寻址接口。

## Goals / Non-Goals

- 子应用声明稳定路径，管理员独立决定发布地址、主域可见性和菜单。开发者不持有目标域名。
- 沿用 Page Zone、现有订阅式能力注册和 SSR。排除 DNS、身份授权变更、租户级首选、回调改写、全量浏览器路由表和全局重定向。

## Decisions

1. 从同一注册表分别派生逻辑目录和主域目录，主域继续过滤 mapped-only。仅明确的完整首选允许全站访问仅映射域入口，未选中时禁止盲选域名。下划线不是可见性标记。逻辑归属须先于首选与回退计算，绑定入口不能漂移。
2. 服务端使用同一导航客户端，浏览器通过 Shell 加载。local 输入是应用相对路径，宿主提供当前逻辑根及挂载，复用既有当前挂载校验。保留已解析菜单和外链。相同上下文内合并批次，不跨请求永久缓存。
3. SDK 处理 href、hrefs、go，React 组件提供声明式 to/local。普通点击使用已解析的 href。业务仍负责具体对象是否存在和用户权限。

```mermaid
sequenceDiagram
  participant A as Blog
  participant S as Shell / SSR
  participant C as Core
  participant G as Gateway
  A->>S: /shop/orders
  S->>C: 批量解析逻辑路径
  C->>C: 匹配入口、选择首选、复核深链
  C-->>A: 经 Shell 返回 https://shop.example.com/orders
  A->>G: 用户点击真实链接
  G->>G: 按当前已发布配置分发到 /storefront/orders
```

## Risks / Trade-offs

- 首选被撤销或路径被覆盖时，独立域入口不可达。管理员先发布并验证入口，再绑定菜单。撤销首选可恢复原隔离策略。
- 每个批次仍有网络开销。先验证合批和失败处理，不引入另一套路由匹配。页面已渲染后配置可能变化，Gateway 仍按请求时配置裁决。
- 先发布 Shell 产物和能力配置再接入消费端。回退时先移除消费绑定，保留原公开链接接口。

## 接入与验收

| 角色 | 操作 | 可观察结果 |
| --- | --- | --- |
| 页面开发者 | 声明 `/shop/*`，为仅内部使用的逻辑路径也可声明 `/_shop/*` | 不需要知道部署域名。下划线不会自动开放或关闭入口 |
| 调用方 | 使用 `navigation.href('/shop/orders')` 或 `<MosaicLink to="/shop/orders" />` | 得到首选域上的真实地址。声明为 `/_shop/*` 时须使用 `/_shop/orders` |
| 宿主 | 从可信 Gateway 请求提取映射域的 origin、prefix、original。主域使用入口的 primaryRoot | `local` 只在本次挂载内解析，缺少上下文时返回 null |
| 管理员 | 批准 Page Zone，选择主站可见性，在一个完整挂载上勾选首选，按需显式绑定菜单 | 同一配置可分别检查主域可见性、逻辑寻址和菜单展示 |
| 平台运维 | 在 Core 导入官方产物后选择新版 platform.shell，检查两端注册表并刷新 SSR 宿主，再升级消费端 | 既有环境保留手动选中版本，不依赖自动切换 |

全站 `/` 表示主站，`local /` 表示当前应用。映射域如需浏览器端查询须允许 site 能力，Shell 注册表需 assets 能力。公开查询只接收 page 和 lang。Shop 在完成同源解析后追加业务查询，付款本身不依赖导航成功。Node 侧 go 返回 false。

深链覆盖、跨域迁移、独立域停用、带下划线入口与上游验证由 Gateway HTTP 集成用例覆盖。菜单发布和撤回由 SQLite 服务测试覆盖。Shell 同批去重与异常输入由 Node 测试覆盖。服务端渲染与非根挂载由 site-kit 测试覆盖。Shop 浏览器测试加载真实 MF，使用本地接口夹具模拟映射。共享 Dev 需在选定新版 Shell 后另行验证。
