---
name: mosaic-cms
description: 通过 MCP 管理 Mosaic Base 自定义模型、内置博客和站点配置。开始 CMS 工作、获取 Agent 指导、发现内置分类、发布文章或修改站点配置时使用。需要先完成 OAuth 授权。
metadata:
  revision: "4"
---

# Mosaic CMS 管理

通过标准 MCP 工具管理 Mosaic Base 内容。Agent 不接触管理员密码；用户在 Admin 完成密码或 SSO 登录和 Consent。Skill 通过 MCP Resource 只读发布，后续更新以新的 revision 为准。

## 先获取实时指导

1. 调用 `cms_get_guidance`（“获取指导作为 Agent 的指导”），获取当前 scopes 对应的工作流和恢复规则。
2. 从结果的 `skill.uri` 找到资源，通过标准 `resources/read` 读取完整 Skill。
3. 使用 `tools/list` 获取当前工具 Schema；使用 `cms_get_model` 获取目标模型的 native schema、能力、revision 和 actions。
4. 不复制历史 Schema，不自报 `source`，不通过普通管理 API 绕过 MCP 权限。

Skill Resource：`mosaic://skills/mosaic-cms/SKILL.md`。Resource 只读；更新通过受审 Core 资产发布，没有远程 Skill 写工具。

## 前置条件与 OAuth

1. CMS Core、Portal、Admin 正在运行，公开 issuer、MCP resource 和 Admin URL 已正确配置。
2. 标准客户端执行 Protected Resource discovery、DCR、PKCE S256 和授权码流程。
3. 用户在浏览器完成 Admin 登录与 Consent，Agent 不接收管理员密码。
4. token 请求使用 `application/x-www-form-urlencoded`，回调必须与登记值精确一致。

### OAuth scopes

| Scope | 能力 |
| --- | --- |
| `platform:content:read` | 自定义模型/记录读取、内置分类和博客读取、通用指导 |
| `platform:content:write` | 自定义记录写入、内置博客创建/修订/归档/发布 |
| `platform:content-model:define` | 自定义模型候选定义 |
| `platform:content-model:activate` | 自定义模型启用/停用 |
| `platform:site:read` | 内置站点配置与导航菜单读取 |
| `platform:site:write` | 站点配置更新、导航菜单保存和语言影响预览 |
| `platform:service:read` | 服务目录、应用声明候选、域名映射与发布历史只读查询 |
| `platform:service:write` | 手动服务维护、应用声明登记/审批/启停/移除，以及域名映射预览/发布/审批/停用/回滚 |
| `platform:service:admin` | 仅限超级管理员：映射域站点身份（Site Login）登记/撤回，以及第一方同源 Admin ESMApp 批准/撤回 |

通用工具先按 scopes 判断可用性，再按目标模型检查精确 scope 和当前用户业务权限。站点配置还要求当前用户的 `platform:document:*`；博客要求 `platform:content:*`。工具隐藏不是安全边界。

旧 token 不会自动获得站点 scopes。遇到 `INSUFFICIENT_SCOPE` 时重新完成对应 Consent，不索取密码或改用管理 API。

## C 端认证配置

超级管理员可以为同一 MCP 客户端同意 `platform:auth:read`（回读）及 `platform:auth:write`（配置和发布）。工具每次调用时核对当前权限。

1. 用 `auth_list_setup` 获取来源、目标 Realm、适配器字段及固定回调地址。回读不发送外部请求。
2. 用 `auth_register_source` 按 `providerKind` 登记来源。Hosted Supabase 使用项目 ref 和公共客户端 Key。需要私密凭据的供应商沿用受保护的登记入口。
3. 用 `auth_probe_source` 检查一个来源。上游开启、驱动支持和真实回调是不同证据。
4. 验收时可用 `auth_create_client_realm` 创建隔离入口，再用 `auth_set_method_publication` 指定 Realm、命令 ID 和绑定 revision。供应商方式用 `sourceKey` 和 `methodKey`，已有内置用户名密码绑定用 `connectionKey: "username-password"`。启用、暂停及撤销共用这个工具。首次绑定的 revision 为 0。超时先回读；精确重放沿用原命令 ID。
5. 用明确配置目标 Realm 的官方 Auth SDK 发起登录，回调后读取可信会话。仅在 Supabase 缺少回调白名单时使用其管理后台补齐。

