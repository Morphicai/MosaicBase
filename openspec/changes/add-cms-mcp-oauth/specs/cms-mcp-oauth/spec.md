# CMS MCP OAuth

## Purpose

让本地 agent（Pi / Claude Code）通过 OAuth 授权接入 CMS，通过 MCP 工具持续操作管理 API（站点内容管理），实现"授权 → 发现工具 → 调用 → 执行 → 结果"的完整闭环。

## ADDED Requirements

### Requirement: OAuth 2.1 Authorization Server
CMS SHALL 提供 OAuth 2.1 Authorization Server 能力：AS Metadata（RFC 8414）、Protected Resource Metadata（RFC 9728）、Authorization 端点（授权码 + PKCE S256）、Token 端点（authorization_code + refresh_token）、Dynamic Client Registration（RFC 7591）、Token 撤销。授权 SHALL 复用现有管理员登录页（用户浏览器登录后授权）。

#### Scenario: agent 发起 OAuth 授权
- **WHEN** agent 调用 `/oauth/authorize`（含 PKCE challenge）
- **THEN** 用户浏览器跳转到管理员登录页，登录后授权，agent 获取 authorization code

#### Scenario: agent 获取 access_token
- **WHEN** agent 用 authorization code + code_verifier 调用 `/oauth/token`
- **THEN** 返回 access_token + refresh_token，access_token 可调用 MCP 端点

#### Scenario: 动态客户端注册
- **WHEN** agent 调用 `/oauth/register`（RFC 7591）
- **THEN** 返回 client_id 和 client_secret（如需），用于后续授权

### Requirement: MCP Server 端点
CMS SHALL 提供 `/mcp` 端点（MCP streamable HTTP transport），支持 `tools/list`（按 token scopes 过滤）和 `tools/call`（转发到管理 API）。Bearer token 校验 SHALL 解析管理员身份和 scopes。

#### Scenario: agent 发现工具
- **WHEN** agent 调用 `tools/list`（Bearer access_token）
- **THEN** 返回该 token scopes 允许的工具清单（含 JSON Schema 和 description）

#### Scenario: agent 调用工具
- **WHEN** agent 调用 `tools/call`（工具名 + 参数）
- **THEN** 转发到对应管理 API，执行操作，返回结果

#### Scenario: 无权限工具不出现在工具清单
- **WHEN** token 的 scopes 不含某工具所需权限
- **THEN** `tools/list` 不返回该工具

### Requirement: 站点内容管理工具（第一层）
MCP Server SHALL 提供站点内容管理的 11 个工具：`cms_list_models`、`cms_get_model`、`cms_create_model`、`cms_activate_model`、`cms_deactivate_model`、`cms_list_records`、`cms_get_record`、`cms_create_record`、`cms_update_record`、`cms_delete_record`、`cms_set_record_visibility`。每个工具 SHALL 绑定对应的 OAuth scope（`platform:content:read` / `platform:content-model:define` / `platform:content-model:activate` / `platform:content:write`）。

#### Scenario: agent 创建内容模型
- **WHEN** agent 调用 `cms_create_model`（含 modelKey、label、fields）
- **THEN** 创建模型候选定义，返回 modelKey 和 revision

#### Scenario: agent 激活模型
- **WHEN** agent 调用 `cms_activate_model`（含 expectedCandidateRevision）
- **THEN** 激活模型，返回生效定义

#### Scenario: agent 创建文章记录
- **WHEN** agent 调用 `cms_create_record`（含 modelKey、recordKey、values）
- **THEN** 创建记录，返回 recordKey 和 revision

### Requirement: Scopes ↔ @Perm 权限映射
OAuth scopes SHALL 直接映射 `@Perm` 权限键（如 `platform:content-model:define`），工具授权 SHALL 按 scopes 过滤。

#### Scenario: scope 校验
- **WHEN** token 的 scopes 含 `platform:content-model:define`
- **THEN** 可调用 `cms_create_model`（绑定该 scope）

#### Scenario: 无权限调用被拒绝
- **WHEN** token 的 scopes 不含 `platform:content:write`，调用 `cms_create_record`
- **THEN** 返回 403，提示缺少权限

### Requirement: mosaic-cms skill
SHALL 提供 `.agents/skills/mosaic-cms/SKILL.md`，教 agent 如何授权、发现工具、执行常见场景（评估→建模型→发文章→查记录），并提供错误处理指引（403 无权限、token 过期、参数错误）。

#### Scenario: agent 按 skill 执行完整场景
- **WHEN** agent 加载 skill 并执行"建模型→发文章→查记录"流程
- **THEN** 通过 MCP 工具完成完整内容管理闭环

### Requirement: 闭环验证
SHALL 验证完整闭环：OAuth 端到端（agent 授权→用户登录→token）→ MCP 工具调用 → CMS API 执行 → 权限校验 → refresh 续期 → 真实闭环。

#### Scenario: OAuth 端到端
- **WHEN** agent 发起授权，用户浏览器登录授权
- **THEN** agent 获取 access_token，可调用 MCP 端点

#### Scenario: refresh token 续期
- **WHEN** access_token 过期，agent 用 refresh_token 调用 `/oauth/token`
- **THEN** 获取新的 access_token，继续操作
