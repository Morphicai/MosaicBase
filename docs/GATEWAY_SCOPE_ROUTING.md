# Gateway Scope Routing 接入说明

> 本文档是面向"接入这套 Gateway 的开发者"的 How-to 接入手册。架构总览与权威架构定义
> 见 `ARCHITECTURE.md` §3-6（Gateway 路由契约 / 认证与权限边界 / 服务间调用），两者
> 描述同一套 scope/plane/target 模型，如有出入以 `ARCHITECTURE.md` 为准。

## 一句话

子应用只负责写自己的 Controller 路由；平台给应用分配一个 `scope`。用户看到的路径由
Gateway 自动组合：

```text
子应用本地 /list
       + 平台 scope=order
       = /api/order/list       (C 端 API)
       = /admin/order/list     (管理端 API)
       = /internal/order/list  (服务间 API)
```

平台不需要在后台登记 `/list`、`/create` 等每一条业务路由。

## 四个入口

| 入口 | 路径 | 谁能使用 | 子应用声明 |
|---|---|---|---|
| Public Page | `/{scope}/*` | C 端访客/用户 | 页面 Controller 或 Zone 应用 |
| Public API | `/api/{scope}/*` | 外部匿名或 C 端用户 | `@AllowAnonymous("external")` / `@ClientUserAuth()` |
| Admin | `/admin/{scope}/*` | 管理用户 | `@Perm` / `@PermResource` |
| Internal | `/internal/{scope}/*` | 业务服务/平台探测 | `@ServiceAuth()` + `@RequireGrant`，或内部匿名基础接口 |

同一条本地路径在不同入口必须分别声明语义。例如 `/create` 既可以有 Admin 版本，也可以有
Service 版本；不能因为其中一个版本是匿名就把另一个版本一起公开。

## 新后台治理入口

Mosaic Base 管理后台 `/services` 提供发现/登记、运行状态、声明裁决、安装重试、Gateway 回滚和事件。读取与写入分别要求 platform:service:read/write。核心服务标记为内置，由部署配置管理，不允许界面改写。

健康成功不代表声明拉取成功；拉取失败仍保留上一次有效声明并显示失败时间。声明里的信任级别和服务授权由平台裁决，不因自声明而改变。入口形态、路径前缀和主权限的变化须审查；名称等非敏感文案可直接更新。

key与scope采用最多50字的小写slug。管理接口省略入口权限保留原值，显式`null`清空；非空`permCodes`是入口权限并集，不能用非法空数组或空串权限代替无设置。编辑失败保留输入，写入期间锁定；迟到轮询不会覆盖新快照。回滚没有历史时明确提示，存在历史时恢复版本化目标，仍需实际请求验证路由。

HTTP转发按Plane隔离Cookie：admin/internal不转发浏览器Cookie；page/publicApi保留适用的客户端访问及应用Cookie，剥离基座管理员、嵌入、客户端刷新与待关联凭据。上游不能设置平台会话Cookie，admin/internal也不向浏览器透传子服务Set-Cookie。平台Auth自己的入口不经这些业务路由；客户端刷新由平台Auth处理。应用自有Cookie应使用独立名称与合适Path，不借用平台保留名称。

平台探测与声明拉取对已有scope使用Internal Gateway并携带平台内部身份；Gateway授权后移除该入口凭据，再向业务服务注入签名上下文。无scope的直接基础设施请求不携带平台内部凭据；唯一例外是key和地址同时匹配受保护部署配置的Core自身健康探测。这些基础设施拉取拒绝重定向；子应用不得依赖重定向接收平台凭据。

## 子应用接入步骤

### 1. 写本地 Controller

```ts
@Controller()
export class OrderController {
  @Get("list")
  @ClientUserAuth()
  list() {}
}
```

管理接口同理：

```ts
@Controller("admin")
@PermResource("order-service:order")
export class OrderAdminController {
  @Get("list")
  list() {}
}
```

服务间写接口必须显式声明调用能力：

```ts
@Controller("rewards")
export class RewardController {
  @Post("grant")
  @ServiceAuth()
  @RequireGrant("points:grant")
  grant() {}
}
```

### 2. 提供应用级 Manifest

固定暴露 `GET /.well-known/optimus-manifest`，Manifest 只描述应用名称、版本、健康检查、
管理入口和权限目录。它不列出完整业务路由，也不能自报 `scope`、target、trustLevel、grants。
平台主动拉取并记录版本、指纹、失败状态和历史。

### 3. 由平台登记 scope/target

管理员在服务治理中填写：

- 服务 `key` 和内部 `baseUrl`；
- 平台分配的唯一 `scope`；
- `page/publicApi/admin/internal` 各自的 target 和可选 `basePath`；
- 是否启用、入口菜单和入口权限；
- 服务信任级别与最小 grants。

`gatewayTargets` 由平台保存为版本化配置。修改会递增版本并保留上一份配置；回滚必须调用
受保护的 Gateway rollback 操作，不能手工改 JSON。

## 认证与安全

- `external anonymous` 只允许 Public Plane；`internal anonymous` 只允许 Internal Plane，
  仅用于 health、metrics、manifest 和发现接口。
- Gateway 给上游注入签名的 `plane/scope/audience/requestId/traceparent` context；客户端自己
  发送同名 Header 不会被信任。
- Admin 的权限码、C 端用户的数据范围、Service 的 grants 和业务幂等均由目标服务判断。
  菜单/按钮隐藏不能替代后端 Guard。
- Service Token 的 `sub` 永远是当前服务自身，包含 `iss/sub/aud/iat/exp/jti`；SDK 不接受
  任意 `serviceKey` 作为冒充参数。
- 生产环境业务端口不对公网开放；即使意外可达，没有有效 Gateway context 也会被业务服务
  boundary 拒绝。

## 一方、二方、三方边界

- **一方**：同一平台团队维护的服务，仍然必须走 Gateway 和 Service Client；信任级别只提供
  默认 grants，不等价于“拥有全部能力”。
- **二方**：独立团队维护的服务，使用同一套 scope/Manifest/Service Client；数据库和业务
  领域边界独立，平台只通过明确 grants 授权。
- **三方（后续）**：只接收源代码，由平台审计、构建、注入专属密钥并部署；不交付平台主密钥，
  不允许直接使用平台数据库或公网业务端口。三方沙箱和出网限制另立规范，不改变 Gateway 契约。

## 故障行为

- 未知 scope：Gateway 返回 404，不尝试其它服务。
- 已停用 scope/不可达 target：fail-closed，返回可关联的错误和 requestId。
- 已存在的 scope 新增本地路由：目标服务重新发布后自动可达，不需平台逐条配置。
- 目标服务错误：对外只返回统一错误外形和 requestId，内部地址、堆栈、token 和完整请求体
  不进入默认日志。
