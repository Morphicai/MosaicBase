---
name: mosaic-cms
description: 通过 MCP 管理 Mosaic Base CMS 站点内容（建模型、发文章、管记录）。当用户提到"操作 CMS"、"管理站点内容"、"发布文章"、"创建内容模型"、"cms-admin.dev.morphix.app"时使用。需要先完成 OAuth 授权获取 token。
metadata:
  revision: "2"
---

# Mosaic CMS 管理

通过标准 MCP 工具管理 Mosaic Base 的站点内容。Agent 不接触管理员密码；用户在 Admin 完成密码或 SSO 登录和 Consent。

## 前置条件

1. CMS Core、Portal、Admin 正在运行。
2. 公开配置保持一致：
   - `MOSAIC_OAUTH_ISSUER=https://<Portal 公网地址>`
   - `MOSAIC_MCP_RESOURCE_URL=https://<Portal 公网地址>/mcp`
   - `MOSAIC_ADMIN_PUBLIC_URL=https://<Admin 公网地址>`
3. 当前 access token 含所需 scope；工具参数以实时 `tools/list` 为准。

## OAuth 授权

1. 首次使用时，客户端通过 Protected Resource Metadata 发现 AS，并执行 DCR：
   ```http
   POST /oauth/register
   Content-Type: application/json

   { "client_name": "pi", "redirect_uris": ["http://127.0.0.1:<port>/callback"] }
   ```
   客户端使用 public client + PKCE S256。
2. 发起 `/oauth/authorize`，携带 `client_id`、精确 `redirect_uri`、`response_type=code`、`code_challenge`、`code_challenge_method=S256`、所需 scope 和 MCP resource。
3. 浏览器进入 `/oauth/interaction/:uid`，再跳转到现有 Admin 登录。用户可复用密码/SSO 会话，完成 Consent；Agent 不代替用户提交密码。
4. 浏览器仅向已登记 loopback/HTTPS redirect URI 返回 authorization code。
5. token 请求使用 **application/x-www-form-urlencoded**，不是 JSON：
   ```text
   grant_type=authorization_code
   code=<code>
   redirect_uri=<精确 callback>
   code_verifier=<本次 PKCE verifier>
   client_id=<DCR client_id>
   resource=<MOSAIC_MCP_RESOURCE_URL>
   ```

标准客户端应让 OAuth 管理器处理 discovery、DCR、PKCE、token 保存和刷新，不要求 Agent 手工拼协议请求。

## 工具与权限

| Scope | 允许的工具 |
| --- | --- |
| `platform:content:read` | `cms_list_models`、`cms_get_model`、`cms_list_records`、`cms_get_record` |
| `platform:content:write` | `cms_create_record`、`cms_update_record`、`cms_delete_record`、`cms_set_record_visibility` |
| `platform:content-model:define` | `cms_create_model`、`cms_replace_candidate` |
| `platform:content-model:activate` | `cms_activate_model`、`cms_deactivate_model` |

`tools/list` 只显示 token 已授权的工具。强行调用时还必须通过实时用户权限和 per-model grant；工具隐藏不是安全边界。

## 常见场景

### 建模型并发布文章

1. `cms_create_model`：准备 kind、modelKey、label、fields。
2. `cms_activate_model`：使用返回的 `candidateRevision` 作为 `expectedCandidateRevision`。
3. `cms_create_record`：提供 `recordKey`、`values` 和当前生效定义的 `expectedDefinitionRevision`。
4. `cms_set_record_visibility`：使用记录当前 `expectedRevision`，将 `visible` 设为 true。

### 更新文章

1. `cms_get_record` 获取当前 revision 和 definitionRevision。
2. `cms_update_record` 同时提供 `expectedRevision` 与 `expectedDefinitionRevision`。

### 建模迭代

1. `cms_get_model` 获取候选 revision。
2. `cms_replace_candidate` 提供完整 definition 和 `expectedCandidateRevision`。
3. 再次 `cms_activate_model`。

### 分页

1. `cms_list_records` 的 `state` 只能是 `visible / hidden / archived / all`，默认 `visible`。
2. `limit` 为 1–50 的整数。
3. 下一页必须原样传入上一次响应的 opaque `nextCursor`，不要传裸 recordKey，不要改成 page/pageSize。

## 错误与恢复

Bearer transport 错误和工具错误不同，不能只看 HTTP 200：

| 错误 | 含义与恢复 |
| --- | --- |
| HTTP 401 `invalid_token` | token 无效、过期、撤销或 resource 错误。先用有效 refresh 续期；grant 失效则重新浏览器授权。 |
| JSON-RPC `INSUFFICIENT_SCOPE` | token 缺少 requiredScope。重新授权对应 scope，不盲目重试。 |
| JSON-RPC `CONTENT_ACCESS_DENIED` | 用户缺少 per-model grant。请管理员分配模型权限。 |
| JSON-RPC `CONTENT_INPUT_INVALID` | 按实时 tools/list 修正参数；检查 revision 类型、modelKey、recordKey 和 values。 |
| JSON-RPC `MCP_TOOL_NOT_FOUND` | 工具不存在或未按正确名称调用。 |
| `isError:true` + `CONTENT_REVISION_CONFLICT` | 读取最新 model/record revision 后重新提交，不覆盖他人更新。 |
| `isError:true` + `CONTENT_MODEL_EXISTS` | 换一个 modelKey。 |
| `isError:true` + `CONTENT_RECORD_ARCHIVED` | 记录已归档，不能继续修改。 |
| `MCP_INTERNAL_ERROR` | 查看服务端 requestId，按依赖健康状态恢复，不重复执行可能已完成的写操作。 |

长调用超时或 502 不代表未写入。先调用 `cms_get_record`/`cms_list_records` 查询真实状态，再决定是否重试；非幂等写操作不要自动重放。

## 注意

- 新建记录默认隐藏，需显式设置可见性。
- `cms_delete_record` 是软归档，不是物理删除。
- `values` 分 `shared` 和 `localized`，不要混用。
- Skill 不复制完整 schema；以实时 tools/list 为唯一工具契约来源。
