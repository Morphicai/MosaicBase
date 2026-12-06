# Tasks

## 1. 集成 node-oidc-provider（OAuth Server）

- [ ] 1.1 安装 `node-oidc-provider`，配置 jwks 密钥（生成/管理）
- [ ] 1.2 实现存储 Adapter（7 方法：upsert/find/findByUid/findByUserCode/destroy/consume/revokeByGrantId → TypeORM）
- [ ] 1.3 配置 clients 校验（client_id、redirect_uris、grant_types、scopes）
- [ ] 1.4 配置 findAccount（用户身份校验 → bridge 到 admin-session）
- [ ] 1.5 登录页 + consent 页（`GET /interaction/:uid` → admin 登录 UI → `interactionFinished()`）
- [ ] 1.6 启用 features：PKCE、dynamicClientRegistration、resourceIndicators、revocation、introspection
- [ ] 1.7 生命周期配置：access 1h / refresh 30d（轮换 + credentialVersion 耦合）/ code 60s（一次性 + 重放检测）
- [ ] 1.8 Token 类型隔离（audience + type，与管理员会话 JWT 三处双向拒收）
- [ ] 1.9 NestJS 集成层（provider.callback() 挂 Express/NestJS，全局前缀 exclude `/.well-known/*`、`/oauth/*`、`/mcp`）

## 2. 集成 @modelcontextprotocol/sdk（MCP Server）

- [ ] 2.1 安装 `@modelcontextprotocol/sdk`，配置 Streamable HTTP transport
- [ ] 2.2 Bearer 校验（MCP SDK auth helper → node-oidc-provider introspection）
- [ ] 2.3 注册 12 个工具（11 个 + cms_replace_candidate），JSON Schema 从管理 API DTO 推导
- [ ] 2.4 `tools/list` 按 token scopes 过滤
- [ ] 2.5 `tools/call` 转发到管理 API（**授权走 ManagedContentService.authorize**，非只查 scope）
- [ ] 2.6 工具 description（何时用、参数含义、错误码）

## 3. 审计

- [ ] 3.1 每次 `tools/call` 记录审计日志（who/what/when/result）
- [ ] 3.2 复用现有 operation-log 体系

## 4. Skill（agent 侧）

- [ ] 4.1 `.agents/skills/mosaic-cms/SKILL.md`（浏览器登录、工具调用流程、错误处理）
- [ ] 4.2 场景示例：评估→建模型→发文章→查记录
- [ ] 4.3 **不复刻工具 schema**（交给 tools/list），skill 只教流程
- [ ] 4.4 错误码引用真实值（CONTENT_REVISION_CONFLICT 等）

## 5. 测试

- [ ] 5.1 存储 Adapter 单元测试（7 方法 + 过期/撤销）
- [ ] 5.2 Token 生命周期测试（access 过期→refresh 续期→refresh 轮换→credentialVersion 失效）
- [ ] 5.3 授权码重放测试（重用 → 撤销 grant）
- [ ] 5.4 Token 类型隔离测试（OAuth token 不能调管理 API，admin JWT 不能当 OAuth token）
- [ ] 5.5 scopes 过滤测试（tools/list 按 scopes 过滤；tools/call 走 authorize）
- [ ] 5.6 工具 Schema 测试（12 个工具的参数校验）

## 6. 闭环验证

- [ ] 6.1 OAuth 端到端（agent 授权 → 浏览器登录 → token 获取）
- [ ] 6.2 MCP 工具调用（tools/list → tools/call → CMS API → 结果）
- [ ] 6.3 权限校验（无权限 token → 403；per-model grants → 403）
- [ ] 6.4 真实闭环（agent 通过 MCP 完成：建模型→发文章→查记录）
- [ ] 6.5 refresh 流程（access 过期 → refresh 续期 → 轮换）
- [ ] 6.6 审计验证（所有 MCP 操作有审计记录）

## 7. 文档

- [ ] 7.1 更新 docs/DEVELOPER_JOURNEY.md（Scene 5：通过 MCP 管理）
- [ ] 7.2 更新 docs/SDK.md（MCP + OAuth 集成指南）
- [ ] 7.3 `pnpm check:docs` 通过
- [ ] 7.4 `openspec validate --specs --strict` 通过
