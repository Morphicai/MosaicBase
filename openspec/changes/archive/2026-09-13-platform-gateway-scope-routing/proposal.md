## Why

当前 C 端、管理端和 Zone 请求分别由 `optimus-next`、Caddy 和子服务自行转发，业务服务仍可能被直接访问；服务目录使用服务级前缀，无法形成统一且简单的业务 scope 入口。现在需要把入口收敛到 `optimus-api`，但不把权限引擎和业务逻辑重复搬进 Gateway。

## What Changes

- 在 `optimus-api` 内增加统一 Gateway 模块，先以同一进程承载平台 API 和 Gateway，未来可独立拆进程。
- 平台为业务域分配唯一 `scope`，并按 Public 页面、Public API、Admin、Internal Plane 绑定目标应用；Gateway 按 scope 通配转发，不要求平台逐条维护业务路由。
- 子应用继续通过 Controller 与现有认证/权限装饰器声明本地路由；v1 统一使用带参数的 `@AllowAnonymous("external"|"internal")` 表达两类匿名语义。
- 区分 external anonymous、internal anonymous、client、admin、service 五种访问模式。
- Manifest 改为自动生成的应用能力摘要，不手工列出全部业务路由；权限目录由代码声明派生，Gateway 不依赖完整路由清单。
- 所有 Admin、Public、Internal 流量统一经过 Gateway，业务服务端口不再作为公网入口。
- 服务间调用经过 Internal Plane 和统一 Service Client；不允许业务服务直连其它服务或平台数据库。
- 统一注入 requestId/traceId，规范 Gateway 访问日志、安全审计、业务事件和错误响应。
- Gateway 只负责入口、身份类型、scope 路由和基础流控；具体权限、数据范围和业务规则仍由目标服务负责。
- **BREAKING**：外部调用不再直接使用业务服务源地址；原有直接暴露的服务端口和各自代理规则需要迁移。

## Capabilities

### New Capabilities

- `gateway-scope-routing`: scope 分配、三种 Gateway Plane、通配路由和服务端口隔离。
- `gateway-route-declaration`: 基于 Controller/装饰器的路由语义发现，以及自动生成 Manifest 能力摘要。
- `gateway-service-communication`: Internal Plane、服务身份、统一 Service Client 和服务间调用边界。
- `gateway-observability`: requestId/traceId、统一错误、访问日志和跨服务审计链路。

### Modified Capabilities

- `gateway-topology`: 增加服务 scope 和 Gateway 目标绑定，所有 Admin、Public、Internal 流量统一经过 Gateway，不再由 `optimus-next`、Caddy 或子服务分别维护入口。
- `subapp-manifest`: Manifest 只作为应用能力和权限摘要，业务路由由代码路由和装饰器决定，不要求逐条列出。
- `service-identity-auth`: 内部调用身份必须绑定调用服务自身，不能通过共享主密钥或任意 serviceKey 冒充其它服务。
- `admin-embed-protocol`: 管理端子应用请求统一走 Admin Plane；现有嵌入协议继续作为承载协议使用。

## Impact

- `packages/optimus-api`：新增 Gateway 模块、scope 路由、访问模式和内部调用入口。
- `packages/optimus-next`、`Caddyfile`、Zone 和各业务服务：移除直接业务代理/公网直连，改走 Gateway。
- `packages/permission` 与现有 `@Perm`、`@PermResource`、`@ClientUserAuth`、`@AllowAnonymous`、`@RequireGrant`：复用并补充匿名访问语义，不复制权限判定。
- `op_sys_service_registry`：增加 scope/目标绑定及配置版本相关字段或视图。
- `@optimus/server-sdk`：补充统一服务调用能力；修正服务身份只能代表自身的密钥边界。
