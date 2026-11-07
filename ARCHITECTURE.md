# Mosaic Base 架构

> 最后更新：2026-11-07。本文是当前已实现架构的文字入口；可视化拓扑见
> [`docs/ARCHITECTURE.html`](docs/ARCHITECTURE.html)。具体实施进度以 `openspec list` 为准。
> 英文读者可先读 [README](README.md) 与[术语表](docs/GLOSSARY.md)。

Mosaic Shell是独立MF提供者与组装者，基础http/storage可选，应用按能力名称取得所选领域SDK。参考站点在`packages/mosaic-site`，Portal在`packages/optimus-next`且仅负责服务端接入；管理端维护MF模块和每个应用的browser/Node映射。设计边界见[无头基座设计](openspec/changes/archive/2026-10-17-headless-capability-foundation/design.md)，当前接入见[应用指南](docs/APPLICATIONS.md)。

竞品与外部架构参考记录见 `docs/history/research/COMPETITOR_REFERENCE_RESEARCH.md`。外部产品只作为分层
参考或 Provider 候选，不改变本文定义的 Gateway、Manifest、Permission 和数据边界。

## 1. 总体拓扑

```text
                         ┌────────────── 浏览器 ──────────────┐
                         │                                    │
                C 端页面/API                             B 端管理后台
                         │                                    │
                         ▼                                    ▼
              ┌───────────────────┐                 ┌───────────────────┐
              │ Portal + site L0  │                 │ mosaic-admin L0   │
              │ 服务端入口 + 应用SSR │                 │ 管理页面/BFF       │
              └─────────┬─────────┘                 └─────────┬─────────┘
                        │ /api/*、/scope/*                    │ BFF → /admin/*、/api/*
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
              │ Notes / 独立应用参考   │   │ L1 事实源             │
              │ 或已登记的业务服务     │   └─────────────────────┘
              └──────────┬───────────┘
                         │ 仅经 Internal Plane + Service Client
                         ▼
              ┌───────────────────────┐
              │ 其它 L2 服务或平台能力  │
              └───────────────────────┘

  业务服务端口只在内部网络可达；浏览器、Next、服务间调用都不能把业务 host/port 当入口。
```

默认CMS组合为Core、Portal与mosaic-admin，数据库/认证状态/媒体使用持久化卷；Redis可选；业务服务是按需运行的独立进程。旧`optimus-ui`与Caddy部署形态仍有历史/开发用途，不是当前默认后台。文中order/marketing/partner等调用示例描述接入协议，不表示这些延期业务已默认开放。公开文档与包入口见[SDK指南](docs/SDK.md)。

## 2. 每一层做什么、依赖什么

开发调用入口 [`@mosaic-base/cli`](packages/optimus-cli/README.md) 位于 `packages/optimus-cli`，以
一个 Node ESM 包提供通用 Gateway API 命令和 Auth 便捷模块。开发 Agent → CLI → 当前 dev
Gateway → 平台／业务服务；CLI 不导入业务 Entity，不绕过 Guard，也不直接访问业务端口。
同一 target/origin 下各 actor 的短期 Cookie／Bearer 会话独立保存在本机私有文件，报告输出
实际 HTTP、业务 code、requestId 和脱敏 data。调用的选择与业务结果判定由 Agent 完成，
CLI 不创建环境、不编排固定验收场景、不接入 CI。设计边界见
[`docs/history/cli/OPTIMUS_CLI_DESIGN.md`](docs/history/cli/OPTIMUS_CLI_DESIGN.md)。

CLI 的 JSON 请求模板在进程内解析环境变量引用，凭据不写进模板；Google 的 Plan/Apply
通过现有控制面 API 完成。真实 OAuth 授权在浏览器完成后，`session import-browser`
从本机普通 Chrome 的当前 Gateway 读取平台 Cookie，再请求平台 session 核实后保存到 actor。
浏览器 Cookie 不是 CLI 的身份裁决依据；失败的导入不覆盖既有 actor，CLI 不接收 Google
站点的 Cookie。配置到可用的操作链见
[`packages/optimus-cli/GOOGLE_SETUP.md`](packages/optimus-cli/GOOGLE_SETUP.md)。

### L0：接入与渲染层

成员：`mosaic-site`（独立参考站点）、`shell`（无头 MF 宿主）、`optimus-next`（仅服务端 Portal）、`mosaic-admin`、Zone应用与受控管理iframe；旧`optimus-ui`保留未覆盖的历史业务。module/Wujie/native等运行形态按各自变更交付，不因存在协议而视为已实现。

职责：应用维护页面/SSR与交互；Shell通过当前映射加载MF并注入请求/存储上下文；Portal代理同源API和Zone，管理端BFF约束管理调用。用户体验层的菜单/按钮显隐不承担授权。
L0 不保存业务事实、不判定业务权限、不选择业务服务 host/port。

依赖 L1：

