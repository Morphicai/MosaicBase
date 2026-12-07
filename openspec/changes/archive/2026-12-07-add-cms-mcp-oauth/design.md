# Design

## Context

CMS 当前用管理员会话 JWT，无 OAuth Server 能力。管理 API 已就绪（约 30 个控制器域，`@Perm` 权限体系）。评审发现自研 OAuth 的坑（第一轮）和"用开源"的应用层责任被低估（第二轮）。

调研结论：**用成熟开源替代自研**，但**应用层责任不可回避**——token 隔离要改签发+校验两端、scope 要在 tools/call 强制、生命周期撤销要自己实现、Schema 来源要共享 contract。

## Goals / Non-Goals

**Goals:**
- agent 通过 OAuth 授权接入 CMS，通过 MCP 工具持续操作管理 API
- 用开源库规避 OAuth 协议坑，应用层责任（隔离/scope/撤销）自行实现
- 细粒度授权（OAuth scopes ↔ @Perm 权限）
- 完整闭环：授权 → 发现工具 → 调用 → 执行 → 结果 → 审计

**Non-Goals:**
- 不自研 OAuth 协议实现（用 node-oidc-provider）
- 不自研 MCP 传输层（用 @modelcontextprotocol/sdk）
- 不替换现有管理员会话认证
- 不做 OpenKnowledge/OKF 集成
- 不做第二层工具（消息/密钥/部署/用户）

## Decisions

### 0. 阶段 0：依赖兼容性 spike

**先做**：锁定 `node-oidc-provider` 和 `@modelcontextprotocol/sdk` 版本，验证与现有栈（NestJS 8 / Express 4 / TS 4.5）的兼容性：ESM/CJS、类型声明、Express/Nest 中间件顺序（全局 Guard、exception filter、body parser、global prefix 不会提前截断请求）。跑 `pnpm check:licenses`。

**产出**：最小 `authorize/token` + `initialize/tools/list` spike。

### 1. OAuth Server：node-oidc-provider（4 类适配 + 应用层责任）

**选择**：用 `node-oidc-provider`（OpenID Certified），但**应用层责任自行实现**。

**4 类 OIDC Provider 适配**：
| 适配点 | 接口 | 说明 |
|---|---|---|
| 存储 Adapter | 7 方法 → TypeORM（含 entity/migration/索引/原子语义） | 见 Decision 7 |
| 登录页 + consent 页 | `/interaction/:uid` → admin 登录 UI → `interactionFinished()` | bridge 到 admin-session |
| jwks 密钥 | `jwks` 配置 | 生成/管理 |
| client/user 校验 | `clients` / `findAccount` | client_id、用户身份 |

**应用层责任**（不可回避）：
- Token profile 表（Decision 2）
- scope enforcement（Decision 3）
- 生命周期撤销机制（Decision 4）
- Schema 单一来源（Decision 6）

### 2. Token 类型隔离（P0-1 修复）

**Token profile 表**：

| Token family | issuer | audience | payload type/token_use | 签名 | 允许入口 |
|---|---|---|---|---|---|
| **admin 会话** | CMS | `admin` | `type: "admin"` | jwt.secretkey | `/api/*`（管理 API）|
| **admin embed** | CMS | `mosaic-embed:<serviceKey>` | `type: "admin"` + `mosaicEmbed` | jwt.secretkey | `/api/auth/embed/*` |
| **OAuth access** | CMS | **固定 MCP resource identifier**（如 `https://cms.example.com/mcp`） | `type: "oauth_access"` | node-oidc-provider 签发 | `/mcp` |
| **OAuth refresh** | CMS | — | `token_use: "refresh"` | node-oidc-provider | `/oauth/token` |
| **ID token** | CMS | client_id | `type: "id"` | node-oidc-provider | OIDC userinfo |

**关键修正**（评审 P0-1）：
- OAuth audience 是 **固定 MCP resource identifier**（RFC 8707），**不是 client_id**
- 管理员 JWT 当前**没有** `type:"admin"` / `aud:"admin"` 字段——**必须同时改签发端和校验端**：
  - `AdminSessionService.sign`：加 `type: "admin"`、`aud: "admin"`
  - embed 签发：已有 `audience: mosaic-embed:<serviceKey>`
  - `verifyToken`：按 token family 校验 audience + type
  - introspection：按 family 区分

**三处双向拒收**：
- `UnifiedAuthGuard` / `verifyToken` / introspection
- `/mcp` 只接受 OAuth access token（拒绝 admin、embed、service、refresh、ID token、错误/缺失 audience/type）
- `/api/*` 只接受 admin/admin embed token

### 3. tools/call 强制 scope（P0-2 修复）

**选择**：每个工具声明唯一 `requiredScope`，`tools/call` 固定执行链。

