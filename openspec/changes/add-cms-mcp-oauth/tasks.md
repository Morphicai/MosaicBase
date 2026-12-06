# Tasks

## 0. 阶段 0：依赖兼容性 spike

- [x] 0.1 锁定 `node-oidc-provider` 和 `@modelcontextprotocol/sdk` 版本
- [x] 0.2 验证与现有栈兼容性（NestJS 8 / Express 4 / TS 4.5：ESM/CJS、类型声明、中间件顺序）
- [x] 0.3 验证全局 Guard/exception filter/body parser/global prefix 不会提前截断请求
- [x] 0.4 跑 `pnpm check:licenses`
- [x] 0.5 最小 spike：`authorize/token` + `initialize/tools/list`

## 1. Token 类型隔离（P0-1）

- [x] 1.1 Token profile 表（issuer/audience/type/token_use/签名/允许入口）
- [x] 1.2 管理员 JWT 签发端加 `type: "admin"` + `aud: "admin"`（AdminSessionService.sign）
- [x] 1.3 embed 签发端保持 `audience: mosaic-embed:<serviceKey>`
- [x] 1.4 `verifyToken` 按 token family 校验 audience + type
- [x] 1.5 introspection 按 family 区分
- [x] 1.6 OAuth audience 用固定 MCP resource identifier（RFC 8707）
- [x] 1.7 三处双向拒收（UnifiedAuthGuard / verifyToken / introspection）
- [ ] 1.8 Token 矩阵测试（admin/embed/oauth/refresh/id token + wrong/missing aud/type）

## 2. node-oidc-provider 集成

- [x] 2.1 安装 + jwks 密钥配置
- [x] 2.2 TypeORM Adapter（entity/migration/唯一键/grantId/uid/expiresAt 索引/过期清理）
- [ ] 2.3 Adapter 原子语义（consume/destroy/rotation 条件更新 + 事务；consume/ReplayDetection 已完成，跨模型 rotation 事务待补）
- [x] 2.4 clients 校验（DCR 安全策略：public client + PKCE S256 + 受控 redirect URI + allowlist + 限频）
- [x] 2.5 findAccount（bridge 到 admin-session）
- [x] 2.6 登录页 + consent 页（`/interaction/:uid` → admin 登录 UI → `interactionFinished()`）
- [x] 2.7 启用 features（PKCE、dynamicClientRegistration、resourceIndicators、revocation、introspection）
- [x] 2.8 生命周期配置（access 1h / refresh 30d / code 60s）
- [x] 2.9 NestJS 集成层（provider.callback() 挂 Express/NestJS，全局前缀 exclude）
- [x] 2.10 Resource Server metadata（`/.well-known/oauth-protected-resource/mcp` + 401 WWW-Authenticate）
- [ ] 2.11 生产显式 issuer/resource 配置 + 受信代理边界 + Host 注入测试
- [x] 2.12 JWKS 持久化、最小权限、日志脱敏与重启验证
- [x] 2.13 正式 provider 回归通过后删除手写 OAuth 协议状态机及旧路径专用分支

## 3. 生命周期撤销机制（P1-1）

- [x] 3.1 grant 持久化字段（credentialVersion + 来源纪元快照）
- [ ] 3.2 每次 refresh/introspection 时比对 credentialVersion + 来源纪元
- [ ] 3.3 事件驱动撤销（改密/重置/停用/连接禁用/解绑 → revokeByGrantId）
- [ ] 3.4 改密后旧 access 和 refresh 均失败（测试）
- [ ] 3.5 来源禁用后旧 access 和 refresh 均失败（测试）
- [ ] 3.6 停用账号、client 撤销后旧 access/refresh/introspection 均失败（测试）

## 4. MCP Server（@modelcontextprotocol/sdk）

