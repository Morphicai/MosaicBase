# gateway-runtime-hardening Specification

## Purpose
定义 Gateway 在真实运行时的边界契约：平台自身路由与业务 scope 的所有权划分与 fail-closed 规则、Admin embed 页面与其 API 的挂载一致性、Internal Plane 入口的认证前置，以及可重复的运行时可用性验收。它把在 Gateway 接入平台 API、子应用静态资源与内部调用时暴露的运行时问题固化为可验证的要求，保障登录、子应用可用性与生产安全边界。

## Requirements

### Requirement: 平台路由与业务 scope 所有权清晰

Gateway SHALL 识别平台自身 API 的一级路径并将其交给平台服务处理；平台路由不得被解释为
未知业务 scope。除平台路由和已登记 scope 外的 Gateway 前缀请求 SHALL fail-closed。

#### Scenario: 平台登录挑战接口旁路 Gateway
- **WHEN** 客户端请求 `/api/login/challenge`
- **THEN** 请求 SHALL 到达 `mosaic-core` 的登录挑战 Controller，并不得返回“Gateway 路由不可用”

#### Scenario: 未知业务 scope 拒绝
- **WHEN** 客户端请求 `/api/not-exists/test`
- **THEN** Gateway SHALL 返回 404，且不得回落到平台 UI 或其它业务服务

### Requirement: Admin embed 页面与 API 挂载一致

每个 Admin embed 服务 SHALL 明确其静态资源和 API 的本地挂载策略；服务目录的
`gatewayTargets.admin.basePath` SHALL 与目标服务本地路由一致。页面 HTML、相对 JS/CSS、
`admin-embed.js` 和代表性 Admin API SHALL 通过 `/admin/{scope}/*` 可达。

#### Scenario: 根路径 API 服务挂载 Admin 静态资源
- **WHEN** partner-service 的 Admin 入口请求 `/admin/partner/` 及其相对资源
- **THEN** 页面、静态资源和 `/admin/partner/dashboard` SHALL 均能通过 Gateway 到达目标服务

#### Scenario: Admin controller 已带本地前缀
- **WHEN** order-service 的本地 Admin API 位于 `/admin/*`
- **THEN** `/admin/order/products` SHALL 被映射到 order-service 的 `/admin/products`，页面 SHALL 正常加载

### Requirement: Internal Plane 入口先认证

生产环境的 `/internal/{scope}/*` 请求 SHALL 在 Gateway 层先通过目标 audience 匹配的
Service Token 或平台内部共享密钥；认证失败的请求 SHALL 不得到达目标服务。开发环境可以
保留 loopback 调试放行，但该例外 SHALL NOT 在生产环境生效。

#### Scenario: 生产环境无身份访问 Internal Plane
- **WHEN** 外部请求不带 Service Token 或内部共享密钥访问 `/internal/order/health`
- **THEN** Gateway SHALL 返回 403 或 404，且目标服务 SHALL 收不到该请求

#### Scenario: Service Token audience 不匹配
- **WHEN** partner-service 的 Service Token 访问 `/internal/order/health`
- **THEN** Gateway SHALL 拒绝该请求

#### Scenario: 合法 Service Token 访问 Internal Plane
- **WHEN** order-service audience 的合法 Service Token 访问 `/internal/order/health`
- **THEN** Gateway SHALL 注入签名 Internal Context 并返回目标服务的成功响应

### Requirement: 运行时可用性验证可重复

项目 SHALL 提供不修改业务数据的运行时验收方式，至少覆盖平台 API、所有已启用的页面入口、
静态资源、公开 GET、管理 GET、Internal 正负向请求、未知 scope 和服务状态。写入、支付、
导出、删除、备份下载及真实 Agent 运行 SHALL NOT 被默认 smoke 自动调用。

#### Scenario: 全量安全 GET smoke
- **WHEN** 使用本地多进程开发拓扑执行安全 GET smoke
- **THEN** 真实 Gateway/目标服务请求 SHALL 区分成功、预期的认证/数据错误和基础设施故障，
  且不得把 5xx 或 Gateway unavailable 误判为可用