**执行链**：
```
tools/call(cms_create_record)
  → 1. 校验 required scope（token scopes 含 platform:content:write？）
  → 2. 从 sub 重新加载当前用户、角色、权限（isCurrentCredential 校验）
  → 3. 调用 ManagedContentService 公共方法（createModel/listRecords/saveRecord 等）
  → 4. 服务层 per-model 授权（authorize）
```

**关键修正**（评审 P0-2）：
- **不是"转发管理 API"**（内部 HTTP 会触发再认证），而是**进程内调用公共服务方法**
- `ManagedContentService.authorize` 是 private，但**公共方法**（`createModel`/`listRecords`/`saveRecord` 等）已内置授权调用——MCP 调用公共方法即可，授权自动执行
- 两层检查：**required scope**（consent 边界）+ **per-model grants**（数据授权）

**越权场景防护**：
- 用户有权限但 token 无 scope → 拒绝（required scope 检查）
- token 有 scope 但无 grant → 拒绝（per-model 授权）
- 两者都有才成功

### 4. 生命周期撤销机制（P1-1 修复）

**问题**：node-oidc-provider 不会自动监听 credentialVersion/来源纪元——这是应用自有状态。

**机制**：
1. **grant 持久化字段**：`credentialVersion` + 来源纪元快照（connection/binding/integration 版本）
2. **每次 refresh/introspection 时**：比对当前 credentialVersion 和来源纪元
3. **事件驱动撤销**：改密、重置、停用账号、连接禁用、解绑 → 触发 grant 撤销（`revokeByGrantId`）
4. **access token 立即失效**：refresh/introspection 时校验失败 → 标记 token 失效

**测试**：改密后旧 access 和 refresh 均失败；来源禁用后旧 access 和 refresh 均失败。

### 5. DCR 安全策略（P1-3 修复）

- **public client**：授权码 + PKCE S256，禁止 `plain`
- **redirect URI**：仅允许受控 loopback（`http://127.0.0.1:<port>/callback`）或 HTTPS，禁止任意地址
- **allowlist**：grant_types（authorization_code、refresh_token）、response_types（code）、scopes（4 个）
- **DCR 限频**：存储配额 + 限频
- **consent 页**：展示动态 client 身份（client_name、redirect_uris）

### 6. Schema 单一来源（P1-5 修复）

**问题**：控制器请求体是 `unknown`，"从 DTO 推导"不可执行。

**选择**：共享 JSON Schema/contract，或控制器与 MCP 共用同一套 DTO Schema。

**实现**：
- 定义共享 `ContentModelDefinitionSchema`、`ContentRecordValuesSchema`（从 `managed-content.definition.ts` 的 `validateDefinition` 提取）
- MCP 工具的 `inputSchema` 引用共享 Schema
- 控制器和 MCP 用同一套 Schema 校验
- 12 个工具的 contract test（用真实 ManagedContentService）

### 7. TypeORM Adapter（P1-4 修复）

- **entity/migration**：OAuth 存储表（grant/token/client）
- **唯一键**：`grantId/uid/expiresAt` 索引
- **原子语义**：`consume/destroy/rotation` 用条件更新 + 事务（防并发）
- **清理任务**：过期 token 清理

**并发测试**：两个并发 code exchange 只能一个成功；并发 refresh/reuse 能撤销 grant；重启后状态不丢失。

### 8. 审计脱敏（P1-6 修复）

- **字段白名单**：`sub/client_id/grant_id/tool/modelKey/recordKey/status/failureCode/duration/requestId`
- **脱敏**：不记录完整 `values`/`result`（敏感/大体积）
- **失败策略**：审计写入失败 → 告警降级（不阻塞写操作，但记录失败）
- **测试**：成功、403、业务异常、日志写失败

### 9. Skill（已修复，保持不变）

- 浏览器登录（不 POST 账号密码）
- schema 交给 `tools/list`
- 错误码引用真实值

### 10. MODIFIED requirement（P1-7 修复）

保留原正文和 scenario，追加 Scene 5 条款。验证命令加 `openspec validate add-cms-mcp-oauth --strict`。

### 11. 稳定公开身份与持久化密钥

- 生产启用 OAuth/MCP 时显式配置固定 `MOSAIC_OAUTH_ISSUER` 与 `MOSAIC_MCP_RESOURCE_URL`；缺失时启动或启用检查明确失败，不用请求 Host 临时猜测安全标识。
- metadata 仅在受信代理边界使用转发头，公开 issuer/resource 始终以配置为准。
- JWKS 持久化在 Core 可读的受保护目录，单镜像位于 `/data`；私钥不打印、不进入仓库或审计。
- client/grant/token/JWKS 重启语义纳入测试；access token 可采用协议库支持的格式，MCP 授权以 introspection + resource + 应用当前状态为准，不强求所有 token 都是应用自签 JWT。

### 12. 单路径迁移与验收基线

