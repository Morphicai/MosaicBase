# Spec Delta

## ADDED Requirements

### Requirement: MCP Server 端点（@modelcontextprotocol/sdk）
CMS SHALL 使用 `@modelcontextprotocol/sdk` 提供 `/mcp` 端点（Streamable HTTP transport），支持 `tools/list`（按 token scopes 过滤）和 `tools/call`（转发到管理 API）。SHALL 使用 MCP SDK 的 auth helpers 校验 Bearer token（→ node-oidc-provider introspection）。SHALL NOT 手写传输层。

#### Scenario: agent 发现工具
- **WHEN** agent 调用 `tools/list`（Bearer access_token）
- **THEN** 返回该 token scopes 允许的工具清单（含 JSON Schema 和 description）

#### Scenario: agent 调用工具
- **WHEN** agent 调用 `tools/call`（工具名 + 参数）
- **THEN** 强制 required scope → 从 sub 加载用户权限 → 调用公共服务方法 → per-model 授权，执行操作，返回结果

#### Scenario: 用户有权限但 token 无 scope 被拒绝
- **WHEN** 用户有 `platform:content:write` 权限，但 OAuth token 未获得 write scope，调用 `cms_create_record`
- **THEN** 拒绝（required scope 检查，consent 边界）

#### Scenario: token 有 scope 但无 grant 被拒绝
- **WHEN** token 的 scopes 含 `platform:content:write`，但 explicit 模型未授权
- **THEN** 返回 403（per-model grants）

#### Scenario: 两层检查都通过才成功
- **WHEN** token 有 scope 且 per-model 有 grant
- **THEN** 执行成功

### Requirement: 站点内容管理工具（12 个）
MCP Server SHALL 提供 12 个工具：`cms_list_models`、`cms_get_model`、`cms_create_model`、`cms_replace_candidate`、`cms_activate_model`、`cms_deactivate_model`、`cms_list_records`、`cms_get_record`、`cms_create_record`、`cms_update_record`、`cms_delete_record`（归档语义，含 expectedRevision）、`cms_set_record_visibility`（含 expectedRevision）。工具 JSON Schema SHALL 用共享 contract（从 `managed-content.definition.ts` 提取的共享 Schema），控制器与 MCP 共用同一套 Schema 校验。字段类型用 `CONTENT_FIELD_TYPES`，分页用游标。

#### Scenario: Schema 单一来源
- **WHEN** MCP 工具需要 JSON Schema
- **THEN** 从共享 contract 获取（控制器与 MCP 共用，非从不存在的 DTO 推导）

#### Scenario: agent 创建并激活模型
- **WHEN** agent 调用 `cms_create_model` → `cms_activate_model`（含 expectedCandidateRevision）
- **THEN** 创建候选定义并激活，返回生效定义

#### Scenario: agent 建模迭代
- **WHEN** agent 调用 `cms_replace_candidate`（PUT models/:modelKey/candidate，define 权限）
- **THEN** 更新候选定义，支持"改字段→重激活"迭代

#### Scenario: agent 创建文章记录
- **WHEN** agent 调用 `cms_create_record`（含 modelKey、recordKey、values、expectedDefinitionRevision）
- **THEN** 创建记录，返回 recordKey 和 revision

#### Scenario: 归档记录
- **WHEN** agent 调用 `cms_delete_record`（含 expectedRevision）
- **THEN** 归档记录（软删除），revision 冲突返回 `CONTENT_REVISION_CONFLICT`

#### Scenario: 游标分页
- **WHEN** agent 调用 `cms_list_records`（含 cursor/limit/state）
- **THEN** 按记录键稳定分页（非 page/pageSize）

### Requirement: 审计
每次 `tools/call` SHALL 记录审计日志，字段白名单：`sub/client_id/grant_id/tool/modelKey/recordKey/status/failureCode/duration/requestId`。SHALL 脱敏（不记录完整 values/result）。审计写入失败 SHALL 告警降级（不阻塞写操作，但记录失败）。

#### Scenario: MCP 操作被审计
- **WHEN** agent 调用 `tools/call`
- **THEN** 审计日志记录白名单字段（sub/client_id/grant_id/tool/modelKey/recordKey/status/failureCode/duration/requestId）

#### Scenario: 脱敏
- **WHEN** 审计日志记录
- **THEN** 不记录完整 values/result（敏感/大体积）

#### Scenario: 审计写入失败降级
- **WHEN** 审计日志写入失败
- **THEN** 告警降级（不阻塞写操作，但记录失败）

### Requirement: Scopes ↔ @Perm 映射
OAuth scopes SHALL 映射 `@Perm` 权限键，scope 做 `tools/list` 过滤，`tools/call` 授权 SHALL 走 `ManagedContentService.authorize`（per-model grants）。SHALL 显式排除 `platform:content-model:grant`、`platform:content:publish`（不在 4 scopes 内）。

#### Scenario: scope 校验
- **WHEN** token 的 scopes 含 `platform:content-model:define`
- **THEN** `tools/list` 返回 `cms_create_model` 和 `cms_replace_candidate`

#### Scenario: 无权限调用被拒绝
- **WHEN** token 的 scopes 不含 `platform:content:write`，调用 `cms_create_record`
- **THEN** `tools/list` 不返回该工具；强行调用返回 403
