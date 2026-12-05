# Tasks

## 1. OAuth Server（CMS 侧，核心基础）

- [ ] 1.1 AS Metadata 端点 `/.well-known/oauth-authorization-server`（RFC 8414）
- [ ] 1.2 Protected Resource Metadata `/.well-known/oauth-protected-resource`（RFC 9728）
- [ ] 1.3 Authorization 端点 `/oauth/authorize`（授权码 + PKCE S256，复用管理员登录页）
- [ ] 1.4 Token 端点 `/oauth/token`（authorization_code + refresh_token）
- [ ] 1.5 Dynamic Client Registration `/oauth/register`（RFC 7591）
- [ ] 1.6 Token 校验中间件（Bearer → 管理员身份 + scopes）
- [ ] 1.7 Scopes ↔ @Perm 映射（platform:content:* → 工具授权）
- [ ] 1.8 Refresh Token 管理（轮换、过期、撤销 `/oauth/revoke`）

## 2. MCP Server（CMS 侧）

- [ ] 2.1 `/mcp` 端点（MCP streamable HTTP transport）
- [ ] 2.2 工具注册：站点内容 11 个工具（模型 CRUD + 记录 CRUD + 授权）
- [ ] 2.3 工具 JSON Schema（从管理 API DTO 推导）
- [ ] 2.4 `tools/list`（按 token scopes 过滤）
- [ ] 2.5 `tools/call`（转发到管理 API，返回结果）
- [ ] 2.6 工具 description（何时用、参数含义）

## 3. Skill（agent 侧）

- [ ] 3.1 `.agents/skills/mosaic-cms/SKILL.md`（授权、工具调用、常见场景）
- [ ] 3.2 场景示例：评估→建模型→发文章→查记录
- [ ] 3.3 错误处理指引（403 无权限、token 过期、参数错误）

## 4. 闭环验证

- [ ] 4.1 OAuth 端到端（agent 发起授权 → 用户浏览器登录 → token 获取）
- [ ] 4.2 MCP 工具调用（tools/list → tools/call → CMS API → 结果）
- [ ] 4.3 权限校验（无权限 token 调用 → 403；scopes 过滤工具）
- [ ] 4.4 真实闭环（agent 通过 MCP 完成：建模型→发文章→查记录）
- [ ] 4.5 refresh 流程（access_token 过期 → refresh_token 续期）

## 5. 文档与验收

- [ ] 5.1 更新 docs/DEVELOPER_JOURNEY.md（Scene 5：通过 MCP 管理）
- [ ] 5.2 更新 docs/SDK.md（MCP + OAuth 集成指南）
- [ ] 5.3 `pnpm check:docs` 通过
- [ ] 5.4 `openspec validate --specs --strict` 通过
