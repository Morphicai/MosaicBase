# 真实供应商验收记录：2026-09-29

本记录只报告已实际运行的链路。凭据由本地密钥来源注入测试进程，未写入文档或输出；测试使用独立 `auth-e2e` Realm/Domain、测试 Connection 和临时 SQLite 库。验收后本地 API 已停止，临时 SQLite 库与运行日志已清理；Auth0 专用 E2E 应用／测试账号保留供下次复验，Supabase 临时测试用户由脚本删除。

| 路径 | 结果 | 实际验证 |
|---|---|---|
| Auth0 Database OIDC | **通过** | 真实 Auth0 授权码回调、平台 HttpOnly Cookie、相同上游 subject 再登录同一 `userId`、刷新／退出、停用 Connection 后旧会话失效。 |
| Supabase 邮箱密码 → JWKS token exchange | **通过** | 真实 Supabase access token 经固定 issuer/audience/JWKS 验证、平台 Cookie、再次登录同一 `userId`、刷新／退出、停用后旧会话失效；测试用户已由脚本清理。 |
| Auth0 Google Social 原始 `iss + sub` | **未通过真实验收** | 测试租户存在 `google-oauth2` Connection，但管理 API 返回的配置未显示上游 Google OAuth Client ID/Secret，也未绑定测试应用。当前仅有签名 OIDC fixture 证明解析逻辑；没有真实 Google 回调。 |
| Supabase Google 原始 `iss + sub` | **未通过真实验收** | 项目公开 Auth settings 显示 Google 未启用；当前 Supabase access token Driver 不把 `user_metadata` 当成原始 Google 身份证明。 |
| Auth0 Google + Supabase Microsoft 同邮箱 | **未通过真实验收** | Supabase Auth settings 显示 Azure/Microsoft 未启用；现有 JWT 没有可核实的本次 Microsoft 原始 `xms_edov`。管理配置 API 对当前访问令牌返回 401，未修改该项目供应商设置。 |

自动化验收脚本已改为使用统一 Auth API，先检查平台管理员环境，再操作外部测试资源。孤立测试库使用一次性管理员密码；当前仓库真实 E2E 环境文件里的 `AUTH_E2E_ADMIN_PASSWORD` 项为空，因此不能用于现有持久后台账号。

## 可重复的自动验收门禁

`auth-provider.http.sqlite.spec.ts` 现在以 Nest HTTP、真实 Provider Runtime、Memory Cache、SQLite 身份目录和平台 Session 组成一条本地闭环。上游 Google discovery/token/JWKS 是受控 fixture；ID Token 用测试私钥签发，平台仍执行真实的 JWKS 签名、issuer、audience、nonce 验证。它检查两条 Google Connection 的同一 `sub` 和邮箱变化只创建一个平台用户、Cookie 与 session、重放拒绝、同邮箱但不同 `sub` 进入待关联且不签会话，以及错误签名／audience／nonce 不创建用户或会话。`pnpm test:auth-integration` 同时运行该用例、Provider Runtime 签名测试、SQLite 身份归属测试和资源策略 HTTP 测试；根目录 `pnpm test:e2e` 现在调用此套件，不再空跑。该套件已接入 `auth-local-password-e2e.yml` 的 PR 自动门禁，运行不需要外部租户或密钥。

手动触发的 `auth-provider-e2e.yml` 仍负责真实 Auth0 Database OIDC 与 Supabase 密码 token exchange；现已在独立 SQLite 库上先运行同一套 TypeORM 迁移，再启动 API，脚本仅需 API 而无需启动 C 端 Portal。此工作流需要 GitHub Secrets 中的测试管理员及供应商配置。**本地 fixture 通过不代表真实 Google Social 回调通过**；3.3 继续待验收，Microsoft 原始证明和短信路径也仍未交付。

平台对外部证明保持 fail-closed：只有经过固定 Google ID Token 的直连 Google，或管理员固定 `google-oauth2` Social Connection 且回调经 Auth0 签名验证时，Adapter 才可能输出 Google 规范 subject。Supabase 普通 access token 即使包含 `email_verified`、`user_metadata`，也不输出跨 Provider 邮箱证明。Domain Policy 默认不开自动关联，且目标账号已有独立密码凭据时仍要求新近重新认证旧账号。

完成剩余真实验收需要：测试环境的 Google OAuth Client 配置与可互动的测试 Google 账号；若要验收 Microsoft，同一测试环境还需启用 Azure/Microsoft、配置原始 `xms_edov`，并让 Adapter 能安全取得本次原始证明。届时对照两条 Connection 的原始 subject、邮箱来源、会话 `userId` 与冲突分支，不把供应商内部用户 ID 当作 Google `sub`。

依据：[Google OIDC `sub` 和邮箱说明](https://developers.google.com/identity/openid-connect/reference)、[Auth0 账号关联要求双方认证](https://auth0.com/docs/manage-users/user-accounts/user-account-linking/link-user-accounts)、[Supabase Azure 的 `xms_edov` 建议](https://supabase.com/docs/guides/auth/social-login/auth-azure)。

## 2026-09-30 真实供应商复验

使用已配置的 Auth0 provisioner 与 Supabase 项目凭据，在独立 SQLite 库执行同一套 **16 个 TypeORM 迁移**，以一次性管理员启动隔离 API。随后运行现有 `scripts/auth-provider-real-e2e.mjs`，**Auth0 Database OIDC 与 Supabase 密码 token exchange 均通过**：真实上游认证、平台 Cookie、再次登录同一 `userId`、刷新、退出和停用 Connection 后旧会话失效。隔离 API 已停止，当前 dev 数据库未参与本轮复验。本机脱敏执行摘要在 `tmp/auth-provider-recheck/report.json`。

同一隔离 API 上，Optimus CLI 的管理员登录（HTTP 201/code 200）、控制面 summary（200）、显式 Auth0 Connection begin（redirect）与 Supabase Connection begin（credential-request）均通过。**真实回调和 token 交换的完整断言仍由现有 E2E 脚本执行**，不能把 CLI begin 单独描述为完整 Provider 登录。

Auth0 路径复用专用 E2E Database 用户；现有脚本会更新该用户密码并轮换 `morphix-e2e-platform` 测试 Application 的 Secret，这些是本轮对外部测试租户的实际修改。Supabase 路径使用 provisioner 新建临时用户，脚本结束时删除。虽然环境文件包含 `AUTH_E2E_SUPABASE_TEST_EMAIL/PASSWORD` 键名，实际值为空；因此**未验证以前那一个 Supabase 测试账号仍能登录**。不要求用户把账号或密钥值发送到对话。

本轮没有测试 Auth0 Google Social、Supabase Google 或 Microsoft 原始身份证明。上表对应的未通过状态与 3.3 待办保持不变。
