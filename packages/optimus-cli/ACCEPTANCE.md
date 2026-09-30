# 首版实际验收：2026-09-29

## CLI 自身

`pnpm --filter @optimus/cli test`：原首版 **14 项通过**；增加配置模板与普通 Chrome 接回后为 **16 项通过**。真实 Node CLI 子进程对受控 HTTP fixture 验证密码登录、多步 SDK 调用、跨进程 Cookie、actor/target 隔离、管理员 Bearer 持久化与清除、一次性 Bearer 注入、HTTP 拒绝与状态断言、Cookie 域／路径、外部重定向不跟随、超时、参数拒绝、本地状态恢复、并发命令不丢失 Cookie 更新和敏感字段脱敏；新增用例验证 JSON 环境引用模板及真实 Chrome → CLI Cookie 接回。Auth SDK 原有 **10 项测试通过**。

这些用例验证 CLI 的行为，登录 fixture 不是 dev 数据库或真实供应商。

## 当前 dev API

CLI 默认连接 `http://localhost:8084`，服务器返回 `environment=dev`。由 Agent 临时组合并执行 **10 条实际 CLI 调用，全部符合指定的 HTTP 状态**：

| 请求 | 实际结果 |
|---|---|
| `/api/health` | HTTP 200，`status=ok` |
| `/api/environment` | HTTP/code 200，dev，Cookie domain 为空 |
| `auth methods` | HTTP/code 200；当前只发布 `username-password`，用户名登录，注册开启；密码长度 8–128 |
| `auth session --as cli-acceptance-user` | HTTP/code 200，`authenticated=false` |
| 匿名 `/api/client-user/me` | HTTP/code 401，未携带 C 端 token 被拒绝 |
| 匿名 `/api/auth/control/summary` | HTTP/code 401，管理接口未认证被拒绝 |
| 未知 Realm 的 public-config | HTTP/code 404，没有回退默认 Realm |
| 未知 Connection 的 begin | HTTP/code 404，没有回退默认 Connection |
| `/api/public/articles?page=1&pageSize=1` | HTTP/code 200，返回 1 条 published 文章，分页 total/pageSize 均为 1 |
| 指定 `username-password` 的 begin | HTTP/code 200，返回 credential-request 与一次性 transactionId |

脱敏请求记录保存在本机 Git 忽略目录 `tmp/optimus-cli-acceptance/http-results.json`，每条带 requestId，可对照日志。例如公开文章请求 `31e5cd90-d038-4769-bcff-1c92feef5d39`；指定 Connection 的 begin 请求 `9ae7e959-6130-46e4-8d03-010c570868a7`。这些记录是本次运行证据，不是 CLI 内置场景。

## 环境问题与实际修改

第一次 `auth methods` 返回 500：当前 dev SQLite 缺 `op_auth_connection.method_kind`，库内也没有 TypeORM migration history。CLI 记录了该失败，未将 HTTP 交换完成误写成业务通过。

先停止本次启动的 API，使用 SQLite backup 保存 `tmp/optimus-cli-acceptance/dev-before.sqlite`，再以现有 `.env.local` 经 morphix-env 注入，执行仓库的统一 TypeORM `migration:run`。**16 个迁移通过，现有 ClientUser 迁移前后均为 5 条，正式账号标识为 0 条**。迁移阶段没有创建新测试用户，也没有改变已有管理员密码。随后用原 dev 配置重启 API，Auth 配置恢复 HTTP 200。

首轮基础检查的业务写入只有一次有效 begin，创建短期登录事务；第二轮登录验收的实际写入见下节。

## 当前 dev 密码登录闭环：已通过

Agent 临时组合 **19 条 CLI 命令／22 次实际 HTTP 请求**，断言全部通过。没有增加固定 CLI 场景引擎或 CI 步骤。

| 检查 | 实际结果 |
|---|---|
| 公开注册接口创建专用验收账号 | HTTP/code 200，`userId=6`，收到两条 HttpOnly Cookie |
| 下一 CLI 进程查询 session 和受保护的 me | 均 HTTP/code 200，指向同一 userId |
| 退出注册会话 | 退出 200；随后 me 返回 401 |
| 错误密码 | 401，后续 session 仍为匿名，没有签发会话 |
| Auth SDK 密码登录 | 配置 → begin → complete → session 共 4 个请求通过，返回同一 userId=6 |
| 登录后的下一 CLI 进程 | session authenticated=true，Cookie 正确复用 |
| 另一个 actor | session authenticated=false，没有串登录态 |
| 刷新平台 Cookie | 刷新与随后 session 均 200，收到新 Cookie，用户 ID 保持 6 |
| 重复注册相同用户名 | HTTP/code 409，没有创建第二个用户 |
| 最终退出 | session authenticated=false，me 401，本地两个 actor 状态已清理 |

测试账号为 `cli_acceptance_1790668533471`（昵称 `CLI acceptance 2026-09-29`），由正式注册 API 创建并留作本次证据。临时随机测试密码只存在于验收进程，未记录到文档或凭据文件。该轮结束时 dev 用户数为 **6**，原来的 5 个 userId 全部保留；正式用户名标识新增 1 条。该账号的 **3 条平台 Session 全部 revoked**，无本次 CLI 活跃会话。

脱敏过程记录在 `tmp/optimus-cli-acceptance/login-results.json`；注册 requestId 为 `41ecf133-8edc-4d25-8adc-e9d1f47f83d5`，重复用户名检查为 `653211c2-2dfe-4121-aba6-edb8c33fddb0`，最终未登录 me 为 `4767aa46-6f38-46e1-9b57-a9ff072b899f`。

### 配置判断纠正

