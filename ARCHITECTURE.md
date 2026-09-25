# Optimus CMS 架构

> 最后更新：2026-09-25。本文是当前已实现架构的文字权威入口；可视化拓扑见
> [`docs/ARCHITECTURE.html`](docs/ARCHITECTURE.html)。具体实施进度以 `openspec list` 为准。

竞品与外部架构参考记录见 `docs/COMPETITOR_REFERENCE_RESEARCH.md`。外部产品只作为分层
参考或 Provider 候选，不改变本文定义的 Gateway、Manifest、Permission 和数据边界。

## 1. 总体拓扑

```text
                         ┌────────────── 浏览器 ──────────────┐
                         │                                    │
                C 端页面/API                             B 端管理后台
                         │                                    │
                         ▼                                    ▼
              ┌───────────────────┐                 ┌───────────────────┐
              │ optimus-next L0   │                 │ Caddy + optimus-ui │
              │ 页面渲染/Zone      │                 │ 管理壳/菜单/按钮    │
              └─────────┬─────────┘                 └─────────┬─────────┘
                        │ /api/*、/scope/*                    │ /admin/*、/api/*
                        └────────────────┬───────────────────┘
                                         ▼
                         ┌──────────────────────────────────┐
                         │ optimus-api L1                    │
                         │ Gateway + 平台能力模块             │
                         │ scope/target、C端 Auth、权限、日志 │
                         └───────┬───────────────┬────────────┘
                                 │               │
                   Public/Admin/Internal       │ 平台能力
                                 │               ▼
              ┌──────────────────▼───┐   ┌─────────────────────┐
              │ L2 业务服务            │   │ 平台数据库/存储/日志  │
              │ order / marketing /   │   │ L1 事实源             │
              │ partner / future app  │   └─────────────────────┘
              └──────────┬───────────┘
                         │ 仅经 Internal Plane + Service Client
                         ▼
              ┌───────────────────────┐
              │ 其它 L2 服务或平台能力  │
              └───────────────────────┘

  业务服务端口只在内部网络可达；浏览器、Next、服务间调用都不能把业务 host/port 当入口。
```

## 2. 每一层做什么、依赖什么

### L0：接入与渲染层

成员：`optimus-next`、`optimus-ui`、Zone 应用、iframe/Wujie/native 容器。

职责：页面渲染、微前端挂载、用户体验层的菜单/按钮显隐、请求转发到 Gateway。
L0 不保存业务事实、不判定业务权限、不选择业务服务 host/port。

依赖 L1：

- `optimus-next` 使用 Gateway URL；Zone 路由目录只返回 `key/pathPrefix`，不返回内部地址。
- `optimus-ui` 使用服务目录生成管理菜单；菜单和按钮显隐只是体验优化。
- 登录态通过现有 httpOnly cookie/管理 token 传递，L0 不重新实现认证。

不依赖 L2 的编译期代码。新增 L2 服务只需要平台登记 scope/target，L0 不需要逐条登记业务路由。

### L1：平台基础能力层

核心成员：`optimus-api`（平台 Controller + `GatewayModule`）、服务目录、用户/角色/权限、
认证自省、日志/错误、存储与通用 SDK。

职责：维护服务目录事实源；解析 `plane + scope + localPath`；识别五类入口；签发/验证身份；
注入 Gateway context；输出 requestId/traceparent、访问日志、安全审计和 Gateway 错误。

L1 不注入 order/marketing/partner 的 Entity，不在 Gateway 内复制 CASL 或业务数据范围判断。
L1 可以知道“哪个 scope 指向哪个服务”，但不知道 `/list` 是否是有效业务路由。

### L2：业务领域服务层

成员：`order-service`、`marketing-service`、`partner-service`，以及未来的一方/二方/三方应用。

职责：用 Nest Controller 声明本地路由；用 `@Perm`/`@PermResource` 声明 Admin 权限；用
`@ClientUserAuth` 声明 C 端用户认证；用 `@ServiceAuth` + `@RequireGrant` 声明服务间调用；
在自己的数据库和领域模型内判断数据范围、幂等、业务规则和账务事实。

依赖 L1 的 SDK/协议，不直接连接其它业务数据库，不直接访问其它服务端口，不裸写
`/auth/introspect`。

## 3. Gateway 路由契约

平台为业务域分配全局唯一的 `scope`。子应用只写自己的本地 Controller 路径，Gateway 不要求
平台逐条登记这些路径。

| 外部入口 | 目标解析 | 示例 | 目标服务收到的路径 |
|---|---|---|---|
| Public Page | `page + scope` | `/marketing/invite` | `/invite` 或 `basePath + /invite` |
| Public API | `publicApi + scope` | `/api/order/list` | `/list` |
| Admin | `admin + scope` | `/admin/order/products` | `/admin/products` |
| Internal | `internal + scope` | `/internal/order/health` | `/health` |

一个 scope 可以让页面和 API 指向不同 target，例如 `marketing-zone` 与 `marketing-service`；
每个 `plane + scope` 最多一个 target。未知 localPath 交给目标服务返回 404，绝不回落到其它服务。

服务目录中与 Gateway 相关的字段：

- `scope`：平台分配的业务域，唯一；空值表示暂未接入 Gateway。
- `gateway_targets`：`page/publicApi/admin/internal -> {serviceKey, basePath}`。
- `gateway_config_version`：每次 scope/target 变化递增。
- `gateway_config_revision`：当前配置指纹。
- `gateway_config_previous`：最近一次平台配置，回滚必须调用受保护的 rollback 接口。