- `optimus-next` 只提供 API/Zone/Cookie 与 renderer 接入；`mosaic-site` 拥有页面、SSR/SEO/语言规则，通过 Shell 消费选定 MF。默认两者同进程，外部 renderer 可单独部署。Zone 目录只返回 `key/pathPrefix`，不返回内部地址。
- `mosaic-admin` 使用服务目录生成管理入口；菜单和按钮显隐只是体验优化。
- 登录态通过既有HttpOnly Cookie/管理身份传递，Auth MF负责协议与身份变化适配，AuthUI显式接收所选实例。Zone是独立文档/runtime；Portal在GET/HEAD文档的可写边界续期，Gateway不把refresh/admin Cookie交给业务。
- 默认部署从Core私网托管Node MF产物，公开站点只托管browser产物；部署初始映射不覆盖管理员保存的选择，密钥只按服务单独分发，不存入MF表单。

不依赖 L2 的编译期代码。新增 L2 服务只需要平台登记 scope/target，L0 不需要逐条登记业务路由。

### L1：平台基础能力层

核心成员：`optimus-api`（平台Controller + Gateway）、服务目录、简单MF/应用映射、用户/角色/权限、
认证自省、日志/错误、存储与通用 SDK。

职责：维护服务目录事实源；解析 `plane + scope + localPath`；识别四类平面入口与五类身份声明（§4）；签发/验证身份；
注入 Gateway context；输出 requestId/traceparent、访问日志、安全审计和 Gateway 错误。

L1 不注入 order/marketing/partner 的 Entity，不在 Gateway 内复制 CASL 或业务数据范围判断。
L1 可以知道“哪个 scope 指向哪个服务”，但不知道 `/list` 是否是有效业务路由。

### L2：业务领域服务层

成员：已实现自有数据/私有CRUD与MF的Notes参考，以及按接入契约登记的一方/二方/三方应用。order/marketing/partner继续延期。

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

平台 C 端 Auth Core 当前部署在 `optimus-api`，拥有 Realm/Domain、Integration、Connection、身份目录和可撤销 Session。供应商只提供本次认证证明，业务外键引用稳定用户 UUID。Better Auth 是独立供应商微服务，Auth0/Supabase 使用各自适配器；Google 等由供应商目录提供，不在后台提供直连来源。

`public-config` 返回项目已发布且可执行的路径，统一使用 form/redirect/custom-ui。适配器负责字段、步骤、目录与认证，平台负责安全准入、账号归属和发布。探测不执行登录，试登录不是发布前提。核心 Auth SDK 不依赖浏览器；React UI 顶部输入 Tab、下方跳转图标，SSR 使用每请求的 Cookie/no-store，业务 client-sdk 不承载认证。

当前边界见 [认证架构](docs/AUTH_ARCHITECTURE.md)，唯一键与不同验证状态见 [账号模型](docs/AUTH_ACCOUNT_IDENTIFIER_MODEL.md)、[多次登录流程](docs/AUTH_TWO_PROVIDER_LOGIN_FLOWS.md)，归属抽象为 [RCAM](docs/AUTH_RCAM_MODEL.md)。未执行的云授权、投递和跨供应商证明对照按 [验收指南](docs/AUTH_ACCEPTANCE.md) 单独记录。

### Gateway 与资源授权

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

1. 默认CMS由Portal和mosaic-admin/BFF接收浏览器请求，再调用Core/Gateway；可选反向代理转发到这些入口，不建立业务服务直连站点。旧Caddy示例的入口收敛不表示它是默认CMS必需进程。
2. `optimus-next` 只把 API/Zone 请求送到 Gateway；不向浏览器返回业务 target 地址。
3. L2 服务端口不映射到公网；即便端口意外可达，生产 boundary 也拒绝没有有效 Gateway context 的请求。
4. 停用一个服务会让它的整个 scope 停止转发，不能回落到另一个服务。
5. 所有服务用结构化 stdout 日志；token、密码、完整请求体和敏感用户字段默认脱敏。

## 8. 依赖关系总表

| 调用方 | 允许依赖 | 禁止依赖 |
|---|---|---|
| L0 | L1 Gateway/目录/认证/权限协议 | L2 host/port、L2 Entity、业务授权判定 |
| L1 Gateway | L1 服务目录和通用组件 | L2 Entity、L2 业务规则、完整业务路由表 |
| L2 → L1 | `@mosaic-base/server-sdk`、`@mosaic-base/platform-client`、Internal Plane | 裸 HTTP 自省、平台主密钥 |
| L2 → L2 | Service Client、Internal Plane、领域事件 | 直连端口、直连数据库、跨域 SQL JOIN |

## 9. 当前实现边界

当前已实现 Gateway Module、scope target、四类入口、匿名分级、Service Client、服务端口生产
边界、Next/Embed 入口收敛以及订单/合伙人/营销的真实多进程路由验证（Caddy 入口形态已随旧部署
退役，仅存历史参考）。独立 Gateway 进程、mTLS/非对称 context、集中式日志库和第三方源码沙箱
属于后续演进，不改变本路由契约。
