# 认证配置 MCP 验收

## 交付结果

dev 公共站点的默认登录域 `default-client` 使用 Supabase 测试项目 `qdvtbohwmenyevootyhc` 验证身份，由 Mosaic 签发站点会话。首页、Blog 和营销页通过官方 Auth SDK 共用以下方式。

| 登录方式 | MCP 方法键 | dev 真实登录及会话验收 |
| --- | --- | --- |
| 邮箱密码 | `email` | 通过 |
| Google | `google` | 通过 |
| Microsoft | `azure` | 通过 |

内置用户名密码仍可由平台配置。dev 唯一的绑定已暂停，直接发起该方式会被服务端拒绝。原验收域 `supabase-mcp-acceptance` 的公开方法为空。运维通过 Trellis 的 `mosaic-dev` 连接回读及发布方式，使用 auth scopes 与实时超级管理员校验。Microsoft 授权失败时，站内提示页提供返回和重试入口。

dev 运行版本为 `ef4bebae-callback-feedback`。Morphix 生产账号接入及 Mosaic C 端 OIDC 签发由独立变更承接。

## 实现与 dev 发布

- 实现提交 `67aa271877c6e5566d154344bfb768930fb28065`。Core 生产构建和 TypeScript 检查通过，8 个定向测试套件共 100 项通过。覆盖 OAuth scope、实时权限、无外部请求的配置回读、部分失败恢复、重放、撤销的 Realm 范围和第二种适配器的字段契约。文档检查及 `git diff --check` 通过。
- 使用 PostgreSQL 15 对 `1798600000000-AuthPublicationRevision.ts` 验证升级、重跑和回滚，原有绑定记录保留。dev 发布保留原 PostgreSQL 容器和挂载。发布前备份位于 `/opt/morphix-cms-dev/backups/pre-67aa2718-auth-mcp-20261215T063327Z`。
- dev 镜像 `mosaic-base/mosaic:67aa2718-auth-mcp`，`linux/amd64`，镜像 ID `sha256:2fb7d5f0515cf0bce9d85eef815485cff5b61ebc79c141aa24c0376d695e4b34`。基于上一版单镜像更新 Core 构建产物，其余角色沿用原产物。部署机校验了 15 个 Core 文件的清单。
- Core、Admin、Portal、默认站点、内容服务均健康。首页、Blog、营销页、菜单 API 和 Admin 站点导航入口检查通过。通过 Mosaic MCP 回读营销页部署 `23` 为健康，`/marketing/*` 审批仍生效。OAuth 元数据已公布 `platform:auth:read` 与 `platform:auth:write`。官方 Auth SDK 回读默认 Realm `default-client` 的方法为 `[]`，匿名会话无用户。

## 真实供应商验收

