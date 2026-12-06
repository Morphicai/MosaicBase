# Design

## Context

CMS 当前用管理员会话 JWT，无 OAuth Server 能力。管理 API 已就绪（约 30 个控制器域，`@Perm` 权限体系）。本地已接入的 `morphix_dev` MCP 提供完整 OAuth 2.1 参照。评审发现 1 P0 + 9 P1（token 互认、consent 未设计、工具 Schema 错误等）。

调研结论：**用成熟开源替代自研**，规避全部已知坑。`node-oidc-provider`（OpenID Certified OAuth 2.0 AS）覆盖 token 隔离、refresh 轮换、授权码重放、grant 撤销；`@modelcontextprotocol/sdk` 覆盖 MCP 传输层和 OAuth 客户端。

## Goals / Non-Goals

**Goals:**
- agent 通过 OAuth 授权接入 CMS，通过 MCP 工具持续操作管理 API
- 用开源库规避 OAuth 协议坑（token 隔离、轮换、重放检测）
- 细粒度授权（OAuth scopes ↔ @Perm 权限）
- 完整闭环：授权 → 发现工具 → 调用 → 执行 → 结果 → 审计

**Non-Goals:**
- 不自研 OAuth 协议实现（用 node-oidc-provider）
- 不自研 MCP 传输层（用 @modelcontextprotocol/sdk）
- 不替换现有管理员会话认证（浏览器登录保持不变）
- 不做 OpenKnowledge/OKF 集成
- 不做第二层工具（消息/密钥/部署/用户，按需扩展）

## Decisions

### 1. OAuth Server：node-oidc-provider（开源，OpenID Certified）

**选择**：用 `node-oidc-provider`（3868★，OpenID Certified OAuth 2.0 AS）替代自研。

**理由**：
- **全部已踩的坑已覆盖**：token 类型隔离（audience/type）、refresh 轮换 + 重用检测、授权码一次性 + 重用检测（重用→撤销 grant）、grant 级撤销
- **协议完整性**：RFC 6749/7636/8414/7591/7009/7662/8707/9207/9449 全覆盖
- **OpenID Certified**：协议正确性有认证保证
- **规避评审 P0/P1**：token 互认、授权码重放、refresh 轮换全部内建

**我们只做 4 个适配**：

| 适配点 | 接口 | 说明 |
|---|---|---|
| **存储 Adapter** | `upsert / find / findByUid / findByUserCode / destroy / consume / revokeByGrantId` | 7 个方法 → 我们的 DB（TypeORM） |
| **登录页 + consent 页** | `GET /interaction/:uid` → 登录 UI → `provider.interactionFinished()` | bridge 到 admin-session |
| **jwks 密钥** | `jwks` 配置（私钥） | 生成/管理 JWT 签名密钥 |
| **client/user 校验** | `clients` / `findAccount` | 验证 client_id、用户身份 |

**它管 vs 我们管**：
```
node-oidc-provider 管：
  授权码生成/校验、PKCE、token 签发/轮换/撤销、grant 管理、协议端点、metadata
我们管：
  登录 UI（用户名密码）、consent UI（授权确认）、存储、用户/客户端校验
```

### 2. MCP Server：@modelcontextprotocol/sdk（官方）

**选择**：用 `@modelcontextprotocol/sdk`（13873★，官方）的 server + auth helpers。

**理由**：
- **不手写传输层**（评审 P2 明确）：Streamable HTTP、initialize、Mcp-Session-Id、notifications 全内建
- **Bearer 校验**：auth helpers 处理 token 验证
- **client 侧 OAuth 全自动**：discovery + PKCE + refresh（agent 端零代码）

**我们只做**：
| 要做 | 说明 |
|---|---|
| 工具注册 | 11 个站点内容工具（schema + description） |
| 工具执行 | `tools/call` → 转发管理 API |
| scopes 过滤 | `tools/list` 按 token scopes 过滤 |

### 3. Token 类型隔离（评审 P0 修复）

**选择**：OAuth access_token 用独立 `audience` + `type`，与管理员会话 JWT 三处双向拒收。

