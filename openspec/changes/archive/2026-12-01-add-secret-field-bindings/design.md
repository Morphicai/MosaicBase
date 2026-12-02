# Design

## Context

动机见 proposal.md。现状约束：

- `SecretsService` 已有 write-only 的值版本、AES-GCM 加密、`resolve(ref, env)`、`resolveReference(secretId, group, env)`、`writeInternal(ref, env, value)` 与审计，可直接作为底层复用。
- 键名在加密时写进密文（`encrypt({ [keyName]: value })`），解密用 `payload[secret.keyName]`，因此键名写入后不可改。引用应以 `secret_id` 为准。
- 资源专属密钥目前靠保留分组名前缀（`message-connection-*`、`message-hook-*`）和 `messagingOwner()` 判定归属，只服务消息中心。
- 后台只有 `select.tsx`，没有 Combobox；`SecretPicker` 是为消息中心写的两模式切换。
- 仓库约定：平台库迁移走 TypeORM + `portable-migration` 辅助，不在迁移中建外键，SQLite / PostgreSQL / MySQL 三者都要通过；每个权限码必须守护真实路由。
- 项目未发布，不做兼容分支；旧列在数据迁移后删除。

## Goals / Non-Goals

**Goals:**

- 一张绑定表与三个通用入口，所有模块共用，消灭各自的引用列和内层 JSON。
- 绑定权限与读取权限分离，配置者不需要看全量密钥。
- 明文只在 Core 内部按绑定关系解析，返回值默认脱敏。
- 消息中心完成迁移并作为首个验收方。

**Non-Goals:**

- 不改加密算法、不改部署清单里人手写的 `分组/键名` 格式。
- 不在本变更迁移代码源、部署目标、对象存储、认证连接（列入后续批次）。
- 不做短期令牌代理或密钥经纪（third-party broker）；第三方应用继续只经平台发送或部署注入。

## Decisions

### D1. 绑定表独立，统一存 `secret_id`

新增 `op_secret_binding`：

| 列 | 类型 | 说明 |
|---|---|---|
| `binding_id` | PK 自增 | |
| `owner_type` | varchar(64) | 资源类型 slug，如 `message-connection` |
| `owner_id` | varchar(128) | 资源 ID |
| `field` | varchar(64) | 字段名，如 `apiKeySecret` |
| `env` | varchar(64) | 跟随资源环境 |
| `secret_id` | bigint | 指向 `op_secret` |
| `created_by` / `created_at` / `updated_at` | | 审计辅助 |

唯一索引 `(owner_type, owner_id, field, env)`，普通索引 `secret_id` 供反查。不加外键，删除保护在服务层做（与仓库约定一致）。

备选：继续在密文里存 JSON。否决：无法反查、无法做删除保护、每个模块各自解释格式。

多字段凭据（Twilio SID + Secret）每个字段一行，组件按"凭据组"整体展示，不影响模型。

### D2. 专用密钥用归属列表达，不再解析分组名

`op_secret` 新增可空列 `owner_type`、`owner_id`。为空表示共享密钥；非空表示资源专用，只有该资源能列出和绑定，直到管理员"提升为共享"（置空）。`messagingOwner()` 与 `MESSAGE_CONNECTION_GROUP` 前缀逻辑删除。

专用密钥仍落在一个可读的分组里（命名 `<owner-type>-<owner-id>`，受 `SECRET_GROUP_PATTERN` 约束，超长时截断并附哈希），方便管理员在清单中找到；归属判定以列为准。

### D3. 权限：`platform:secrets:bind` + 资源自身配置权限

绑定与选项查询的路由以 `platform:secrets:bind` 守卫，并要求调用方持有该资源的配置权限（由资源模块断言，例如 `messaging:connection:write`）。绑定权限不允许调用分组清单、键详情、写值和轮换路由。

备选：复用 `read`。否决：配置者会看到所有密钥名称与环境，违背最小权限。

### D4. 三个入口的边界

