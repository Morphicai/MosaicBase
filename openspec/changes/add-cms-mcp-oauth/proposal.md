# Proposal

## Why

开发者和运维需要通过本地 agent（Pi / Claude Code）直接操作和控制 CMS 管理后台（`cms-admin.dev.morphix.app/site`），但当前 CMS 只支持管理员会话 JWT，agent 无法通过标准化 OAuth 授权接入，也没有 MCP 工具封装。

调研发现自研 OAuth Server 会踩已知的 5 个坑（token 互认、过期/续期、改密码失效、来源禁用失效、授权码重放）。评审发现 1 P0 + 9 P1。**用成熟开源替代自研**可规避全部已知坑。

## What Changes

- **OAuth Server（开源）**：用 `node-oidc-provider`（OpenID Certified OAuth 2.0 AS）替代自研。只做 4 个适配：存储 Adapter（7 方法 → TypeORM）、登录页 + consent 页（bridge 到 admin-session）、jwks 密钥、client/user 校验。
- **稳定公开身份**：生产显式配置 issuer 和固定 MCP resource；client/grant/JWKS 持久化，受信代理边界之外不信任 Host 转发头。
- **MCP Server（开源）**：用 `@modelcontextprotocol/sdk`（官方）的 Streamable HTTP + auth helpers。只做工具注册、工具执行、scopes 过滤。
- **Token 类型隔离**（评审 P0）：OAuth access_token 用独立 audience/type，与管理员会话 JWT 三处双向拒收。
- **Scopes ↔ 权限**：scopes 做 `tools/list` 过滤；`tools/call` 授权走 `ManagedContentService.authorize`（per-model grants）。
- **审计**：每次 `tools/call` 记录审计日志。
- **mosaic-cms skill**：浏览器登录（不 POST 账号密码）、流程指引（schema 交给 tools/list）。
- **单路径收口**：正式协议库通过同一回归基线后，删除手写 OAuth 协议状态机和 MCP JSON-RPC 分发，不保留双生产路径；开发 OAuth 数据可按模块清理并重新授权。

## Capabilities

### New Capabilities

- `cms-oauth-server`: CMS 的 OAuth 2.1 Authorization Server（node-oidc-provider + 4 适配）。
- `cms-mcp-server`: CMS 的 MCP 端点（@modelcontextprotocol/sdk + 12 工具）。
- `cms-mcp-oauth-skill`: agent 侧操作指南（浏览器登录、工具调用、场景）。

### Modified Capabilities

- `developer-journey-docs`: 增加"通过 MCP 管理 CMS"场景（Scene 5）。

## Impact

- **新增**：`packages/core/src/system/oauth/`（node-oidc-provider 适配）、`packages/core/src/system/mcp/`（MCP server）、`.agents/skills/mosaic-cms/`（skill）
- **依赖**：`node-oidc-provider`、`@modelcontextprotocol/sdk`
- **复用**：现有 `@Perm` 权限体系、admin-session 登录、`ManagedContentService.authorize`、operation-log 审计
- **验证**：OAuth 端到端 + MCP 工具 + 权限 + refresh + 审计 + 真实闭环 + Pi/Claude Code 标准接入 + SQLite/PostgreSQL/MySQL 迁移 + 单镜像/多容器重启