- Trellis Supabase MCP 已回读测试项目 `qdvtbohwmenyevootyhc`（`baibian_development`），状态为 `ACTIVE_HEALTHY`，可取得启用的公共客户端 Key。
- Mosaic MCP 的原有交付读工具可用。工作区连接的独立检查曾返回 HTTP 401。已在 Trellis 全局目录登记 `mosaic-dev`，由 Trellis 持有 OAuth，路由仅开放给 Codex。管理员完成同意后，新启动的 gateway 回读凭据 `valid`、连接 `ready`，工具目录含新增的五个认证工具。
- 通过 Trellis 托管的 Supabase MCP 取得公开客户端配置，再通过 Mosaic MCP 登记来源 `mcp-supabase-38b5766d84d71583f2d95201`（集成 `1`）。主动探测返回 `ready`，Google 的上游状态为 `enabled`、已部署驱动支持且配置探测通过。
- 通过 Mosaic MCP 创建独立 Realm `supabase-mcp-acceptance`（Realm `2`、身份域 `2`），发布 Google 绑定 `mcp-auth-9f81ab08f1afeb92485afac7bafeb9c9`，回读 `enabled=true`、revision `1`，默认 Realm 仍然返回 `methods: []`。
- 官方 Auth SDK 从隔离 Realm 发起 Google 登录，取得 Supabase 授权 URL，固定回调为 `https://cms.dev.morphix.app/api/auth/callback`，附一次性 state。
- 真实 Google 授权于 `2026-12-15T07:03:50Z` 完成。浏览器中的 Mosaic `/api/auth/session` 返回业务码 `200`、`authenticated: true`、已验证的供应商用户及 `realmKey: supabase-mcp-acceptance`。服务端独立回读确认同一次事务为 `consumed`，该 Realm 存在对应的有效 Mosaic 会话及验证后的外部身份。Mosaic MCP 探测也回读 Google `signIn: passed`。使用了 Supabase 测试项目已有的回调配置。
- 通过 Mosaic MCP 暂停同一测试绑定，revision 从 `1` 升到 `2`，回读 `enabled: false`。官方 Auth SDK 核对测试域和默认域均返回 `methods: []`，默认域与发布前一致。
- Mosaic MCP 使用指南已记录五个工具、来源与目标 Realm 选择方式、发布 revision 和命令重放规则。需要补测的条件见 [设计中的验收证据复用](design.md#验收证据的复用)。
- 本轮真实验收聚焦 MCP 发布的 Google 绑定、一次 Mosaic 回调、同 Realm 会话和 MCP 暂停。历史记录覆盖 [Google 回跳、会话刷新和退出](../../../../docs/history/auth/records/AUTH_PROVIDER_CONSUMPTION_ACCEPTANCE_2026-10-02.md#supabase-真实会话结果) 和 [Apple 发布可见性](../../../../docs/history/auth/records/AUTH_PROJECT_PUBLICATION_ACCEPTANCE_2026-10-03.md#当前-dev-的自动闭环)。

## dev 默认登录域发布

- Supabase 测试项目 `qdvtbohwmenyevootyhc` 的 Google 方式通过 Trellis 托管的 Mosaic MCP 发布到 `default-client`。回读 `enabled: true`、revision `1`。内置密码方式仍停用，隔离域 `supabase-mcp-acceptance` 的公开方式仍为空。
- 官方 Auth SDK 回读默认域的公开方式为 Google。独立 Edge 验收确认首页、Blog 和 `/marketing` 在 1440 px 和 390 px 均可打开带 Google 按钮的登录弹窗。首页点击 Google 发起了默认域的认证事务，授权目的地和固定 Mosaic 回调与来源配置一致。
- 服务端核对默认域的真实 Google 登录于 `2026-12-15T07:33:43Z` 完成。同一次回调事务为 `consumed`，已记录对应的验证身份和 Mosaic 会话。

## dev 默认登录域扩展

- `c4ad59aae3bb53f1577eee1d0420e4bbfc90169c` 为 Microsoft Supabase 授权请求加入 `email` scope，并让现有 MCP 发布工具支持 C 端 Realm 已有的内置用户名密码绑定。Core 构建、文档检查和 6 个定向套件共 45 项测试通过。
- dev 镜像 `mosaic-base/mosaic:c4ad59aa-login-methods`，镜像 ID `sha256:a5b6dd70c6f31b481d71148abdc043e2050ce470c1c5e882865a305ddc1145af`。Core 文件清单校验通过，五个服务回到健康状态，PostgreSQL 容器和挂载保留。发布前备份位于 `/opt/morphix-cms-dev/backups/pre-c4ad59aa-login-methods-20261215T072053Z`。
- Google、Microsoft（Supabase `azure`）和内置用户名密码均通过 Mosaic MCP 发布。默认域回读三个绑定均为 `enabled: true`、revision `1`。三个公开页面在桌面和移动端均展示这些方式。
- 官方 Auth SDK 使用临时用户名验收注册、退出、密码重新登录及最终退出。重新登录得到同一用户，Mosaic 会话属于 `default-client`。沿用已有内置密码策略。
- Microsoft 授权上游返回 HTTP `302` 至 `login.microsoftonline.com`，授权范围包含 `openid` 和 `email`，平台回调指向 `/api/auth/callback`。真实成功回调见后续验收。

## dev 切换 Supabase 邮箱密码

- 通过 Trellis 托管的 Mosaic MCP 复用 Supabase 测试来源，发布 `email` 方式到 `default-client`。新连接为 `mcp-auth-da7a1933dda6e2c5db3240594618cd2f`，绑定 revision `1`。随后通过同一 MCP 工具暂停内置 `username-password`，回读 `enabled: false`、revision `2`。Google 和 Microsoft 的绑定继续启用。
- Auth SDK 回读默认域仅有一个密码方式，表单标识为邮箱。独立 Edge 验证首页、Blog 和 `/marketing` 的邮箱密码表单及 Google、Microsoft 按钮。使用随机不存在的测试凭据验证拒绝分支，结果为 `invalid_credentials`，未签发 Mosaic 会话。
- 测试 Supabase 项目启用了邮箱确认。历史测试用户预置密钥返回 `401`，本轮真实登录使用已确认的 Supabase 邮箱。Mosaic MCP 于 `2026-12-15T07:37:58Z` 回读邮箱方式 `signIn: passed`。服务端确认同次表单事务为 `consumed`，`default-client` 存在对应的有效会话及验证后的 Supabase 身份。

## dev Microsoft 回跳与真实登录

- `default-client` 未配置成功回跳地址时，供应商返回的 `access_denied` 原先由 API 输出 JSON。修复提交 `ef4bebae036d86ecf65d073e7d39ff87f39baea6` 使用内置站点回跳页显示拒绝结果，沿用成功路径和显式回跳配置。Core 生产构建、文档检查及 4 个定向套件共 49 项测试通过。
- dev 已发布 `mosaic-base/mosaic:ef4bebae-callback-feedback`，镜像 ID `sha256:b33a6b7f2eed1dc89c5723132e0fca330ddc4a5e4bacabd38c57898d33fe0193`。五个服务健康，保留 PostgreSQL 容器和挂载。发布前备份位于 `/opt/morphix-cms-dev/backups/pre-ef4bebae-callback-feedback-20261215T074213Z`。
- 独立 Edge 在桌面首页和移动端 `/marketing` 发起 Microsoft 登录，以新事务模拟供应商返回 `access_denied`。API 返回 `302`，站内页显示「登录已取消」，可返回原页面或重新进入登录流程，未签发会话。历史拒绝日志只提供 `access_denied`，没有保留可区分同意页退出和 Microsoft Entra 租户策略的错误码。
- 真实 Microsoft 登录于 `2026-12-15T07:47:43Z` 完成。用户确认登录成功，Mosaic MCP 回读 `azure` 的 `signIn: passed`。服务端独立核对回调事务为 `consumed`，`default-client` 存在对应的有效 Mosaic 会话及验证后的 Supabase 外部身份。
