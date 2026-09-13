## Context

当前架构已经有 L0 接入层、L1 平台能力和 L2 业务服务，也已经具备服务目录、Manifest、三段权限码、Admin/Client/Anonymous/Service 鉴权装饰器。但实际入口仍然分散：`optimus-next` 根据 `apiPathPrefixes` 代理 C 端 API，Caddy 直接暴露 embed 服务，业务服务保留可直连端口，服务间调用也没有统一的内部入口。

本变更采用最小调整：不新起一个复杂 Gateway 服务，不把 CASL 或业务权限复制到 Gateway，不要求平台逐条登记路由。`optimus-api` 先增加 Gateway Module，与现有平台 API 同进程运行；代码边界和请求契约按未来可独立抽取的方式设计。

## Goals / Non-Goals

**Goals:**

- 为每个业务域分配唯一 `scope`，按入口 Plane 绑定目标应用，用 scope 作为 Gateway 的业务路由前缀。
- 子应用只维护本地 Controller 路由和认证/权限装饰器，自动形成外部路由。
- 统一 Admin、Public、Internal 三个入口，并区分 external anonymous 与 internal anonymous；Public Plane 同时承载 `/{scope}/*` 页面和 `/api/{scope}/*` API。
- 业务服务端口只允许内部网络访问，浏览器和服务间请求都必须经过 Gateway。
- 复用现有权限守卫：Gateway 只识别身份类型和路由入口，具体权限与数据范围由目标服务负责。
- Manifest 自动生成应用能力和权限摘要，不把完整业务路由作为人工维护事实源。
- 为服务间调用提供统一入口、调用方身份、幂等、超时、追踪和错误契约。
- 让现有 Admin embed、C 端 Zone 和未来 Wujie/native 容器都使用同一套 Gateway 地址规则。

**Non-Goals:**

- 本变更不实现订单、营销、积分或支付业务逻辑。
- 本变更不在 Gateway 内实现 CASL、角色权限和业务数据范围判断。
- 本变更不要求平台管理员逐条审批或维护业务路由。
- 本变更不要求 Manifest 手工列出所有本地路由。
- 本变更不立即抽取独立 `optimus-gateway` 进程；独立抽取作为未来扩展路径。
- 本变更不解决第三方源码审计、构建沙箱和运行时隔离的完整方案。

## Decisions

### 1. `optimus-api` 先承载 Gateway Module

当前 `optimus-api` 已经是认证、权限、服务目录和 Manifest 的平台控制面，并且已有 Express Proxy 能力。将 Gateway 作为独立 Module 放入同一进程，可以复用现有身份和目录能力，避免现在同时维护两套认证、权限和配置系统。

Module 必须保持无业务依赖：Gateway 只读取 scope/target 配置和请求策略，不能注入 order、marketing 等 L2 entity。未来需要独立扩缩容时，将该 Module 抽为 `optimus-gateway` 进程，而不修改子应用路由契约。

### 2. Gateway 使用 scope 通配转发

平台为业务域登记唯一 scope，并为每个入口 Plane 绑定目标应用，例如：

```text
order-service -> order
marketing-service / marketing-zone -> marketing
```

v1 中 scope 全局唯一；每个 `plane + scope` 最多绑定一个 target。一个业务域可以让页面和 API 指向不同应用（例如 `marketing-zone` 与 `marketing-service`），但不引入逐路由 target 配置。未来确有需要时再支持更复杂的多版本路由。

子应用只声明相对路径：

```text
/list
/create-order
```

Gateway 生成三类通配入口：

```text
/api/order/*       -> order-service/*
/admin/order/*     -> order-service/*
/internal/order/*  -> order-service/*
```

Public 页面使用同一 scope 的无 `/api` 前缀，页面和 API 可以绑定不同 target：

```text
/marketing/*       -> marketing-zone/*
/api/marketing/*   -> marketing-service/*
```

Gateway 不需要知道 `/list` 是否存在；前缀去除后由目标服务自己的 Router 返回 404。路由冲突只按 `plane + scope + method + localPath` 处理，scope 本身必须全局唯一。

### 3. 路由语义来自现有装饰器

不新增平台路由后台。v1 只使用一个带参数的匿名装饰器，避免同时维护两套语法：

| 代码声明 | 访问模式 |
|---|---|
| `@AllowAnonymous("external")` | External Anonymous |
| `@AllowAnonymous("internal")` | Internal Anonymous |
| `@ClientUserAuth()` | Client |
| `@Perm()` / `@PermResource()` | Admin |
| `@ServiceAuth()` / `@RequireGrant()` | Service |

缺少明确认证语义的业务接口由构建检查或启动检查发现并拒绝。路由真实权限仍由目标服务自己的 Guard 执行。

### 4. Manifest 是自动生成摘要，不是完整路由表

子应用使用 Controller 元数据、认证装饰器和权限装饰器生成 Manifest。Manifest 只包含应用名称、版本、健康检查、管理入口和权限目录等信息；不要求维护全部 `/list`、`/create-order` 路由。

Gateway 的实际转发只依赖平台目录中的 `serviceKey -> scope -> target`，不依赖 Manifest 中是否列出某一个本地路由。

### 5. 匿名分为外部和内部

External Anonymous 可以从公网进入，只表示没有最终用户身份，仍然必须经过 Public Plane 的限流、输入校验和响应白名单。

