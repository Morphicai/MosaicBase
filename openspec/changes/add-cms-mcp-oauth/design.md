# Design

## Context

CMS 当前用管理员会话 JWT（用户名密码登录 → `accessToken: Bearer ...`），无 OAuth Server 能力。管理 API 已就绪（约 30 个控制器域，`@Perm` 细粒度权限体系）。本地已接入的 `morphix_dev` MCP（`api.dev.morphix.app/mcp`）提供了完整的 MCP OAuth 2.1 参考实现（AS Metadata、PKCE、Dynamic Client Registration、Resource Indicators、DPoP）。

## Goals / Non-Goals

**Goals:**
- agent 通过 OAuth 授权接入 CMS，通过 MCP 工具持续操作管理 API
- 细粒度授权（OAuth scopes ↔ @Perm 权限）
- 完整闭环：授权 → 发现工具 → 调用 → 执行 → 结果

**Non-Goals:**
- 不替换现有管理员会话认证（浏览器登录保持不变）
- 不做 OpenKnowledge/OKF 集成（内容创作场景另议）
- 不做 MCP Prompts/Resources（首版只做 Tools）
- 不做第二层工具（消息/密钥/部署/用户，按需扩展）

## Decisions

### 1. OAuth Server：bridge 到现有管理员会话（自研轻量 AS）

**选择**：自研轻量 OAuth 2.1 Authorization Server，`/oauth/authorize` 复用现有管理员登录页面，授权后颁发 OAuth token（access + refresh）。

**理由**：
- 现有 `admin-session.service.ts` 的 JWT 签发机制可复用
- `api.dev.morphix.app` 的 OAuth 元数据提供完整参照（PKCE S256、动态注册、Resource Indicators）
- 不引入 Better Auth 的 OAuth Server（避免替换现有认证栈）

**替代方案**：用 Better Auth 的 OAuth Server 能力——但现有认证是自研 JWT，引入 Better Auth OAuth Server 需要桥接两套认证，复杂度更高。

**端点清单**：
```
/.well-known/oauth-authorization-server   AS Metadata（RFC 8414）
/.well-known/oauth-protected-resource     Protected Resource Metadata（RFC 9728）
/oauth/authorize                          授权码 + PKCE S256
/oauth/token                              authorization_code / refresh_token
/oauth/register                           Dynamic Client Registration（RFC 7591）
/oauth/revoke                             token 撤销
```

### 2. Scopes ↔ @Perm 权限映射

**选择**：OAuth scopes 直接映射 `@Perm` 权限键（如 `platform:content-model:define`），保留细粒度。

**理由**：
- 现有 `@Perm` 体系已成熟（`platform:content-model:define`、`platform:content-model:activate` 等）
- MCP 工具按 scopes 过滤（无权限的工具不出现在 `tools/list`）
- 避免粗粒度（`cms:read`/`cms:write`）丢失权限语义

**映射表**（第一层工具）：
| MCP 工具 | Scope |
|---|---|
| cms_list_models, cms_get_model | platform:content:read |
| cms_create_model | platform:content-model:define |
| cms_activate_model, cms_deactivate_model | platform:content-model:activate |
| cms_list_records, cms_get_record | platform:content:read |
| cms_create_record, cms_update_record, cms_delete_record | platform:content:write |
| cms_set_record_visibility | platform:content:write |

### 3. MCP Server：/mcp 端点 + streamable HTTP transport

**选择**：在 Core 新增 `/mcp` 端点，实现 MCP streamable HTTP transport，工具注册来自管理 API 控制器。

**理由**：
- MCP 2026-07-28 规范要求 OAuth 2.1 Resource Server + streamable HTTP
- 工具的 JSON Schema 从管理 API 的 DTO 推导
- Bearer token → 解析 scopes → 过滤工具 → `tools/call` 转发到管理 API

**实现**：
```
POST /mcp
  method: tools/list     → 返回 scopes 过滤后的工具清单
  method: tools/call      → 解析工具名 → 转发到管理 API → 返回结果
Authorization: Bearer <access_token>
```

### 4. 第一层工具范围：站点内容管理

**选择**：首版只做 `manage/content/site` 的 11 个工具（模型 CRUD + 记录 CRUD + 授权）。

**理由**：
- 对应 `cms-admin.dev.morphix.app/site` 的核心场景
- 工具数量可控，验证闭环足够
- 第二层工具（消息/密钥/部署/用户）按需扩展

### 5. Skill：操作指南 + 工具描述

**选择**：`.agents/skills/mosaic-cms/SKILL.md` 教 agent 授权、发现工具、执行常见场景。

**理由**：
- skill 是知识层（怎么做），MCP 是执行层（做什么）
- 工具的 description 决定 agent 何时调用，skill 提供端到端流程

## Risks

| 风险 | 影响 | 缓解 |
|---|---|---|
| OAuth Server 实现复杂度 | 授权码+PKCE+动态注册+refresh | 参照 api.dev.morphix.app 模式；先支持 authorization_code，refresh 后补 |
| Scopes 过滤遗漏 | 无权限工具被暴露 | 工具注册时绑定 scope，tools/list 强制过滤 |
| Token 泄露 | 未授权操作 | 短期 access_token + refresh 轮换 + 审计日志 |
| 工具描述不准确 | agent 误用工具 | 从 DTO 推导 schema；skill 提供场景示例 |