- 当前手写 OAuth/MCP 闭环仅作为回归基线；正式协议库落地后必须重跑，不直接继承“已验收”结论。
- 允许在迁移过程中对照行为，但合并收口前删除旧 OAuth code/PKCE/grant/token 状态机、旧 MCP method switch 和仅供旧路径使用的分支；不增加运行时双协议兼容开关。
- 项目尚未发布稳定 OAuth/MCP 接口，可清理本模块开发 client/grant/token 后重新授权；不得触碰用户、角色、内容和其他模块数据。
- 回滚使用不可变旧镜像与迁移前备份，不通过保留双实现实现回滚。
- 最终验收包含官方 MCP client、Pi、Claude Code、三数据库迁移、单镜像/多容器公开入口和重启持久化。

## Risks

| 风险 | 影响 | 缓解 |
|---|---|---|
| 依赖兼容性（NestJS 8 / Express 4 / TS 4.5） | 集成失败 | 阶段 0 spike |
| token 隔离改造复杂度 | 签发/校验两端都要改 | token profile 表 + 按 family 校验 |
| tools/call 执行链复杂度 | 两层检查（scope + grants） | 公共服务方法已内置授权 |
| 生命周期撤销机制 | 应用自有状态 | 事件驱动 + grant 快照 |
| per-model grants 授权 | scope ≠ 实际授权 | tools/call 两层检查 |
| skill/文档漂移 | schema 过时 | schema 交给 tools/list |
| Host/issuer 或密钥重启漂移 | client 绑定错误、token 无法验证 | 固定公开配置 + 受信代理 + JWKS 持久化/重启测试 |
| 双协议路径长期共存 | 安全语义不一致、维护成本翻倍 | 同一回归基线验收后删除旧路径，不设运行时双协议开关 |

## Production closure addendum（v3）

### 13. 数据库与部署先行

OAuth migration 必须使用 `createPortableTables/dropPortableTables`；PostgreSQL 时间列使用 `timestamp`。验收必须真实执行三库 `up → down → re-up`，不能用 `synchronize:true` 代替。多容器把 issuer/resource/JWKS path 纳入显式环境合同，并为 JWKS 单独挂载最小权限卷。生产启用 OAuth/MCP 时必须显式提供 issuer/resource，包括本地 loopback 验收。

### 14. 协议安全失败语义

- MCP Bearer verifier 失败抛 SDK `InvalidTokenError`，由 auth middleware 生成 401 + `WWW-Authenticate`。
- introspection 保留库默认 public-client ownership，再叠加 Mosaic 当前状态。
- access token 强制 `type=oauth_access`，缺失也拒绝；MCP 每次重新确认 Client 当前状态。
- Adapter consume 冲突读取 grantId、撤销 grant 并抛 `InvalidGrant`，不得普通 500。rotation 使用事务或明确补偿，Provider 异步事件必须捕获 rejection。
- DCR 配额原子预留，来源限频只在受信代理边界使用网络元数据。

### 15. 管理员 interaction 与来源状态

复用现有管理员登录/SSO、altcha 和会话来源，不维护独立密码认证，也不创建随后丢弃的 Admin session。Consent 从已注册 Client 读取 client_name/client_id/redirect URI。Grant 保存 credentialVersion 与 connection/binding/integration epoch 和 identity link；access/refresh/introspection/MCP 共用当前来源解析器。Client/source/credential 撤销均级联 grant。

### 16. MCP transport 与错误归一化

`/mcp` 排除全局 body parser，由 SDK 读取 raw body、限制大小并处理 malformed JSON/Accept。Bearer 错误使用 HTTP 401；tools/call 内部不再承诺字面 HTTP 403/409：

- 未知工具/无效参数：JSON-RPC InvalidParams + 稳定 failureCode。
- scope/grant：MCP 权限错误，`data.httpStatus=403`。
- 业务冲突：`isError:true` + 稳定 failureCode。
- 未预期异常：InternalError + `MCP_INTERNAL_ERROR`，敏感细节只进受控日志。

Portal 为 `/mcp` 独立处理 SSE、长调用、取消与超时；502 不等同未写入。

### 17. 共享契约与审计

从 ManagedContent definition/values/revision 提取共享 schema 与 validator，在 Controller 和 MCP 调用前共同执行。cursor 只接受原样 opaque nextCursor，state 为 `visible/hidden/archived/all`。审计使用 `success/failed`、稳定 failureCode 和 requestId；Bearer 401 的可识别 tools/call 也记录，未验证身份字段留空。审计故障告警但不回滚内容。

### 18. 验收与提交顺序

按 N1 数据库/部署 → N2 OAuth 安全 → N3 身份生命周期 → N4 MCP 契约 → N5 审计 → N6 两种部署和真实客户端 → N7 独立复审/归档执行。关键回归进入仓库，不以 `.dev` 脚本、同容器 restart、预填 token 或 mock 绿替代 recreate、真实 OAuth 和真实内容服务验收。
