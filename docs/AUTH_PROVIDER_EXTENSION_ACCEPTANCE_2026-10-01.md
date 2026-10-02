# Provider Extension Protocol 验收记录

日期：2026-10-01。范围：Supabase Management OAuth 浏览器衔接、项目选择、加密保存与刷新，Runtime Probe，Auth0 M2M 只读发现。

## 本次真实环境结果

| 项目 | 实际结果 |
| --- | --- |
| Supabase OAuth start | 后台按钮发起 POST，API 加载 OAuth App 凭据，返回 PKCE 授权地址并设置 HttpOnly 浏览器绑定 Cookie |
| 浏览器授权与 callback | 真实浏览器授权后回到 API，再返回管理后台；callback 不要求浏览器携带管理员 Bearer |
| 项目选择 | 授权项目列表可读取，选择接口成功创建 managed Integration；Project Ref、项目 URL、issuer/JWKS、业务回调和显示名称已固定 |
| 管理凭据 | Access/Refresh Token 通过 AES-256-GCM Credential Store 保存；验收进程用 Credential Service 读取，只输出存在性与版本检查结果 |
| 真实 Token refresh | Supabase /v1/oauth/token HTTP 200；Credential Service 追加加密新版本，保存新 Token 后 /v1/projects HTTP 200，目标项目仍在 2 个授权项目之内 |
| 方法目录 | 管理后台 methods 接口 HTTP 200、完整目录 6 项；邮箱密码 enabled，其余 Google/Microsoft/Apple/GitHub/Phone disabled；没有导入或发布新 Connection |
| 自动获取 Publishable Key | API Keys 读取 HTTP 403，当前授权缺少所需 Secrets Read。配置发现仍成功，返回 publishable-key-required，后台提示补充 Key 或调整 App 权限后重新授权 |
| Supabase Runtime Probe | 使用已有测试项目 URL + Publishable Key，请求 /auth/v1/settings HTTP 200、status=ready；邮箱密码开启，其余 5 类关闭 |
| Auth0 M2M | 当前代码 Adapter 获取 Management Token，并分页读取 Connections/Clients；3 条 Connection、5 个 Application。测试登录 Application 的 3 条 Connection-Client 关系读取均 HTTP 200：Google 和两条密码路径 enabled，snapshot complete=true |
| 日志 | callback 的 URL 和 Query 中 code/state 已脱敏；实际请求日志检查没有发现未脱敏的 OAuth code |

**更正此前记录：** Auth0 的“0 条 Connection”来自把数组响应当作 connections.connections 统计，不能作为真实结果。本次通过实际 Adapter 的分页实现复测，为 3 条。

本次保留现有 Setup、管理员、用户和已发布配置；新增一个用于 OAuth 验收的 managed Supabase 来源，刷新只轮换该来源的管理凭据版本。没有重置数据库或修改上游登录开关。

## 本次修复与检查

- 回调从管理员 Bearer 保护的 Controller 分离；采用 state + 浏览器绑定 + 发起管理员当前有效性校验。
- 等待 state 存储成功再返回授权地址；授权与项目选择明确为两个阶段；错误浏览器、操作人或项目不消耗有效流程，轮询保持原有效期。
- OAuth 创建来源时保存固定项目运行配置和管理员填写的显示名称。
- URL 与结构化日志均脱敏 OAuth code/state/PKCE/流程句柄。
- Publishable Key 选择只接受正式 type=publishable 与 sb_publishable_ 值；回归复现并修复 legacy anon 位于数组前部时漏掉新 Key 的问题。
- pnpm dev:auth 通过 mx-env 注入 API 本地配置与可选根目录验收配置文件，不复制密钥值。
- 6 个相关 API suite、28 项测试通过，覆盖真实 Cache 的 TTL/原子消费、浏览器 callback HTTP、管理员停用、跨浏览器/跨操作人/越权项目、重放、权限不足及日志脱敏。
- API Nest build、后续 dev watch 编译通过；管理后台 production build 通过。未把 unit/mock 结果当作真实供应商验收。

## 能力边界与未完成项

- 本次真实 OAuth 授权、项目发现和 Token 刷新已通过；没有执行真实供应商撤销授权。本次新增来源尚缺运行 Publishable Key，Google 在上游也未开启，因此不构成 Supabase Google 登录验收。
- ProviderManagementAdapter / ProviderProbeAdapter / ProviderExtensionRegistry 契约和测试已存在；Nest 的管理注册与后台 OAuth 入口目前仍主要针对内置 Supabase/Auth0，不能据此声称任意第三方 OAuth 扩展已完成端到端验收。
- ManagementStatus / ManagementGrant 已有契约类型；服务失败目前主要落为 syncStatus=failed 和 provider_management_unavailable。标准化的权限不足、撤销、重新授权状态仍需落实；原 Integration 重连入口已于 2026-10-02 实现并真实验证，详见补充记录。
- 本次没有真实 MySQL 数据库验收。没有新增数据库结构，沿用现有统一 TypeORM 结构管理。