- [x] 4.1 安装 + Streamable HTTP transport
- [x] 4.2 Bearer 校验（MCP SDK auth helper → introspection + audience/type 校验）
- [ ] 4.3 注册 12 个工具，JSON Schema 用共享 contract（Decision 6）
- [x] 4.4 `tools/list` 按 token scopes 过滤
- [x] 4.5 `tools/call` 强制 required scope（P0-2）
- [x] 4.6 `tools/call` 执行链：校验 scope → 从 sub 加载用户权限 → 公共服务方法 → per-model 授权
- [x] 4.7 工具 description（何时用、参数含义、错误码）
- [ ] 4.8 initialize/version/content negotiation/JSON/SSE/session/transport 错误测试
- [x] 4.9 官方 transport 回归通过后删除手写 JSON-RPC method switch 及旧路径专用分支

## 5. Schema 单一来源（P1-5）

- [ ] 5.1 定义共享 JSON Schema（ContentModelDefinitionSchema、ContentRecordValuesSchema）
- [ ] 5.2 控制器与 MCP 共用同一套 Schema
- [ ] 5.3 12 个工具的 contract test（真实 ManagedContentService）

## 6. 审计（P1-6）

- [ ] 6.1 字段白名单（sub/client_id/grant_id/tool/modelKey/recordKey/status/failureCode/duration/requestId）
- [x] 6.2 脱敏（不记录完整 values/result）
- [x] 6.3 失败策略（告警降级，不阻塞写操作）
- [ ] 6.4 测试（成功、403、业务异常、日志写失败）

## 7. Skill

- [x] 7.1 `.agents/skills/mosaic-cms/SKILL.md`（浏览器登录、流程指引、错误处理）
- [x] 7.2 场景示例：评估→建模型→发文章→查记录
- [x] 7.3 不复刻工具 schema（交给 tools/list）

## 8. 测试

- [x] 8.1 Adapter 单元测试（7 方法 + 过期/撤销）
- [ ] 8.2 Token 生命周期测试（过期→续期→轮换→credentialVersion 失效→来源禁用失效）
- [ ] 8.3 授权码重放测试（重用 → 撤销 grant）
- [ ] 8.4 Token 类型隔离测试（矩阵 + wrong/missing aud/type）
- [ ] 8.5 tools/call 强制 scope 测试（用户有权限但 token 无 scope → 拒绝；token 有 scope 但无 grant → 拒绝）
- [ ] 8.6 并发测试（两个并发 code exchange 只能一个成功；并发 refresh/reuse 撤销 grant）
- [ ] 8.7 工具 Schema 测试（12 个工具的参数校验）
- [ ] 8.8 SQLite/PostgreSQL 15/MySQL 8.0 实际迁移 up/down + 过期清理测试
- [ ] 8.9 Core/容器重启后的 client/grant/JWKS 持久化与秘密日志检查

## 9. 闭环验证

> 下列已勾选项是当前手写实现的迁移基线；正式协议库路径必须重新执行全部验收后才能归档。

- [x] 9.1 OAuth 端到端（agent 授权 → 浏览器登录 → token 获取）
- [x] 9.2 MCP 工具调用（tools/list → tools/call → 公共服务方法 → 结果）
- [ ] 9.3 权限校验（required scope + per-model grants）
- [x] 9.4 真实闭环（agent 通过 MCP 完成：建模型→发文章→查记录）
- [ ] 9.5 refresh 流程（access 过期 → refresh 续期 → 轮换；轮换与重放已验证，access 自然过期待验证）
- [ ] 9.6 审计验证（所有 MCP 操作有审计记录）
- [ ] 9.7 官方 MCP client + Pi + Claude Code 浏览器授权和真实内容闭环
- [ ] 9.8 单镜像/多容器公开 metadata、固定 resource、Portal 流式转发与重启验证
- [x] 9.9 确认旧手写 OAuth/MCP 协议路径已删除且无双生产入口

## 10. 文档

- [ ] 10.1 更新 docs/DEVELOPER_JOURNEY.md（Scene 5，保留原正文和 scenario）
- [ ] 10.2 更新 docs/SDK.md（MCP + OAuth 集成指南）
- [ ] 10.3 `pnpm check:docs` 通过
- [ ] 10.4 `openspec validate --specs --strict` 通过
- [ ] 10.5 `openspec validate add-cms-mcp-oauth --strict` 通过
