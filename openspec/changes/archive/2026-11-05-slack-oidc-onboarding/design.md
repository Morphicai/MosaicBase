# Design

## Context

- feishu-live-verification 已闭环邀请制 SSO 钉死全链，联调脚本 `scripts/auth-admin-invitation-feishu-e2e.mjs` 覆盖「配置 → 邀请 → 邮件验证码 → SSO begin → 钉死断言」，但写死了 feishu-web 的 Connection 形态与白名单来源。
- Slack 是标准 OIDC（已核实）：issuer `https://slack.com`，发现文档 `https://slack.com/.well-known/openid-configuration`，scope `openid profile email` 下 id_token 携带 `email` + `email_verified`，`sub` 为 Slack 用户 ID（工作区级），授权/令牌/userinfo 端点齐备。
- generic-oidc 的邮箱证明通道（`oidc-domain-email`）：id_token/userinfo 的 email 域名命中 Connection 声明的 `loginDomains` 即产出证明，信任锚是管理员的域名声明；身份域 `trustedEmailSources` 仍需显式登记该来源。

## Goals / Non-Goals

**Goals:**
- 同一套邀请制全链在 Slack 上真实跑通，证明 generic-oidc 通道 + `oidc-domain-email` 证明路径的跨 IdP 通用性。
- 联调脚本 provider 参数化，后续新 IdP 联调零分叉。

**Non-Goals:**
- 不做 Slack 专属 Driver（标准 OIDC 足够；真暴露缺口再议）。
- 不做 Slack 工作区级 JIT / C 端接入（C 端另行立项）。
- 不改邮箱证明的信任模型。

## Decisions

### D1：Slack 走 generic-oidc，不立专属 Driver
发现文档 + 标准授权码 + PKCE + id_token 签名验证全部由既有 Driver 承担；Connection 的 `publicConfig` 声明 `issuer=https://slack.com`、受邀邮箱域名进 `loginDomains`（受邀邮箱域即采信域，邀请邮箱变则声明变），密钥走 write-only credentialRef。

### D2：脚本 provider 参数化而非分叉
环境变量 `E2E_PROVIDER=feishu|slack` 选择：Connection 创建载荷（driverKey/publicConfig/密钥字段）、白名单来源（`feishu-tenant-email` / `oidc-domain-email`）、授权页预期主机。链路其余步骤（邀请、验证码、轮询、断言）不变。飞书路径回归不受影响。

### D3：钉死主体 = sub（Slack 用户 ID）
issuer 恒为 `https://slack.com`，sub 为 `U…` 工作区级用户 ID——同一 Slack 用户跨工作区同 ID 不保证，但管理域邀请钉死场景锚定「该工作区该用户」已足够；team_id claim 不参与钉死（公开 claim，不增强安全性）。

### D4：已知不确定点与回退
Slack 文档未明示接受 `http://localhost` 重定向；若控制台拒绝，改用临时公网隧道或 staging 地址（届时同步换 Connection 的 redirectUri 与 Slack 侧白名单，脚本参数化已覆盖）。

## Risks / Trade-offs

- **nonce/claim 形态差异**：Slack 对 nonce 回显、token 端点认证方式（client_secret_post/basic）的支持以联调实测为准；失败即按根因修 Driver 或 Connection 配置，并在 verification.md 记录。
- **loginDomains 语义泛化**：声明公共邮箱域（如 hotmail.com）在语义上等于「采信 Slack 对该域任意邮箱的验证」——邀请认领仍要求邮箱精确匹配 digest，域名声明只是证明准入；这是管理员显式配置，风险可控且已审计。
