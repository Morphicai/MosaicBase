# Design

## Context

动机见 proposal.md。现状约束：

- `op_secret_binding` 以 `secret_id` 引用；`SecretsService` 的 `optionsFor / bind / resolveBinding / internalBindings` 全部以 ID 为键；管理 API 与 `<SecretField>` 之间传 `secretId`。
- `bind()` 里的 `value` 分支把新值写到 `ownerGroupName(owner)/field`，即 `message-connection-<uuid>/apiKey`。
- 键名写入首个值后不可改（密文以键名为 payload 键），因此 `分组/键名` 在实例内本来就稳定；缺的只是跨实例可读、可复制。
- 消息中心以受控模式提交 `{ secretId } | string`；回执入口用 `bindingId:updatedAt` 作为"配置是否已变"的比较标识。
- 项目未发布，不做兼容分支；体验站已有三条自动命名的密钥和对应绑定。

## Goals / Non-Goals

**Goals:**

- 对外引用统一为 `分组/键名`（+ 环境），ID 只做内部主键。
- 「新增」必须人工命名，资源专用只表示访问范围。
- 每条密钥有可选显示名，清单与选择器优先显示显示名并附带 `分组/键名`。

**Non-Goals:**

- 不做 Doppler / Infisical 式的"引用另一个环境同名密钥"的跨环境链接；环境维度已是一等，按环境分别写值即可。
- 不在本变更接入 mxenv 插件；本变更只提供稳定的名称基础。
- 不改键名规则（仍为 `^[A-Za-z][A-Za-z0-9_]{0,63}$`），建议名采用大写蛇形。

## Decisions

### D1. 绑定表存名称，不存 ID

`op_secret_binding` 改为 `(owner_type, owner_id, field, env, group_name, key_name)`，唯一索引移到这四列；删除 `secret_id` 列。解析时按 `(group_name, key_name)` 连接 `op_secret` + `op_secret_group`。

备选：保留 `secret_id` 并加 `ref` 列做显示。否决：两份地址会漂移；名称已足够稳定。

### D2. 「配置是否已变」的标识

回执入口原用 `bindingId:updatedAt`。改为 `分组/键名 + updatedAt`（绑定行更新时间），语义不变。

### D3. 命名建议

`<SecretField>` 的「新增」打开命名弹窗：分组（默认由业务声明，例如消息中心为 `messaging`，可选已有分组或新建）、键名（建议 `<资源类型前缀>_<字段>` 大写蛇形，例如 `RESEND_API_KEY`，取自驱动键与字段名）、显示名（可选）。提交即 `bind({ value, group, key, label })`，由 Core 在同一事务内创建键并绑定；冲突返回 `409 SECRET_KEY_EXISTS` 且不写值版本。

### D4. 归属只表示访问范围

`op_secret.owner_type / owner_id` 保留，继续决定可选项可见性与写入保护；不再参与分组命名。`ownerGroupName()` 删除。

### D5. 显示名

`op_secret.label varchar(128) null`。不做多语言：显示名是运维内部标识，和后台界面语言无关；需要时再加。

### D6. 迁移

一次性迁移：对现有归属资源的密钥，分组改为业务分组（消息中心连接 → `messaging`），键名改为 `<驱动键大写>_<字段>`，同名冲突追加 `_2`、`_3`；绑定表按名称重建后删除 `secret_id` 列。无法确定业务分组的归属密钥归入 `<owner-type>` 分组。

## Risks / Trade-offs

- [改键名需要重加密] → 迁移只改 `key_name` 列与密文 payload 键：按行解密再以新键名加密，缺密钥时中止启动（与上次迁移相同的保护）。
- [名称被改后引用悬空] → 键名写入后不可改的规则不变；删除保护继续覆盖绑定。
- [建议名冲突] → 冲突时提示改名或选用已有密钥，不自动加后缀，避免制造无人认领的键。
- [回执标识变化] → 只在升级瞬间影响迟到的回执，与轮换密钥时的行为一致。