## 服务治理与域名映射

具备 `platform:service:read`、`platform:service:write` 的操作者可通过 `service_*` 与 `portal_domain_*` 工具管理服务目录、应用声明和 Portal 多域名映射。高风险动作单独使用 `platform:service:admin`，并要求每次调用时仍是超级管理员。

- `service_list`、`service_list_applications`、`service_get_application`、`portal_domain_list`、`portal_domain_history`：读取当前基线 ID、revision/version、候选指纹和历史记录。
- `service_upsert_manual` / `service_remove_manual`：维护手动登记服务（支持 `entryType: "zone"` 与 `portalVisibility: "mapped-only"`），禁止传入 `adminEsmApp`。
- `service_register_application`、`service_approve_application`、`service_set_application_enabled`、`service_remove_application`：按 `expectedServiceId`、`expectedRevision`、`expectedSourceRevision` 和 `expectedFingerprint` 管理声明式应用。传入 `esmAppEntries` 或 `trustEsmAppCode` 时同时要求 `platform:service:admin` 和超级管理员身份。
- `portal_domain_preview`、`portal_domain_publish`、`portal_domain_approve_request`、`portal_domain_disable`、`portal_domain_rollback`：按 `expectedVersion` 治理域名映射；`preview` 与 `publish` 不包含 `identity`。
- `service_revoke_esmapp`、`portal_domain_set_identity`：仅限具备 `platform:service:admin` 的超级管理员调用，用于撤回同源 Admin ESMApp 或登记/撤回站点身份。

## 自定义模型流程

1. `cms_create_model` 创建候选定义。
2. `cms_activate_model` 使用返回的 `candidateRevision` 激活。
3. `cms_create_record` 提供 `recordKey`、`values.shared/localized` 和 `expectedDefinitionRevision`。
4. 新建 multiple 记录默认隐藏，使用 `cms_set_record_visibility` 和当前 `expectedRevision` 设置可见性。
5. `cms_delete_record` 是软归档，需要当前 revision。
6. 更新时同时提供当前 `expectedRevision` 与 `expectedDefinitionRevision`；冲突先读取最新状态。

Singleton 固定记录键为 `_singleton`，不提供显隐或归档。

## 内置分类与博客流程

### 1. 发现模型和分类

- `cms_list_models` 查看 `builtin.blog.category` 与 `builtin.blog.article`。
- `cms_get_model` 获取 native create/update/list schema 和 `publish` action。
- `cms_list_records` 读取 `builtin.blog.category`，从记录中获取真实 `id/code/parentId`。
- 分类只读，不支持 create/update/archive。

### 2. 创建一种语言的内置草稿

调用通用 `cms_create_record`：

- `modelKey` 为 `builtin.blog.article`。
- 不传自定义 recordKey；文章 ID 由系统分配。
- 使用 `input`，不是自定义 `values`。
- 必需字段以实时模型描述为准，包括 commandId、title、HTML content、categoryId。
- `language` 必须是站点已启用语言。
- 创建译文时使用相同 `translationGroup`，每种语言单独创建和发布。
- 正文由现有 ArticleService 清理，不绕过 HTML 安全检查。

### 3. 修订、发布与归档

- `cms_get_record` 按返回的文章 ID 读取当前 editRevision，并从 `native.currentVersionId` 或 `native.currentVersion.id` 获取待发布版本 ID。
- `cms_update_record` 使用 `recordKey=<articleId>` 和 native `input.commandId/expectedRevision`。
- `cms_execute_record_action` 使用 `action=publish`，input 包含 commandId、当前 versionId 和 expectedRevision。
- `cms_delete_record` 使用 commandId/expectedRevision 执行内置文章归档，不是永久删除。
- 不把 publish 当作自定义 visibility。

长调用超时或 502 不代表未写入。先按 translationGroup 和语言查询真实状态；非幂等写操作不要自动重放。