Internal Anonymous 不要求用户 token，但只能从 Internal Plane 进入，并要求 Gateway/内网/mTLS 或等价的内部边界。Gateway 还必须向上游注入经过签名的 `plane=internal` context，目标服务据此拒绝从 Public Plane 进入的同一路径。它只用于 health、metrics、manifest、路由发现等基础设施接口；业务操作不得使用 Internal Anonymous，必须使用 Service 身份。

### 6. Gateway 不复制细粒度权限

Gateway 只做：入口选择、身份类型、scope 转发、服务启停、基础限流、超时、请求追踪和统一错误包装。

Admin 权限码、业务数据范围和业务规则仍在目标服务执行。例如 Gateway 只确认请求来自 Admin Plane，`order-service` 再判断 `order-service:order:write`。

### 7. 服务间调用经过 Internal Plane

服务使用统一 Service Client 按 `target service + route` 调用 Internal Plane，不直接使用其他服务的 host/port。Service Client 负责服务身份、目标 audience、超时、重试、幂等键、trace context 和调用错误。

平台只持有服务身份主密钥；每个业务服务部署时只获得自己的派生密钥和固定 serviceKey。Service Client 的 `getServiceToken()` 不接受任意 serviceKey 参数，token 必须包含并校验 `iss`、`sub`、`aud`、`iat`、`exp` 和 `jti`。目标服务仍需执行 `@ServiceAuth`/`@RequireGrant`，Gateway 的调用方校验不是唯一防线。

`@ServiceAuth` 只证明调用方是一个合法服务；涉及业务写入或敏感读取的 Internal 路由还必须使用 `@RequireGrant` 或等价的目标调用方策略。v1 不为每条路由增加后台配置，调用能力仍由代码声明、服务目录 grants 和目标服务 Guard 共同决定。

### 8. 统一请求上下文和日志

Gateway 为每次请求生成或透传 `requestId`，并透传 W3C `traceparent`。v1 要求各服务输出结构化日志到 stdout，并使用统一字段；日志采集、集中存储和告警由部署环境负责，不为此新增平台日志数据库。日志分为 Gateway access log、安全审计、业务事件和 metrics，不记录 token、密码和默认完整请求体。

错误响应统一包含可对外暴露的错误码和 `requestId`；堆栈、上游地址和敏感上下文只进入内部日志。

### 9. 微前端只消费统一入口

iframe、Wujie 和未来 native module 都不是安全边界。管理子应用的 API 统一使用 Admin Plane 地址，C 端 Zone 统一使用 Public Plane 地址。容器实现由 `MicroAppHost` adapter 决定，不影响 Gateway scope 规则。

## Risks / Trade-offs

- **Gateway 与平台 API 同进程** → 初期无法独立扩缩容；通过 Module 边界和无业务依赖保留未来抽取路径。
- **Gateway 不读取完整路由清单** → 不能在边缘层逐条判断路由是否存在；由 scope 通配转发、目标服务 Router 和装饰器鉴权共同保证，未命中目标路由返回 404。
- **子应用可自主公开路由** → `@AllowAnonymous("external")` 必须进入代码评审和 CI 检查；敏感业务操作不得使用匿名装饰器。
- **Internal Anonymous 被误用** → 仅允许基础设施接口，业务 Controller 缺少 Service 身份时由规则检查提示或拒绝。
- **原有服务直连入口迁移** → 需要先切换 Gateway，再关闭公网端口；保留短期内部回滚开关，但不保留公网绕过入口。
- **服务身份密钥泄露** → 使用每服务独立密钥/非对称密钥、audience 校验和短期 token，不能把共享主密钥发给所有业务服务。
- **跨服务重试导致重复写入** → 非幂等写请求不自动重试，统一要求业务幂等键和服务端唯一约束。

## Migration Plan

1. 为服务目录增加唯一 scope 和目标服务绑定，校验保留 scope、冲突和启停行为。
2. 在 `optimus-api` 增加 Gateway Module，先支持 `/api/{scope}/*`、`/admin/{scope}/*`、`/internal/{scope}/*` 三类通配转发。
3. 扩展匿名装饰器语义，区分 external anonymous 与 internal anonymous；补充缺少认证声明的 CI/启动检查。
4. 将现有 `optimus-next` API proxy、Zone rewrite 和 Caddy embed 转发逐步改为 Gateway 入口；业务服务端口只保留内部可达。
5. 将 Manifest 改为代码扫描生成的应用/权限摘要，移除完整业务路由的手工维护要求。
6. 实现 Service Client 和 Internal Plane，迁移一个跨服务调用作为样板，再迁移营销和订单调用。
7. 接入统一 requestId、trace、错误格式和 Gateway access log，保留业务服务自己的领域事件。
8. 使用邀请奖励积分案例验收：C 端 Zone、营销规则、服务间调用、积分发放、幂等、审计和对账。
9. 当公网流量、第三方隔离或独立扩缩容成为实际需求时，再把 Gateway Module 抽为独立进程。

回滚策略：Gateway 路由策略按版本发布；单个 scope 可停用或回滚到上一个 target。禁止通过恢复业务服务公网端口作为常规回滚方式。

## Open Questions

无。Gateway 初期实现形态、scope 路由、装饰器来源、匿名分类、权限归属和 Manifest 职责已经确定；具体底层 Proxy 库可以在实现阶段按现有依赖选择，不改变上述契约。