OpenSpec 的真实验收结果已记录；由于以上通用管理生命周期与扩展接线仍需收尾，本变更暂不归档。

## 复测与使用

### 2026-10-02：原来源重新授权补充

- 管理后台的 Supabase 来源「连接配置」新增「重新授权 Supabase」入口，向 start 传入原 Integration Key，后续项目选择被固定为原项目。
- 服务端保存并复核原 Integration ID/Key 与 Project Ref；原来源删除、替换、供应商不匹配或原项目未授权时拒绝，不新建来源作为替代。
- 管理凭据沿用原 credentialRef，追加加密版本并停用旧版本；重新授权不自动启用来源或改变 Realm 发布设置。
- 5 个 API suite、29 项测试通过，覆盖真实 SQLite 的 Integration/路径/Binding 不变、运行凭据保留、原管理凭据版本轮换与密文检查；包含目标缺失、被替换和越权项目拒绝。
- API dev watch 编译和后台 production build 通过；后台 workflow suite 的 4 项测试通过，包括新建与原来源重新授权请求目标的区分。
- 用户确认继续使用原 OAuth App，本地凭据未更换。本轮真实浏览器重新授权与后台更新已完成：原 managed 来源保持相同 Integration Key，管理凭据沿用原引用并追加至版本 3，当前总来源数量保持 3。
- 使用本轮已保存的管理 Token 只读复测 API Keys，HTTP 200，可取得 `type=publishable` / `sb_publishable_` Key，运行凭据已保存；此前 403 的读取缺口已解除。未打印任何 Token、Secret 或 Key 原文。
- 方法目录复测 HTTP 200、complete=true，共 6 项；邮箱密码开启，Google/Microsoft/Apple/GitHub/Phone 关闭。本次没有修改上游认证开关、导入 Connection 或自动发布。Auth Write 的上游写入功能与真实写入验收仍未实现，不能由 Secrets Read 的成功推断写入验收完成。

```sh
pnpm dev:auth
```

API 会读取包内 .env.local，并在存在时经 mx-env 加载根目录 .env.auth-e2e.local。可用 AUTH_DEV_ENV_FILE 改为其它本地配置文件。不要把密钥粘贴到终端输出或文档。

管理后台：http://localhost:8082/#/auth-console。
Supabase OAuth App 固定管理回调：http://localhost:8084/api/auth/onboarding/oauth/supabase/callback。

OAuth App 使用 Projects Read、Auth Read 做发现；自动获取 Publishable Key 另需 Secrets Read。管理授权不等于终端用户登录授权，发现不等于项目发布。

## 2026-10-02：当前项目缺少 Publishable Key 的提示修正

用户重新接入来源 `supabase-qdvtbohwmenyevootyhc-6cf22925`，发现成功但提示要求 Secrets Read。实际复测 API Keys 的 `reveal=false` 和 `reveal=true` 都是 HTTP 200：权限有效，Token 未过期，返回只有 `type=legacy` 的 anon/service_role 两条记录，没有 Publishable Key；本地运行凭据尚未保存。

根因是适配器将权限失败、缺 Key 和请求异常均折叠为 null，后台统一建议重新授权。现已区分缺 Key、权限不足、授权失效与上游异常：成功读取但没有 Publishable Key 返回 `publishable_key_missing`，提示先在当前项目 API Keys 页面创建；既有运行凭据在重新授权时保留，避免错误显示为缺失。仍只导入 `type=publishable` / `sb_publishable_`，不使用 legacy anon 或 service_role 替代。

本次 API 4 suite / 33 tests、后台提示 2 tests 通过，包含当前真实项目返回格式、403/401/未知响应分类、配置发现保留与现有运行凭据保留。未创建、轮换或删除上游项目 API Key，也未输出任何 Key/Token 原文。当前修复完成的是诊断与提示；真实运行凭据导入需要项目先存在 Publishable Key。

参考：[Supabase Key 类型与创建](https://supabase.com/docs/guides/getting-started/api-keys)、[创建 Key 的写权限](https://supabase.com/docs/reference/api/v1-create-project-api-key)。