**实现**（node-oidc-provider 内建 + 我们的校验层）：
- access_token：`aud: <client_id>`、`type: "oauth_access"`（node-oidc-provider 签发）
- 管理员会话 JWT：`type: "admin"`、`aud: "admin"`（现有 admin-session）
- `UnifiedAuthGuard` / `verifyToken` / introspection **三处双向拒收**

### 4. Scopes ↔ @Perm 映射（修正）

**选择**：OAuth scopes 映射 `@Perm` 权限键，但**授权判定复用 `ManagedContentService.authorize`**（不是只查 scope）。

**理由**（评审 P1-3）：站点记录路由是 `@AllowNoPerm`（per-model grants），持 `platform:content:write` 的 token 会在 explicit 模型上吃 403。`tools/call` 必须走服务层授权，scope 只做 `tools/list` 过滤。

**映射表**：
| Scope | tools/list 过滤 | tools/call 授权 |
|---|---|---|
| `platform:content:read` | cms_list_models/get_model/list_records/get_record | ManagedContentService.authorize |
| `platform:content:write` | cms_create/update/delete_record/set_visibility | ManagedContentService.authorize |
| `platform:content-model:define` | cms_create_model/replace_candidate | ManagedContentService.authorize |
| `platform:content-model:activate` | cms_activate/deactivate_model | ManagedContentService.authorize |

**有意排除**：`platform:content-model:grant`、`platform:content:publish`（不在 4 scopes 内，声明排除）。

### 5. 工具 Schema 修正（评审 P1-4）

按真实 API 修正 4 处必错参数：

| 工具 | 修正 |
|---|---|
| `cms_delete_record` | 补 `expectedRevision`（必填）；语义改为"归档"（软删除，`CONTENT_RECORD_ARCHIVED`） |
| `cms_set_record_visibility` | 补 `expectedRevision`（必填） |
| `cms_list_records` | 改为游标分页（`cursor`/`limit`/`state`，非 `page`/`pageSize`） |
| `cms_create_model` | 字段类型改为 `CONTENT_FIELD_TYPES`（text/textarea/link/boolean/number/select/date/image/video/audio/file，无 richtext）；补 `options`（select 必需）、`filterable` |

**新增工具**：`cms_replace_candidate`（`PUT models/:modelKey/candidate`，define 权限）——建模迭代需要。

### 6. 生命周期（评审 P1-2）

| token | TTL | 机制 |
|---|---|---|
| access_token | 1h | JWT，node-oidc-provider 签发 |
| refresh_token | 30d | 轮换（旧撤销，新的签发）；**绑定 `credentialVersion`**（改密码→失效）|
| authorization_code | 60s | 一次性；重用 → 撤销整个 grant |
| session | 跟随 admin-session | 来源纪元（connection/binding/integration）变化 → 失效 |

**授权码重放**（node-oidc-provider 内建）：重用 → 撤销已发 token。

### 7. 审计落点（评审 P1-7）

每次 `tools/call` 记录审计日志（who / what / when / result），复用现有 `operation-log` 体系。

### 8. Skill 修正（评审 P1-5/P1-6）

- **浏览器登录**（不 POST 账号密码）：agent 只接收 localhost 回调，登录在浏览器完成
- **schema 交给 `tools/list`**：skill 只教流程（配置 server URL → 浏览器授权 → 用工具），不复刻工具参数
- **错误码引用真实值**：`CONTENT_REVISION_CONFLICT`（非 `CONTENT_RECORD_CONFLICT`）

## Risks

| 风险 | 影响 | 缓解 |
|---|---|---|
| node-oidc-provider 与 NestJS 集成 | Koa 风格，需适配层 | `provider.callback()` 挂 Express/NestJS；社区有集成方案 |
| 登录页 bridge 复杂度 | consent/会话衔接 | 复用 admin-session 登录，interaction 结果回填 |
| 存储 Adapter 实现 | 7 方法映射到 TypeORM | 参考 memory_adapter.js 范本 |
| per-model grants 授权 | scope ≠ 实际授权 | tools/call 走 ManagedContentService.authorize |
| skill/文档漂移 | schema 过时 | schema 交给 tools/list，skill 只教流程 |