旧 `api_path_prefixes` 仅保留为历史迁移列，运行时不再读取；业务路由的事实来源是代码 Controller。

## 4. 认证与权限边界

### C 端认证（当前实现）

`optimus-api` 内的 C 端 Auth 控制面维护 `default-client` Realm、Connection、外部身份
目录和可撤销平台 session。浏览器与 L2 服务只消费平台 Cookie/session，绝不消费或存储
Auth0/Supabase token。Auth0 走平台发起的 Authorization Code + PKCE 重定向；Supabase
可由宿主 SDK 先登录后将短期 JWT 交换为平台 session；`username-password` 是可选内置
Connection。完整数据流、信任边界和当前收敛对象见
[`docs/AUTH_ARCHITECTURE.html`](docs/AUTH_ARCHITECTURE.html)；详细配置、生命周期和扩展边界见
[`docs/AUTH_ARCHITECTURE.md`](docs/AUTH_ARCHITECTURE.md)。

外部身份以 `identityDomainId + connectionId + issuer + subject` 唯一映射内部 `ClientUser`；
不按 email 自动合并。外部 email/nickname 只保存在身份 profile snapshot，当前不自动回填
全局唯一的 `ClientUser.email/username`。

| 入口声明 | 身份 | Gateway 可做什么 | 目标服务还必须做什么 |
|---|---|---|---|
| `@AllowAnonymous("external")` | 外部匿名 | 只允许 Public Page/Public API | 限流、输入校验、响应白名单 |
| `@AllowAnonymous("internal")` | 内部匿名 | 只允许 Internal Plane/内部调用 | 校验签名 context；仅用于 health/metrics/manifest/发现 |
| `@ClientUserAuth()` | C 端用户 | 只允许 Public Plane | 校验 user token、用户自己的数据范围 |
| `@Perm`/`@PermResource` | 管理用户 | 只允许 Admin Plane | 按具体三段权限码和业务数据范围校验 |
| `@ServiceAuth()` + `@RequireGrant` | 服务身份 | 只允许 Internal Plane | 校验 service token 的 audience 和目标 grant |

Gateway 只做入口身份类型和 scope 路由，不替代 L2 的细粒度授权。菜单/按钮隐藏不能替代后端
Guard；直接访问一个隐藏 URL 仍然必须得到 403。

Gateway 生成并签名 `plane/scope/audience/requestId/traceparent` context。目标服务只信任有效签名，
不信任客户端伪造的同名 Header。服务 token 绑定 `iss/sub/aud/iat/exp/jti`：服务只能使用自身
固定 `serviceKey` 和专属派生密钥，不能通过参数把自己变成另一个服务。

## 5. Manifest 与路由声明

```ts
@Controller()
export class OrderController {
  @Get("list")
  @ClientUserAuth()
  list() {}
}
```

Manifest 是版本化的应用能力摘要，包含应用名称、版本、健康检查、管理入口和权限目录，
不列出每一个 `/list`、`/create-order`。平台主动从固定路径拉取 Manifest，记录版本、指纹、
失败状态和历史；Manifest 不能改变平台裁决的 `key/scope/target/enabled/trustLevel/grants`。

权限目录由代码中的 `@Perm`/`@PermResource` 与应用声明自动对账。开发者不需要维护第二份完整
路由/权限表；CI 发现声明和生成结果不一致时失败。

## 6. 服务间调用

```ts
await serviceClient.call({
  targetServiceKey: "points-service",
  scope: "points",
  path: "/grant",
  method: "POST",
  body: { uid, amount },
  idempotencyKey: rewardEventId,
});
```

Service Client 实际请求 `/internal/points/grant`，负责 token audience、超时、requestId、
traceparent、错误归一和幂等键。非幂等写请求不得自动重试。服务只拿自己的派生密钥，平台主密钥
只留在 L1；目标服务再根据 grant 决定是否允许该调用。

## 7. 生产部署不变量

1. Caddy 只把管理站和 `/api/*`、`/admin/*` 送到 `optimus-api`，不建立业务服务直连站点。
2. `optimus-next` 只把 API/Zone 请求送到 Gateway；不向浏览器返回业务 target 地址。
3. L2 服务端口不映射到公网；即便端口意外可达，生产 boundary 也拒绝没有有效 Gateway context 的请求。
4. 停用一个服务会让它的整个 scope 停止转发，不能回落到另一个服务。
5. 所有服务用结构化 stdout 日志；token、密码、完整请求体和敏感用户字段默认脱敏。

## 8. 依赖关系总表

| 调用方 | 允许依赖 | 禁止依赖 |
|---|---|---|
| L0 | L1 Gateway/目录/认证/权限协议 | L2 host/port、L2 Entity、业务授权判定 |
| L1 Gateway | L1 服务目录和通用组件 | L2 Entity、L2 业务规则、完整业务路由表 |
| L2 → L1 | `@optimus/server-sdk`、`@optimus/platform-client`、Internal Plane | 裸 HTTP 自省、平台主密钥 |
| L2 → L2 | Service Client、Internal Plane、领域事件 | 直连端口、直连数据库、跨域 SQL JOIN |

## 9. 当前实现边界

本变更已实现 Gateway Module、scope target、四类入口、匿名分级、Service Client、服务端口生产
边界、Next/Caddy/Embed 入口收敛以及订单/合伙人/营销的真实多进程路由验证。独立 Gateway 进程、
mTLS/非对称 context、集中式日志库和第三方源码沙箱属于后续演进，不改变本路由契约。
