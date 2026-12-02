# Proposal

## Why

需要密钥的配置位置各自实现了一套"存引用、取明文"的逻辑：认证连接、代码源、部署目标、对象存储、消息连接和消息 Hook 分别在自己的表里加 `credential_ref` 列，消息连接还在密文里嵌一段 JSON 记录每个字段是"引用"还是"原文"，三种引用写法（`分组/键名`、数字 `secret_id`、`secret_<uuid>`）并存。后台只有一个为消息中心写的模式切换控件，没有可搜索、可就地新增的通用密钥字段；配置者要选用已有密钥必须拥有读取全部密钥的权限；被引用的密钥可以被删除，直到发送或部署时才报错。

## What Changes

- 新增**通用密钥绑定**：一张 `op_secret_binding` 表，以（资源类型、资源 ID、字段、环境）为一行，统一记录"哪个资源的哪个字段绑定了哪条密钥"。所有业务共用，替换各模块自有的引用列和内层 JSON。**BREAKING**：项目未发布，现有 `credential_ref` / `secret_ref` 列和消息连接保留分组 `message-connection-*` 在数据迁移后移除，不保留兼容分支。
- 新增三个服务端入口：`options`（列出当前环境可绑定的密钥，仅元数据）、`bind`（保存 `{secretId}` 或新值）、`resolveBinding`（仅平台内部模块按绑定关系取明文，不经 HTTP，每次审计不记值）。
- 直接输入的新值 SHALL 保存为一条**命名密钥**，默认归该资源专用，可由管理员提升为共享；与"选择已有"保存后形态一致。
- 新增**通用密钥字段组件** `<SecretField>`：基于 shadcn Combobox，搜索已有密钥，无匹配时显示"新增 `<输入>`"，可清除或更换；环境跟随资源。
- 新增权限码 `platform:secrets:bind`：持有资源配置权限的操作者只需此码即可列出可绑定密钥并绑定，不需要 `platform:secrets:read`，不能读值，不能浏览其他分组。
- 密钥删除与停用前 SHALL 检查绑定表，被引用时拒绝并列出使用方；密钥管理页可按密钥反查使用方。
- 解析返回值包一层 `SensitiveString`，默认序列化为 `[REDACTED]`，仅在显式取值时给出明文；日志脱敏过滤拒绝已知密钥字段。
- 第三方应用永远不接触明文：发消息走平台 `sendEmail` / `sendSms`，部署时由平台注入环境变量。通用 `resolveBinding` 不对第三方应用开放。
- 消息中心作为首个接入方，替换现有两级引用；代码源、部署目标、对象存储和认证连接在后续批次迁移。

## Capabilities

### New Capabilities
- `secret-field-bindings`: 通用密钥绑定模型与接口——资源字段到密钥的绑定关系、可绑定密钥的查询、按绑定关系解析、直接输入生成命名密钥、删除保护与使用方反查，以及后台通用密钥字段组件的行为。

### Modified Capabilities
- `secrets-management`: 新增 `platform:secrets:bind` 权限码并明确其与 read/write/rotate 的边界；删除或停用被绑定的密钥 SHALL 被拒绝并列出使用方；清单 SHALL 提供按密钥反查使用方；引用解析增加"按绑定关系解析"的内部入口，仍不经 HTTP。`add-message-center` 变更中"选择已有密钥或输入新值"的场景由本能力接管，同步时更新其措辞。

## Impact

- **Core**：`packages/core/src/system/secrets`（`SecretsService` 新增 `optionsFor` / `bind` / `resolveBinding`，删除 `MESSAGE_CONNECTION_GROUP` 保留分组逻辑）；新增绑定实体与平台库迁移（SQLite / PostgreSQL / MySQL）；`permission-codes` 登记新码；审计模块新增绑定写入与解析事件。
- **Admin**：`packages/mosaic-admin` 通过 shadcn 添加 `command` 与 `popover`，`secret-picker.tsx` 改造为通用 `<SecretField>`；密钥管理页新增"使用方"视图；消息中心连接与 Hook 的凭据弹窗改用新组件。
- **消息中心**：`notification-connections.service.ts` 的 `credentialRef` / `receiptCredentialRef` 与内层 JSON 改为绑定表；`notification-hook.entity.ts` 的 `secret_ref` 同步迁移。
- **后续批次**（不在本变更实施范围，列入任务清单的延期项）：`code-source.entity.ts`、`deploy-target.entity.ts`、`repositories/storage.entity.ts`、`oss/storage.entity.ts`、`auth-connection.entity.ts` 的凭据引用迁移到绑定表。
- **规格**：`openspec/specs/secrets-management/spec.md` 更新；`add-message-center` 的 `notification-management` 规格中凭据选择场景改由 `secret-field-bindings` 定义。
- **不涉及**：部署清单中人手书写的 `分组/键名` 引用格式保持不变；`AuthSecretCipher` 加密方式不变。
