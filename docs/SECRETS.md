# 密钥管理与通用密钥字段

Mosaic 的密钥由**密钥管理**统一保存，业务资源通过**绑定**引用密钥。管理员在密钥管理维护分组、键和各环境的值；配置者在需要密钥的字段上选用已有密钥或输入新值；业务执行时由 Core 在进程内按绑定取值，明文不出现在浏览器、接口响应和日志里。

## 1. 密钥模型

| 对象 | 说明 |
| --- | --- |
| 分组 | 小写 slug，例如 `twilio`、`ai-providers`。分组由管理员或配置者命名，不以资源 ID 代替。 |
| 键 | 组内唯一，`^[A-Za-z][A-Za-z0-9_]{0,63}$`。写入首个值后不可改名。`分组/键名` 是唯一对外稳定引用，数字 ID 只做内部主键。 |
| 显示名 | 可选的运维说明，清单和选择器显示「显示名 · 分组/键名」；备注用于补充用途。 |
| 值版本 | 每个（键、环境）一个生效版本，历史版本保留。值只以 AES-256-GCM 密文落库。 |
| 环境 | 所有分组共用一份环境列表，`default` 为内置环境；资源配置为哪个环境，就只能绑定该环境有值的密钥。 |
| 归属 | 键可以归属某个资源（资源专用），也可以是共享的。资源专用密钥只对归属资源可见，管理员可把它提升为共享。 |

接口只返回元数据：`分组/键名`、显示名、环境版本、归属和使用方。没有任何路由返回明文，管理 API 也不返回数字 ID。

## 2. 绑定：资源字段 → 密钥

绑定是「哪个资源的哪个密钥字段，在哪个环境，指向哪条密钥」。每个（资源类型、资源 ID、字段、环境）至多一行，重新绑定替换原行并进入审计。

| 谁操作 | 怎么做 | 需要的权限 |
| --- | --- | --- |
| 管理员 | 在「密钥管理」维护分组、键、各环境的值；查看每条密钥的使用方；提升资源专用密钥为共享 | `platform:secrets:read` / `write` / `rotate` |
| 配置者 | 在资源的密钥字段里搜索并选用已有密钥，或输入新值 | `platform:secrets:bind` + 该资源自身的配置权限，例如 `platform:messaging:credential` |
| 业务模块 | 在执行时按绑定取值 | 仅平台内部模块，以资源的调用方身份调用 `resolveBinding` |

`platform:secrets:bind` 只能列出可绑定的密钥名称并保存绑定，不能读取密钥值，也不能浏览密钥分组。直接输入新值时必须选择分组并填写键名（组件给出建议名，可修改），平台不会用 UUID 或资源 ID 自动命名。新值生成一条**资源专用**的命名密钥并绑定，之后和选已有密钥的形态一致。

### 绑定接口

管理后台经 BFF 调用下列 Core 路由，全部只返回元数据：

```text
GET    /api/system/secrets/bindings?ownerType=&ownerId=&env=      某资源当前的绑定
GET    /api/system/secrets/bindings/options?ownerType=&ownerId&field=&env=&groups=
PUT    /api/system/secrets/bindings        { ownerType, ownerId, field, env, ref } 选择已有密钥
PUT    /api/system/secrets/bindings        { ownerType, ownerId, field, env, value, group, key, label? } 新增并命名
DELETE /api/system/secrets/bindings/:ownerType/:ownerId/:field/:env
POST   /api/system/secrets/groups/:group/secrets/:key/promote      提升为共享（需要 secrets:write）
PATCH  /api/system/secrets/groups/:group/secrets/:key             编辑显示名和备注
```

`groups` 是可选的业务范围，用来把可选项限制在指定分组。

### 删除保护

删除被绑定引用的键或分组会返回 `409 SECRET_IN_USE`，响应的 `data.usages` 列出使用方。先在对应资源里解除绑定，再删除。

## 3. 后台开发：使用密钥字段组件

后台开发者不需要自己写选择器。`<SecretField>` 基于 shadcn Combobox，支持搜索、选用已有密钥、无匹配时就地新增、显示当前绑定与环境、清除或更换：

