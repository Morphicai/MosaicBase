# CMS MCP OAuth

## Purpose

让本地 agent（Pi / Claude Code）通过 OAuth 授权接入 CMS，通过 MCP 工具持续操作管理 API（站点内容管理）。用 `node-oidc-provider`（OpenID Certified）和 `@modelcontextprotocol/sdk`（官方）规避 OAuth 协议坑，实现"授权 → 发现工具 → 调用 → 执行 → 结果 → 审计"的完整闭环。

## ADDED Requirements

### Requirement: OAuth Server（node-oidc-provider）
CMS SHALL 使用 `node-oidc-provider`（OpenID Certified OAuth 2.0 AS）提供 OAuth Server 能力，含授权码 + PKCE S256、动态客户端注册（RFC 7591）、Token 撤销（RFC 7009）、Token Introspection（RFC 7662）、AS Metadata（RFC 8414）。SHALL 实现存储 Adapter（7 方法）、登录页 + consent 页（bridge 到 admin-session）、jwks 密钥、client/user 校验四个适配点。

#### Scenario: agent 发起 OAuth 授权
- **WHEN** agent 调用 `/oauth/authorize`（含 PKCE challenge）
- **THEN** 重定向到登录页，用户登录授权后 agent 获取 authorization code

#### Scenario: agent 获取 access_token
- **WHEN** agent 用 authorization code + code_verifier 调用 `/oauth/token`
- **THEN** 返回 access_token + refresh_token（node-oidc-provider 内建 PKCE 校验和授权码一次性）

#### Scenario: 授权码重用被检测
- **WHEN** authorization code 被重用
- **THEN** 撤销已发 token（node-oidc-provider 内建重放检测）

### Requirement: Token 类型隔离
OAuth access_token SHALL 用独立 `audience` + `type`（与管理员会话 JWT 不同），`UnifiedAuthGuard` / `verifyToken` / introspection 三处 SHALL 双向拒收。

#### Scenario: OAuth token 不能调管理 API
- **WHEN** OAuth access_token 直接调用 `/api/manage/*`（非 MCP）
- **THEN** 拒绝（audience 不匹配）

#### Scenario: 管理员 JWT 不能当 OAuth token
- **WHEN** 管理员会话 JWT 调用 `/mcp`
- **THEN** 拒绝（type 不匹配）

### Requirement: MCP Server（@modelcontextprotocol/sdk）
CMS SHALL 使用 `@modelcontextprotocol/sdk` 提供 `/mcp` 端点（Streamable HTTP transport），支持 `tools/list`（按 token scopes 过滤）和 `tools/call`（转发到管理 API）。SHALL 使用 MCP SDK 的 auth helpers 校验 Bearer token（→ node-oidc-provider introspection）。

#### Scenario: agent 发现工具
- **WHEN** agent 调用 `tools/list`（Bearer access_token）
- **THEN** 返回该 token scopes 允许的工具清单（含 JSON Schema 和 description）

#### Scenario: agent 调用工具
- **WHEN** agent 调用 `tools/call`（工具名 + 参数）
- **THEN** 授权走 `ManagedContentService.authorize`（per-model grants），执行操作，返回结果

#### Scenario: per-model grants 拒绝
- **WHEN** token 的 scopes 含 `platform:content:write`，但 explicit 模型未授权
- **THEN** 返回 403（scope ≠ 实际授权）

### Requirement: 站点内容管理工具（12 个）
MCP Server SHALL 提供 12 个工具：`cms_list_models`、`cms_get_model`、`cms_create_model`、`cms_replace_candidate`、`cms_activate_model`、`cms_deactivate_model`、`cms_list_records`、`cms_get_record`、`cms_create_record`、`cms_update_record`、`cms_delete_record`（归档语义，含 expectedRevision）、`cms_set_record_visibility`（含 expectedRevision）。工具 JSON Schema SHALL 从管理 API DTO 推导（字段类型用 `CONTENT_FIELD_TYPES`，分页用游标）。

#### Scenario: agent 创建并激活模型
- **WHEN** agent 调用 `cms_create_model` → `cms_activate_model`
- **THEN** 创建候选定义并激活，返回生效定义

#### Scenario: agent 创建文章记录
- **WHEN** agent 调用 `cms_create_record`（含 modelKey、recordKey、values、expectedDefinitionRevision）
- **THEN** 创建记录，返回 recordKey 和 revision

#### Scenario: 归档记录
- **WHEN** agent 调用 `cms_delete_record`（含 expectedRevision）
- **THEN** 归档记录（软删除），revision 冲突返回 `CONTENT_REVISION_CONFLICT`

### Requirement: Token 生命周期
SHALL 配置：access_token 1h、refresh_token 30d（轮换 + credentialVersion 耦合）、authorization_code 60s（一次性 + 重放检测）。改密码/改凭据 SHALL 使所有 OAuth token 失效（grant 级撤销）。

#### Scenario: refresh token 轮换
- **WHEN** agent 用 refresh_token 续期
- **THEN** 旧 refresh_token 失效，返回新 access_token + 新 refresh_token

#### Scenario: 改密码后 token 失效
- **WHEN** 管理员改密码（credentialVersion 变化）
- **THEN** 所有 OAuth token 失效（grant 级撤销）

### Requirement: 审计
每次 `tools/call` SHALL 记录审计日志（who / what / when / result），复用现有 operation-log 体系。

#### Scenario: MCP 操作被审计
- **WHEN** agent 调用 `tools/call`
- **THEN** 审计日志记录操作者、工具名、参数、结果

### Requirement: mosaic-cms skill
SHALL 提供 `.agents/skills/mosaic-cms/SKILL.md`，教 agent 浏览器登录（不 POST 账号密码）、工具调用流程、常见场景（评估→建模型→发文章→查记录）、错误处理。SHALL 不复刻工具 schema（交给 `tools/list`），错误码 SHALL 引用真实值（`CONTENT_REVISION_CONFLICT` 等）。

#### Scenario: agent 按 skill 执行完整场景
- **WHEN** agent 加载 skill 并执行"建模型→发文章→查记录"流程
- **THEN** 通过 MCP 工具完成完整内容管理闭环

### Requirement: 闭环验证
SHALL 验证完整闭环：OAuth 端到端 → MCP 工具调用 → CMS API 执行 → 权限校验 → refresh 续期 → 审计 → 真实闭环。SHALL 验证 token 类型隔离和授权码重放检测。

#### Scenario: 真实闭环
- **WHEN** agent 通过 MCP 完成建模型→激活→发文章→查记录
- **THEN** 全程无手动 HTTP 调用，所有操作有审计记录
