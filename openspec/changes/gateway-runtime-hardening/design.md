## Context

本变更来自 `platform-gateway-scope-routing` 完成后的真实启动和多进程 smoke，而不是设计阶段
的假设。当前 Gateway 已能按 `plane + scope` 转发业务请求，但运行时同时存在三类不同的
路径所有权：平台自身 API、子应用 Admin embed 页面/静态资源、子应用 Admin API。它们如果
只按 URL 前缀处理，会出现平台验证码被当作未知 scope、管理页 200 但 API 404，或 API 正常
但静态页 404。

此外，`/internal/{scope}/*` 的 URL 本身不是身份凭证。生产入口必须在 Gateway 层先验证
Service Token 的 audience 或平台内部共享密钥，再签发 Internal Gateway Context；目标服务
仍需按自己的 `@ServiceAuth`、`@RequireGrant` 再做业务授权。

## Goals / Non-Goals

**Goals:**

- 明确平台自有 API 与业务 scope 的路由所有权，避免 Gateway 抢占平台路由。
- 统一 Admin embed 页面、静态资源和 Admin API 的 target/basePath 契约。
- 生产 Internal Plane 在到达目标服务前完成入口身份校验。
- 用真实页面、静态资源、平台 GET、子应用 GET 和负向请求验证路由闭环。
- 保证本地启动所需的环境变量、服务身份和数据库连接方式可复现。

**Non-Goals:**

- 不接入真实微信、支付宝或其它支付渠道。
- 不实现三方源码沙箱、网络隔离或独立数据库编排。
- 不把子应用的每一条 Controller 路由登记到服务目录。
- 不自动执行订单创建、支付回调、奖励发放、上传、删除或备份下载等有副作用接口。

## Decisions

### 1. 平台路由采用显式平台命名空间旁路

Gateway 只对已注册业务 scope 或页面 scope 做转发。平台自身 API 的一级路径由平台代码
集中维护并旁路到 Nest，例如 `login`、`register`、`captcha`、`metrics-lite` 和 `m`。
未知的 `/api/{scope}/*` 仍然 fail-closed，返回 Gateway 404；不能为了兼容平台路由而把
所有未知路径放回 Nest。

备选方案是让所有未知 `/api/*` 直接交给 Nest，优点是少维护名单，缺点是失去未知 scope
的 fail-closed 语义，并可能掩盖服务停用或配置错误，因此不采用。

### 2. Admin Plane 的静态资源与 API 按服务实现选择挂载策略

Admin 外部入口始终是 `/admin/{scope}/*`，但目标服务本地实现可以不同：

- 如果 API controller 本地已经位于 `/admin/*`，target `basePath` 使用 `/admin`，例如
  order-service。
- 如果 API controller 本地位于根路径，target `basePath` 保持空值，同时把构建后的 admin
  静态目录挂载到目标根路径，例如 partner-service、marketing-service。

这样不需要为同一服务拆出一个页面 target 和一个 API target，也不要求平台维护子应用的
每条路由。数据库中的 `gatewayTargets.admin.basePath` 必须和目标服务本地实现成对变更。

### 3. Internal Plane 先入口认证，再注入签名上下文

Gateway 对 Internal 请求按以下顺序处理：

1. 解析 scope 并解析 target。
2. 生产环境验证合法 Service Token，且 token audience 必须等于目标 service key；或验证
   `OPTIMUS_INTERNAL_CALL_SECRET`。
3. 验证通过后才生成带 `plane=internal`、`scope`、`audience` 的签名上下文并转发。
4. 目标服务继续校验 Gateway Context，并在业务接口上校验 grant。

开发环境保留 loopback 调试放行，但只在 Gateway 的 development 分支生效，不能成为生产
认证方式。备选的 mTLS 暂不引入，原因是当前本地和容器开发拓扑还没有统一证书编排；共享
密钥与 Service Token 已能满足当前一方/二方场景。

### 4. 以安全 GET smoke 作为默认验收层

自动验收覆盖所有可安全读取的页面、健康检查、manifest、公开 GET、管理 GET、错误 scope
和错误 Plane。写接口、支付、文件导出、备份下载和 Agent 真实运行只保留人工或专门测试
变更，避免“验证可用性”意外改变业务数据。

## Risks / Trade-offs

- **[平台一级路由名单遗漏]** → 任何新增平台 controller 可能再次被当成业务 scope；用路由
  清单审计和平台旁路单测守住，并把平台一级路径纳入变更评审。
- **[静态目录与 API basePath 配置不一致]** → 页面或 API 其中一条 404；服务启动验收同时
  检查 HTML、相对 JS/CSS 和代表性 Admin API。
- **[共享密钥泄露]** → 生产内部入口可能被调用；密钥只经部署环境注入，Service Token
  优先用于服务调用，生产环境不允许 loopback 兜底。
- **[服务探测没有内部凭证]** → Gateway 收紧后 health/manifest 探测会全部失败；生产部署
  必须配置内部共享密钥，或后续把平台探测改为平台 Service Token。
- **[当前工作树过大且归档早于后续修复]** → OpenSpec 状态与代码状态不一致；本变更完成
  前必须补齐变更记录、显式 staging、CI 和回归证据。

## Migration Plan

1. 保留现有服务目录 scope 和 `gatewayTargets`，先执行平台路由和 Admin target 配置校验。
2. 部署 Gateway 和三个业务服务；生产环境显式注入 `OPTIMUS_INTERNAL_CALL_SECRET` 或
   使用合法 Service Token。
3. 依次运行平台 GET、子应用页面/静态资源、Admin API、Internal 正负向 smoke。
4. 失败时先回滚 Gateway runtime hardening 代码和配置版本；业务服务数据库不需要回滚。
5. 验证通过后提交代码、SQL、OpenSpec 与路线图，再进入下一项业务基础能力变更。

## Open Questions

- 是否在下一阶段把平台 ServiceProbe 从共享密钥迁移为 `optimus-api` 自身 Service Token；
  当前共享密钥已满足生产部署，暂不阻塞本变更。
- 是否把平台一级路由名单进一步从 Gateway 源码抽到平台声明包；当前先保持单点清晰，
  避免为了少量平台路由引入新的发布依赖。
