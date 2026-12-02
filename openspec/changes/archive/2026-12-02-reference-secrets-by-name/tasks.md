# Tasks

## 1. Core：按名称绑定

- [x] 1.1 新增平台库迁移：`op_secret_binding` 以 `group_name + key_name` 取代 `secret_id`（唯一索引改列），`op_secret` 增加 `label`；在 SQLite、PostgreSQL、MySQL 各从空库执行并升级已有库。
- [x] 1.2 `SecretsService` 改为按名称：`optionsFor / bind / unbind / resolveBinding / internalBindings / resolveSelection / assertNotBound / promoteToShared` 以 `分组/键名` 为键，响应不再含 `secretId`；`bind({ value })` 必须带 `group`、`key`，可选 `label`，冲突返回 `SECRET_KEY_EXISTS` 且不写值版本；单测覆盖环境不匹配、范围过滤、专用/共享可见性、替换绑定、删除保护、反查、提升为共享。
- [x] 1.3 一次性迁移：现有归属资源的密钥按 D6 重命名（重加密 payload 键），绑定按名称重建，删除 `secret_id` 列；缺加密密钥时中止启动；三库验证迁移前后解析结果一致。
- [x] 1.4 消息中心改用名称：`rotate / configureReceipt / credentialsFor / receiptVerifier / receiptRef` 与启用证据的 `credentialsKey` 改为 `分组/键名`；受控提交接受 `string | { ref }`；回归消息中心、Setup 集成用例。

## 2. Admin：命名与显示名

- [x] 2.1 `<SecretField>`「新增」改为命名弹窗（分组、建议键名、显示名），选择器与触发按钮显示「显示名 · 分组/键名 · 环境」；`SecretBindingView` 与 BFF 路由去掉 `secretId`；Admin 单测覆盖建议名、冲突提示与显示名回退。
- [x] 2.2 密钥管理：键增加显示名的编辑与展示，使用方列表以资源名称、字段与环境描述；单测覆盖显示名回退到 `分组/键名`。
- [x] 2.3 消息中心凭据与回执弹窗随新组件提交 `分组/键名`；Edge 验收「选用已有 → 保存回显」「新增并命名 → 保存回显」「冲突提示」「复制引用」。

## 3. 验收与文档

- [x] 3.1 端到端：同一字段先选已有密钥再新增并命名，重新打开页面均显示「显示名 · 分组/键名」；管理 API 响应中无 `secretId`；删除被引用密钥被拦截；审计与日志无明文。
- [x] 3.2 更新 `docs/SECRETS.md`（引用形态、命名规则、显示名、复制引用）与 Developer Kit 接入说明；`pnpm check:docs` 通过。
- [x] 3.3 升级本地体验站并记录迁移前后绑定对照（名称可读、旧 UUID 分组消失）；保留升级前数据库备份。

## Workflow follow-up

- mxenv 暂不接入：Mosaic 自己管理密钥即可。后续在 mxenv 侧新增 `mosaic` provider，让 mxenv 作为客户端按 `分组/键名` 从 Mosaic 取值；本变更提供的稳定名称是前提。

## 验收记录（2026-12-02）

- **三库迁移**：`SecretReferencesByName1796100200000`（绑定回填 `group_name/key_name`、移除 `secret_id`、增加 `label`）与 `SecretNamesReadability1796100300000`（自动命名改为可读名称、按新键名重加密）在 SQLite、PostgreSQL 15、MySQL 8.0 的空库和升级路径通过；新增 `CleanupAutomaticSecretGroups1796100400000` 清理空 UUID 分组。缺加密密钥时中止启动；空库 Setup 无密钥也能启动。
- **服务端**：绑定、可选项、解析、使用方反查均以 `分组/键名` 返回；人工命名冲突返回 `SECRET_KEY_EXISTS`，内部自动建议名避让为 `<字段>_2` 等可读后缀；`SensitiveString` 脱敏与权限分离回归通过。
- **Edge 隔离验收**：在 Edge headless 中完成「选已有共享密钥 → 保存并回显显示名与 `分组/键名`」「新增并命名（分组、键名、显示名）→ 保存回显」「不同资源占用同名键返回 409」「使用方显示资源名称并阻止删除」「绑定 API 不含 `secretId`」。截图和脚本在 `.dev/payload-experience/closeout/secret-names/`。
- **体验站**：升级前备份在 `.dev/payload-experience/closeout/secret-names/backup.*/`。升级后 Resend 为 `messaging/RESEND_API_KEY`，阿里云为 `messaging/ALIYUN_SMS_ACCESS_KEY_ID`、`messaging/ALIYUN_SMS_ACCESS_KEY_SECRET`，旧 `message-connection-<uuid>` 分组已清理；三条凭据均用站点自身密钥核对可解密。`8090/login`、`8086/` 返回 200。
- **测试**：Core 42 套 121 项通过，Admin 84 项通过；权限码、权限目录、文档链接和本变更严格校验通过。