| 现象 | 曾经的判断及原因 | 实际实现与处理 |
|---|---|---|
| 环境来源没有 AUTH_IDENTIFIER_LOOKUP_KEY | 根据生产部署的独立密钥要求，误认为 dev 也无法登录 | `readAccountIdentifierLookupKey()` 在非生产中按现有 CLIENT_USER_JWT_SECRET 稳定派生 dev 查找密钥；生产才强制独立配置。核对源码和正在运行的编译产物后，用现有 dev 配置完成真实登录，取消补密钥的前置条件。 |

CLI 没有新增密钥回退或改写服务端配置。判断配置缺失是否阻塞时，应同时核对实际解析函数、运行环境及真实 API 结果；配置来源存在与否并不能单独证明功能可用或不可用。

## 配置模板与浏览器接回的实际验证

`--body-template` 在进程内把 `{"$env":"KEY"}` 替换为本地注入值。请求实际包含正确字段，模板文件未改变，Secret 不出现在 CLI 报告中；runtimeSecretFields 等字段定义保留为可读配置元数据。Google 的 Plan/Apply 示例已就绪，操作与缺少输入见 [GOOGLE_SETUP.md](GOOGLE_SETUP.md)。

除受控 fixture 的真实 Chrome 用例外，还使用当前 dev 的正式密码注册接口准备一个 Chrome 平台会话，再执行 **6 条 CLI 命令**：浏览器接回、受保护 me、刷新、退出、再次尝试导入旧浏览器 Cookie、本地清理。实际签名平台 Cookie 接回成功，me/刷新保持 `userId=7`；退出后旧浏览器 Cookie 被真实服务拒绝，`data.imported=false`，本地原状态不被覆盖。导入过程中浏览器仍保持连接，验收结束后关闭此次专用测试浏览器。

此轮账号为 `cli_browser_1790671143335`（昵称 `CLI browser handoff 2026-09-29`），临时密码不持久保存；数据影响为新增 1 个专用账号，当前 dev 合计 7 个 ClientUser，原始 5 个仍保留。过程记录在 `tmp/optimus-cli-acceptance/browser-dev-results.json`。此轮验证平台 Cookie 传输与实际签名／撤销逻辑，**没有冒充真实 Google 授权验收**。

只读供应商检查确认 Auth0 Management API 可用、Google Connection 的 enabled_clients 为空；API 未返回自定义 Google Client ID/Secret，不由这个回包单独推断凭据是否配置。Supabase 公共 settings 返回 Google/Azure 关闭。结果见本机 `tmp/optimus-cli-acceptance/provider-readiness.json`；当前无对应 Provider MCP，Chrome MCP 亦未连接。

## 剩余边界

- 当前 dev 管理员测试密码来源仍为空；管理员 Bearer 登录及控制面修改只通过 CLI 自身的 HTTP fixture，不宣称真实管理员登录通过。这不阻塞已经完成的 C 端注册／登录验收。
- Google 上游 OAuth 配置与跨供应商原始身份证明仍沿用现有 Auth 验收记录的未完成状态。本 CLI 没有代替真实 Google 授权的能力。

## 2026-09-30 Auth0／Supabase 隔离复验

真实 Provider 脚本在独立 SQLite/API 上再次通过 Auth0 Database OIDC 与 Supabase 密码 token exchange。Optimus CLI 在同一隔离 API 上完成管理员登录、读取控制面 summary、显式 Auth0 begin（redirect）和 Supabase begin（credential-request）；每条 CLI 请求均返回预期 HTTP 状态。完整上游回调／交换、同 `userId`、刷新／退出和停用撤销由现有 E2E 脚本验证，见 [Provider 验收记录](../../openspec/changes/auth-account-identifier-ownership/provider-acceptance-2026-09-29.md#2026-09-30-真实供应商复验)。

此轮管理员密码是隔离环境的一次性值，不能推断当前 dev 后台已有可用管理员凭据。Supabase 使用临时用户，旧测试账号的邮箱／密码仍未配置，不在此轮验证范围。真实 Google Social 仍待验收。

## 2026-09-30 Auth Console 编辑闭环

检查编辑表单与后端控制面时发现三个实际问题：Auth0 Google Social 的 `methodKind=google`
会让页面错误生成直连 Google 配置；Supabase 的显式签名算法限制和本地密码 Policy 中未显示的
验证门槛会在无关编辑时被丢弃；通用 Axios 调试日志会打印新填的 Secret 与返回的 token。
已修正字段回填/保存路径和日志内容。后台管理 API 还会拒绝在同一 Google Connection 上
通过编辑切换直连/ Auth0 Social 来源。Google 的后台徽标只表示本地配置就绪，并提示需真实试登录。

Secret 轮换原先先停用旧版本再创建新版本，失败时会留下无活跃版本；现在将轮换与
Connection 的配置/版本更新放入同一 TypeORM 事务。旧版本写入失败可回滚的单元测试已通过。

验证结果：前端配置构造 4 项测试、实际表单点击提交 1 项测试、Axios 敏感日志 1 项测试通过；
后端控制面与 Credential 测试 **2 suites / 24 项**通过；后台和 API 均构建通过。隔离 API
使用测试数据经 CLI 执行 **10 步**，覆盖超管登录、写入 Credential、创建/绑定 Auth0 Google
Connection、不轮换 Secret 的编辑、读取持久化结果、轮换至 v2、拒绝切换身份来源及最终读取。
10 步均符合预期状态，Secret 引用稳定，测试服务已停止。脱敏记录位于本机 Git 忽略路径
`tmp/auth-editor-http-acceptance/report.json`。这是**编辑与凭据存储的验收**；测试
Auth0 Google 凭据是隔离环境的占位值，未把它计为真实 Google Social 回调通过。
