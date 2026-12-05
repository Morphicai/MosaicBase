# Proposal

## Why

开发者和运维需要通过本地 agent（Pi / Claude Code）直接操作和控制 CMS 管理后台（`cms-admin.dev.morphix.app/site`），但当前 CMS 只支持管理员会话 JWT（用户名密码登录），agent 无法通过标准化的 OAuth 授权接入，也没有 MCP 工具封装——每次操作都要手写 HTTP 调用，无法自动发现能力、无法细粒度授权、无法持续操作。

## What Changes

- **OAuth Server（CMS 侧）**：补 OAuth 2.1 Authorization Server 能力（AS Metadata、Authorization、Token、Dynamic Client Registration、Protected Resource Metadata、Refresh Token），bridge 到现有管理员会话认证（用户浏览器登录授权 → agent 获取 token）。
- **MCP Server（CMS 侧）**：新增 `/mcp` 端点（streamable HTTP transport），把管理 API 包装为 MCP tools（`cms_list_models`、`cms_create_record`...），按 token scopes 过滤工具，`tools/call` 转发到管理 API。
- **Scopes ↔ 权限映射**：OAuth scopes 对齐现有 `@Perm` 权限体系（`platform:content-model:define` 等），实现细粒度授权。
- **mosaic-cms skill（agent 侧）**：操作指南教 agent 如何授权、发现工具、执行常见场景（建模型→发文章→管媒体）。
- **闭环验证**：OAuth 端到端（agent 授权→用户登录→token）→ MCP 工具调用 → CMS API 执行 → 权限校验 → refresh 续期 → 真实闭环（agent 通过 MCP 完成内容管理）。

## Capabilities

### New Capabilities

- `cms-oauth-server`: CMS 的 OAuth 2.1 Authorization Server（授权码 + PKCE、动态客户端注册、token 管理、scopes）。
- `cms-mcp-server`: CMS 的 MCP 端点（工具注册/发现/执行），把管理 API 包装为标准 MCP 工具。
- `cms-mcp-oauth-skill`: agent 侧操作指南（授权、工具调用、常见场景）。

### Modified Capabilities

- `developer-journey-docs`: 增加"通过 MCP 管理 CMS"场景（Scene 5）。

## Impact

- **新增**：`packages/core/src/system/oauth/`（OAuth Server）、`packages/core/src/system/mcp/`（MCP Server）、`.agents/skills/mosaic-cms/`（skill）
- **修改**：`packages/core/src/system/managed-content/managed-content-site.controller.ts`（暴露为 MCP 工具）、权限体系（scopes 映射）
- **复用**：现有 `@Perm` 权限体系、管理员会话认证、`api.dev.morphix.app` 的 OAuth 实现模式
- **验证**：OAuth 端到端 + MCP 工具调用 + 权限校验 + 真实闭环