- `optionsFor(actor, owner, field, env, scope?)`：返回 `{ secretId, groupName, keyName, version }[]`。过滤条件：该环境有 active 值，且（`owner_*` 为空 或 等于请求资源）。`scope` 由资源模块提供，首版为允许的分组列表（例如部署目标只接受 `deploy-targets` 组），后续可扩展为谓词。
- `bind(actor, owner, field, env, { secretId } | { value })`：校验 `secretId` 在 `optionsFor` 结果内；`value` 走 `writeInternal` 写入专用分组并置归属列，再 upsert 绑定。同一事务。拒绝环境不匹配。
- `resolveBinding(owner, field, caller)`：要求 `caller === \`${owner_type}:${owner_id}\``，按绑定 → `secret_id` → 该环境 active 值解密，返回 `SensitiveString`。审计 `resolve-binding`（调用方、owner、field、env）。

HTTP 面：`GET /api/manage/secrets/bindings/options`、`PUT /api/manage/secrets/bindings`、`DELETE /api/manage/secrets/bindings`。没有解析路由。

### D5. `SensitiveString` 脱敏包装

Core 内新增轻量类型：`toString()`、`toJSON()`、`Symbol.toPrimitive`、`util.inspect.custom` 均输出 `[REDACTED]`，`reveal()` 返回明文。驱动的错误对象只记录供应商响应，不记录请求头。日志层追加 formatter：对 `SensitiveString` 实例脱敏。

备选：只在代码规范里约束。否决：没有机制兜底，误打印必然发生。

### D6. 后台组件

通过 shadcn CLI 添加 `command` 与 `popover`（in-app 官方组件，不新建 UI 包）。`<SecretField ownerType ownerId field env label scope />`：打开即请求 options；输入过滤；无匹配时显示"新增 `<输入>`"项，回车走 `bind({ value })`；已绑定项显示"分组 / 键名 · 环境"并提供"更换 / 清除"。消息中心的连接凭据、回执密钥与 Hook 密钥弹窗改用该组件，删除 `secret-picker.tsx`。

### D7. 数据迁移（消息中心）

启动迁移在平台库迁移序列中执行，分两步：

1. 建表与加列。
2. 对每条有 `credential_ref` / `receipt_credential_ref` / `secret_ref` 的记录：用现有 `resolve` 读出选择 JSON，逐字段写入——字面值 → 创建专用密钥 + 绑定；`{secretId}` → 直接绑定；然后置空并删除旧列。

迁移需要能解密：若 `AUTH_SECRET_ENCRYPTION_KEY` 缺失或解密失败，迁移以明确错误中止启动，不静默丢凭据。体验站升级前照例备份数据库。

## Risks / Trade-offs

- [迁移需解密旧凭据] → 启动时缺密钥即中止并给出修复说明；提供迁移前备份与校验脚本。
- [删除保护只覆盖绑定表，未迁移模块的旧引用不受保护] → 过渡期删除检查同时扫描旧列；第三批迁移完成后移除扫描。
- [ Combobox 在移动端与键盘可达性 ] → 使用 shadcn Command 自带键盘导航；验收覆盖 360px 与纯键盘。
- [按分组做范围过滤较粗 ] → 首版够用；需要按目标主机过滤时再扩展 scope 谓词，不改接口。
- [`owner_id` 跨类型碰撞 ] → 复合键 `(owner_type, owner_id)`。
- [提升为共享后权限扩散 ] → 提升操作要求 `platform:secrets:write`，并进入审计。

## Migration Plan

1. 第一批（本变更）：绑定表、权限、入口、`SensitiveString`、组件；迁移消息连接与 Hook；删除保留分组逻辑与旧列。
2. 第二批（后续变更）：代码源、部署目标、对象存储、认证连接迁移，移除过渡期扫描。
3. 回滚：绑定表为新增表，回滚镜像即可保留数据；旧列已删除，回滚需恢复迁移前备份。体验站在维护窗口升级。
