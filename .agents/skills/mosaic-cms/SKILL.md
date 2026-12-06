---
name: mosaic-cms
description: 通过 MCP 管理 Mosaic Base CMS 站点内容（建模型、发文章、管记录）。当用户提到"操作 CMS"、"管理站点内容"、"发布文章"、"创建内容模型"、"cms-admin.dev.morphix.app"时使用。需要先完成 OAuth 授权获取 token。
metadata:
  revision: "1"
---

# Mosaic CMS 管理

通过 MCP 工具直接操作 Mosaic Base CMS 的站点内容管理（`cms-admin.dev.morphix.app/site` 对应的 API）。

## 前置条件

1. CMS 实例运行中（如 `https://cms-admin.dev.morphix.app`）
2. 已完成 OAuth 授权（获取 access_token）
3. token 含对应 scopes（见下方权限说明）

## OAuth 授权流程

**浏览器登录**（不 POST 账号密码）：

1. **注册客户端**（首次）：
   ```
   POST /oauth/register
   { "client_name": "pi", "redirect_uris": ["http://127.0.0.1:<port>/callback"] }
   → 返回 client_id
   ```

2. **发起授权**：
   ```
   GET /oauth/authorize?client_id=...&redirect_uri=...&response_type=code
       &scope=platform:content:read platform:content:write
       &code_challenge=<PKCE-S256>&code_challenge_method=S256
   → 浏览器跳转管理员登录页
   ```

3. **用户在浏览器完成登录和授权**：
   - 复用现有管理员登录页（`/interaction/:uid`）
   - 登录成功后展示 consent 页（请求的 scopes）
   - 用户确认后重定向回 `redirect_uri?code=...`
   - **agent 只接收 localhost 回调的 token**

4. **获取 token**：
   ```
   POST /oauth/token
   { "grant_type": "authorization_code", "code": "...", "redirect_uri": "...",
     "code_verifier": "...", "client_id": "..." }
   → access_token + refresh_token
   ```

## 工具调用

### 发现工具
调用 `tools/list`（Bearer access_token），返回当前 token scopes 允许的工具。

### 常见场景

**场景 1：创建内容模型并发布文章**
```
1. cms_create_model        # kind=multiple, modelKey=articles, fields=[{key:title,type:text,localized:true,required:true}]
2. cms_activate_model      # expectedCandidateRevision=<from step 1>
3. cms_create_record       # recordKey=hello, values={shared:{},localized:{zh-CN:{title:"你好"},en-US:{title:"Hello"}}}
4. cms_set_record_visibility  # visible=true, expectedRevision=<from step 3>
```

**场景 2：查询现有内容**
```
1. cms_list_models         # 列出所有模型
2. cms_list_records        # 列出指定模型的记录（游标分页）
3. cms_get_record          # 获取单条记录详情
```

**场景 3：更新文章**
```
1. cms_get_record          # 获取当前 revision
2. cms_update_record       # values + expectedRevision + expectedDefinitionRevision
```

**场景 4：建模迭代**
```
1. cms_get_model           # 获取当前候选 revision
2. cms_replace_candidate   # 更新候选定义 + expectedCandidateRevision
3. cms_activate_model      # 重新激活 + expectedCandidateRevision
```

## 权限说明

| Scope | 能做什么 |
|---|---|
| `platform:content:read` | 读取模型和记录 |
| `platform:content:write` | 创建/更新/删除记录 |
| `platform:content-model:define` | 创建模型、更新候选定义 |
| `platform:content-model:activate` | 激活/停用模型 |

无权限的工具**不会出现在** `tools/list` 结果中。强行调用返回 403（required scope 检查）。

**per-model grants**：即使 token 有 `platform:content:write`，explicit 模型未授权时仍返回 403（两层检查：scope + grants）。

## 错误处理

| 错误 | 原因 | 处理 |
|---|---|---|
| 403 Forbidden | required scope 不足 | 重新授权，请求对应 scope |
| 403 Forbidden | per-model grants 未授权 | 在管理后台为模型分配权限 |
| 401 Unauthorized | access_token 过期 | 用 refresh_token 调用 `/oauth/token` 续期 |
| 400 invalid_grant | 授权码已用/过期、PKCE 不匹配 | 重新走授权流程 |
| 409 CONTENT_MODEL_EXISTS | modelKey 已存在 | 换一个 modelKey |
| 409 CONTENT_REVISION_CONFLICT | revision 冲突 | 先 cms_get_record 获取最新 revision |
| 409 CONTENT_RECORD_ARCHIVED | 记录已归档 | 不能修改已归档记录 |

## Token 续期

access_token 过期后：
```
POST /oauth/token
{ "grant_type": "refresh_token", "refresh_token": "...", "client_id": "..." }
→ 新 access_token + 新 refresh_token（旧 refresh_token 失效）
```

## 注意事项

- `modelKey`、`recordKey` 创建后**不可修改**（小写 slug）
- 新建记录默认**隐藏**，需调用 `cms_set_record_visibility` 设为显示
- 激活模型需要 `expectedCandidateRevision`（乐观锁，从 `cms_get_model` 获取）
- 更新记录需要 `expectedRevision` + `expectedDefinitionRevision`（乐观锁，从 `cms_get_record` 获取）
- `values` 分 `shared`（共享字段）和 `localized`（按语言字段），不混用
- 工具参数从 `tools/list` 的 JSON Schema 获取（skill 不复制会漂移的接口清单）
