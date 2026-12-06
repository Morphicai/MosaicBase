# Spec Delta

## ADDED Requirements

### Requirement: MCP Server 端点（@modelcontextprotocol/sdk）
CMS SHALL 使用 `@modelcontextprotocol/sdk` 提供 `/mcp` 端点（Streamable HTTP transport），支持 `tools/list`（按 token scopes 过滤）和 `tools/call`（转发到管理 API）。SHALL 使用 MCP SDK 的 auth helpers 校验 Bearer token（→ node-oidc-provider introspection）。SHALL NOT 手写传输层。

#### Scenario: agent 发现工具
- **WHEN** agent 调用 `tools/list`（Bearer access_token）
- **THEN** 返回该 token scopes 允许的工具清单（含 JSON Schema 和 description）

#### Scenario: agent 调用工具
- **WHEN** agent 调用 `tools/call`（工具名 + 参数）
- **THEN** 授权走 `ManagedContentService.authorize`（per-model grants），执行操作，返回结果

#### Scenario: 无权限工具不出现在工具清单
- **WHEN** token 的 scopes 不含某工具所需权限
- **THEN** `tools/list` 不返回该工具

#### Scenario: per-model grants 拒绝
- **WHEN** token 的 scopes 含 `platform:content:write`，但 explicit 模型未授权
- **THEN** 返回 403（scope ≠ 实际授权）

### Requirement: 站点内容管理工具（12 个）
MCP Server SHALL 提供 12 个工具：`cms_list_models`、`cms_get_model`、`cms_create_model`、`cms_replace_candidate`、`cms_activate_model`、`cms_deactivate_model`、`cms_list_records`、`cms_get_record`、`cms_create_record`、`cms_update_record`、`cms_delete_record`（归档语义，含 expectedRevision）、`cms_set_record_visibility`（含 expectedRevision）。工具 JSON Schema SHALL 从管理 API DTO 推导（字段类型用 `CONTENT_FIELD_TYPES`，分页用游标）。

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
每次 `tools/call` SHALL 记录审计日志（who / what / when / result），复用现有 operation-log 体系。

#### Scenario: MCP 操作被审计
- **WHEN** agent 调用 `tools/call`
- **THEN** 审计日志记录操作者、工具名、参数、结果

### Requirement: Scopes ↔ @Perm 映射
OAuth scopes SHALL 映射 `@Perm` 权限键，scope 做 `tools/list` 过滤，`tools/call` 授权 SHALL 走 `ManagedContentService.authorize`（per-model grants）。SHALL 显式排除 `platform:content-model:grant`、`platform:content:publish`（不在 4 scopes 内）。

#### Scenario: scope 校验
- **WHEN** token 的 scopes 含 `platform:content-model:define`
- **THEN** `tools/list` 返回 `cms_create_model` 和 `cms_replace_candidate`

#### Scenario: 无权限调用被拒绝
- **WHEN** token 的 scopes 不含 `platform:content:write`，调用 `cms_create_record`
- **THEN** `tools/list` 不返回该工具；强行调用返回 403
