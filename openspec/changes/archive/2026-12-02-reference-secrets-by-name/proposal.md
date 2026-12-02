# Proposal

## Why

刚落地的通用绑定把密钥引用存成数字 `secret_id`，而"输入新值"会在 `message-connection-<uuid>/apiKey` 这样的分组下自动生成密钥。对照 Doppler、Infisical、HashiCorp Vault、AWS / GCP / Azure、1Password 与 GitHub Actions 的官方做法：对外引用一律是名称或路径，环境是一等维度（同一名称在每个环境各有一份值），没有任何产品让系统自动起名或让人使用数字 ID。数字 ID 在预发/生产两套实例间不稳定，不能写进文档、导出或命令行；UUID 分组名看不出归属和用途。项目未发布，直接按业界做法改，不保留兼容分支。

## What Changes

- **BREAKING**：绑定表不再存 `secret_id`，改存 `分组名 + 键名`（与资源环境一起唯一）。`分组/键名` 是唯一对外引用，数字 ID 只做内部主键，不出现在任何 API、导出或文档中。
- **BREAKING**：「输入新值」必须命名：操作者选择分组、填写键名（系统给出基于资源与字段的建议名，可改），不再自动生成 UUID 分组。资源专用改为**访问范围**（归属资源限定可见与可绑定），不再影响命名。
- 密钥增加**显示名**（可多语言）与保留的备注；清单、选择器和使用方列表显示「显示名 · 分组/键名 · 环境」。
- 可绑定查询、绑定清单、使用方反查统一返回 `ref = 分组/键名`；解析按名称进行。
- 一次性迁移：现有自动命名的密钥按资源显示名与字段改为可读名称，绑定按名称重建。

## Capabilities

### New Capabilities

（无）

### Modified Capabilities

- `secrets-management`：键管理增加显示名、要求人工命名、明确 `分组/键名` 为唯一稳定引用；使用方反查以名称列出。
- `secret-field-bindings`：绑定以 `分组/键名 + 环境` 记录；可绑定查询返回引用；直接输入必须命名；解析按名称。

## Impact

- **Core**：`op_secret_binding` 迁移（`secret_id` → `group_name` + `key_name`，唯一索引改列）；`op_secret` 增加 `label`；`SecretsService` 的绑定/选项/解析/反查改为按名称；一次性迁移重命名既有自动生成密钥并重建绑定。
- **Admin**：`<SecretField>`「新增」改为命名弹窗（分组、键名建议、显示名）；密钥管理显示显示名。
- **消息中心**：受控模式提交改为 `ref`；凭据弹窗文案随显示名展示。
- **文档**：`docs/SECRETS.md` 引用形态更新；为后续 `mxenv-provider-mosaic` 插件（`mxenv://mosaic/<分组>/<键>`）预留稳定的名称基础。
