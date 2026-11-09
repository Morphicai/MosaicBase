## Why

真实启动和全量只读 smoke 发现，Gateway 变更在接入平台自身 API、管理 embed 静态资源与
Internal Plane 入口时存在运行时边界问题：平台验证码/登录路由可能被误判为业务 scope，
不同子应用的静态页面与本地 API 挂载方式不一致，且 Internal Plane 不能只依赖 URL 前缀。
这些问题会直接影响登录、子应用可用性和生产安全边界，需要在进入营销活动开发前固化为可验证
的契约。

## What Changes

- **BREAKING** 明确平台自有 API 的路由所有权，平台路由不得进入子应用 Gateway scope 解析。
- 固化 Admin embed 页面与子应用本地 API 共用 Admin Plane 时的静态资源挂载和 target basePath 规则。
- **BREAKING** 生产环境的 `/internal/{scope}/*` 必须先通过合法 Service Token 或内部共享密钥，
  未认证请求不得到达目标服务。
- 增加平台、子应用、Zone、Admin、Internal 的只读端到端 smoke 清单，并区分预期的 401/403/404
  与真正的 Gateway/上游故障。
- 修正演示子应用的 Gateway API 路径，补齐本地多进程启动所需的环境变量说明。

## Capabilities

### New Capabilities

- `gateway-runtime-hardening`: Gateway 运行时边界、平台路由旁路、Admin embed 资源挂载、Internal
  Plane 入口认证和端到端可用性验证。

### Modified Capabilities

- `gateway-scope-routing`: 增加平台自有路由旁路和 Internal Plane 入口身份校验要求。
- `gateway-topology`: 明确 Admin embed 静态资源与本地 API 的 target/basePath 组合规则。
- `gateway-service-communication`: 明确服务调用进入 Gateway 前必须通过 Service Token 或内部共享密钥。
- `admin-embed-protocol`: 固化通过 Gateway 加载 embed 页面及其相对静态资源的运行时契约。

## Impact

- `packages/optimus-api` Gateway、ServiceOps、ServiceToken 集成和路由单元测试。
- `packages/order-service`、`packages/marketing-service`（实施期还包括 `partner-service`，
  已随 release 删减移除）的静态资源挂载和服务启动配置。
- 当前接入示例为 `examples/mosaic-service`；旧演示活动已退役。
- 服务注册表中的 `gatewayTargets` 配置及其 SQL 初始化/迁移文件。
- 后续营销活动、订单服务正式收口和 CI 验收流程；不包含真实支付渠道接入或三方沙箱。