```tsx
import { SecretField } from "@/components/secret-field";

// immediate：组件自己调用绑定接口，适合"保存即生效"的资源。
<SecretField ownerType="my-resource" ownerId={row.id} field="apiKey" env={row.environment}
  label="API 密钥" binding={bindings.apiKey} onBound={refresh} t={t} />

// controlled：组件只上报选择 { ref } 或 { value, group, key, label? }，由资源页面在自己的事务里保存（例如与资源修订一起提交）。
<SecretField mode="controlled" ownerType="my-resource" ownerId={row.id} field="apiKey" env={row.environment}
  label="API 密钥" binding={bindings.apiKey} onChange={selection => setDraft({ ...draft, apiKey: selection })} t={t} />
```

新资源类型需要在 `SecretsService` 的 `OWNER_PERMISSIONS` 中登记它自身的配置权限码，Core 才允许通过通用路由为它绑定。只使用 controlled 模式、由模块自行调用 `bindInternal` 的资源可以不登记，但模块必须自己完成授权。

## 4. 服务端开发：按绑定取值

业务模块在需要调用第三方时取值，拿到的是脱敏包装：

```ts
const apiKey = await secrets.resolveBinding(
  { type: "message-connection", id: connection.id }, "apiKey", connection.environment, `messaging:connection:${connection.id}`,
);
await driver.send({ apiKey: apiKey.reveal() }, message);   // 只有 reveal() 给出明文
```

- `resolveBinding` 只接受资源自身的调用方身份；无绑定、环境值缺失或归属不符都会以稳定错误码失败并审计。
- 返回值是 `SensitiveString`：`toString`、`JSON.stringify`、模板拼接和 `console.log` 都输出 `[REDACTED]`，日志管道再做一层脱敏。
- 模块在自己的事务里保存凭据时使用 `bindInternal(owner, field, env, selection, scope, actor, manager)`，绑定与资源修订一起提交或回滚；调用前应先用 `assertCanBind(actor, owner)` 校验操作者的权限。

## 5. 第三方应用

第三方应用永远拿不到密钥明文。应用通过平台能力间接使用密钥，例如 `sendEmail` / `sendSms` 由 Core 解析连接凭据并投递；部署所需的密钥由平台在部署时注入进程环境变量。应用身份没有任何解析路由。

## 6. 迁移说明

消息中心的连接凭据、回执签名密钥和 Supabase Hook 签名密钥已迁入绑定表，旧的 `credential_ref` / `secret_ref` 列已删除。早期自动生成的 `message-connection-<uuid>/...` 名称会在升级时改为可读的 `messaging/<驱动>_<字段>`，绑定同步更新，值按新键名重新加密。迁移需要能解密旧值；缺少 `AUTH_SECRET_ENCRYPTION_KEY` 时实例会以明确错误中止启动，恢复安装时的密钥后重新启动即可。代码源、部署目标、对象存储和认证连接的凭据引用保留原有写法，将在后续批次迁入绑定表。

相关规范：[secrets-management](../openspec/specs/secrets-management/spec.md)、[secret-field-bindings](../openspec/specs/secret-field-bindings/spec.md)、[权限说明](PERMISSIONS.md)。

## 7. GitHub App 凭据边界

GitHub Manifest 创建回传只经 Core 的匿名回调处理，回调由一次性、限时的随机 `state` 定位；浏览器和 Admin BFF 不接收私钥。Core 在 `github-apps` 分组保存 App 私钥、OAuth client secret，以及启用 webhook 时的 webhook secret，三者归属对应的 `github-app:<flowId>` 资源。流程表和连接只保存引用，不保存明文。

仓库 API 使用 Core 服务端按 App 私钥签发的短期 installation token；该 token 不持久化，也不进入部署供应商配置。Coolify 仅接收「仓库 × 部署目标」授权生成的只读 Deploy Key 私钥。停用连接会阻断读取和发布；GitHub 删除或暂停安装的已验签 webhook 会将流程标为撤权并禁用连接，恢复安装后仍需管理员显式重新启用。

创建回传或安装回放的重复请求只有在身份一致时才幂等返回，过期、并发占用、组织不匹配和权限不足均拒绝。GitHub 已兑换凭据但本地安全保存失败时流程进入 `unconfirmed`，不得再次消费兑换码，应核对远端 App 后重新接入。