## 内置站点配置流程

1. `cms_get_record` 使用 `modelKey=builtin.site.config`、`recordKey=_singleton`。
2. 保存返回的完整 config 和 revision/presentationRevision/policyRevision。
3. 只修改需要的名称、首页文案或 SEO，其他字段原样保留。
4. 通过通用 `cms_update_record` 的 native input 提交完整配置和当前 revisions。
5. 若禁用语言或删除文案，先通过 `cms_execute_record_action` 执行 `preview-language-impact`，再携带返回的 confirmation 更新。
6. 复读管理配置，并从公开站点接口验证。

站点 singleton 不支持 create、list、visibility 或 archive。

## 站点导航菜单

1. 用 `cms_get_record` 读取 `builtin.site.navigation` 的 `_singleton`，取得 `revision` 和有序 `native.items`。首次保存前用 `native.defaults` 核对既有入口，例如 Blog。
2. 用 `cms_update_record` 提交 `input.expectedRevision` 和完整的 `input.items`。原样保留未编辑项的完整对象，包括 `entry`、旧 `zoneKey` 或 `labelReference`。空列表会清空页头菜单。
3. 用获批名称添加应用链接，例如 `{ "label": "订单", "href": "mosaic://shop/orders" }`。保存后的 `href` 为应用内路径 `/orders`，`entry` 记录实际页面的 `zoneKey` 和安装 ID。未命名的获批页面可以使用 `{ "label": "订单", "href": "/orders", "entry": { "zoneKey": "demo-shop", "id": 42 } }` 这种形式。ID 和 key 以已核对的页面记录为准。
4. 只有 `zoneKey` 的旧条目待核对，访客暂时看不到。先用迁移备份核对原页面归属，再显式重新绑定。无绑定的 `/orders` 是当前域的字面链接。可以用 `mosaic://` 指向主站首页，外链使用 HTTPS。
5. 回读记录和访客页面，核对菜单深链。更新菜单后，页面继续按原 Portal 路由审批提供访问。

## 分页

- 自定义记录：`state=visible/hidden/archived/all`，`limit=1–50`，原样使用 `nextCursor`。
- 内置文章使用相同通用参数；适配器映射现有 page/pageSize。cursor 绑定模型、过滤条件和 limit，不可跨模型或修改过滤后复用。
- 内置分类也支持确定性通用分页。
- 不使用裸 recordKey 作为 cursor。

## 错误与恢复

| 错误 | 含义与恢复 |
| --- | --- |
| HTTP 401 `invalid_token` | token 无效、过期或撤销；先刷新，grant 失效则重新浏览器授权 |
| `INSUFFICIENT_SCOPE` | token 缺少目标模型 scope；重新授权，不盲目重试 |
| `CONTENT_ACCESS_DENIED` | 当前用户缺少业务权限或 per-model grant |
| `CONTENT_INPUT_INVALID` | 按 tools/list 与 cms_get_model 修正参数，检查 values/input 分支、UUID 和 revision 类型 |
| `CONTENT_CAPABILITY_UNSUPPORTED` | 读取模型 capabilities/actions，改用声明的能力 |
| `CONTENT_REVISION_CONFLICT` | 读取最新文章/记录 revision 后重新提交 |
| `SITE_REVISION_CONFLICT` | 重新读取站点完整配置和 revisions 后重新提交 |
| `SITE_MENU_CHANGED` | 读取最新菜单与 revision，合并编辑后重新提交 |
| `INVALID_SITE_MENU_TARGET` | 核对页面 ID、域名和深链。待核对的历史条目可原样保留或移除 |
| `MCP_TOOL_NOT_FOUND` | 工具不存在；检查实时 tools/list |
| `MCP_RESOURCE_NOT_FOUND` | Skill URI 不正确；通过 resources/list 重新发现 |
| `MCP_INTERNAL_ERROR` | 按 requestId 排查依赖；先查询真实状态，不盲目重试 |

工具结果需检查 JSON-RPC error 和 `isError:true`，不能只看 HTTP 200。
