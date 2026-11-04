# 真实 Slack 验收记录(slack-oidc-onboarding)

日期:2026-11-05。凭据、令牌、邮箱明文、Slack 用户 ID 全值均不记录;身份标识只保留前缀。

## 环境

- Core:开发实例(:8084,SQLite + memory 缓存,dist 运行);联调脚本 `scripts/auth-admin-invitation-feishu-e2e.mjs`(`E2E_PROVIDER=slack`)。
- Slack:真实工作区自建应用(manifest 建应用,scope `openid profile email`),授权端点 `https://slack.com/openid/connect/authorize`。
- 邮件:本地 Mailpit 沙箱。
- 重定向:Slack 拒绝 `http://localhost` 回调(`invalid redirect_uri` 实证);采用本机 TLS 终结代理 `https://localhost:8443 → http://localhost:8084`(mkcert 根 CA 签发的 localhost 证书,流量不出本机),Slack 白名单登记 `https://localhost:8443/api/auth/callback`。

## 结果:13/13 通过(任务 2.1)

| 步骤 | 结果 |
| --- | --- |
| 管理员登录 | PASS |
| 管理域 Realm 发现 | PASS |
| 身份域白名单登记 `oidc-verified-email` | PASS |
| Slack Connection 创建/复用(generic-oidc,密钥 write-only) | PASS |
| Connection 配置收敛(重定向地址同步) | PASS |
| Connection 绑定管理泳道(幂等) | PASS |
| 邀请创建/重发(token 轮换) | PASS |
| 邀请邮件投递 + token 提取(Mailpit) | PASS |
| 受邀邮箱验证码闭环 | PASS |
| SSO begin(管理泳道事务,host=slack.com) | PASS |
| 受邀人真实 Slack 授权 → sub 钉死 | PASS(invitation=accepted) |
| 钉死后管理域方式清单可读 | PASS |

数据库终态(脱敏):`op_admin_auth_identity` 新行 status=linked、issuer=`https://slack.com`、subject 为 Slack 用户 ID(前缀 `U09LUC…`);邀请行 status=accepted。审计链:`admin_sso_login` 成功。

## 负向实测(任务 2.2 的实证收获,超出计划)

首轮用与 Slack 账号**不一致**的邮箱发邀请后授权,实测严格匹配拒绝链:回调 403「该身份未绑定管理员账号」、审计 `admin_invitation_claim_mismatch` 只含 claimant 邮箱 digest(已核无明文)、随后 `admin_sso_denied`——证明缺失/不一致两条拒绝路径在真实 IdP 下均成立。错邮箱邀请行已撤销。

## 联调实证修正(本变更的额外产出)

1. **`oidc-verified-email` 证明源(规格级)**:管理完成泳道禁止声明 `loginDomains`(`oidc-domain-email` 的信任锚在管理域不可用),为 Slack 等显式签发 `email_verified` 的 IdP 新增 IdP 自证邮箱证明源;Driver 产出 + 准入白名单精确形态分支 + 单测(产出/拒产/篡改拒收)。
2. **Slack 拒绝 http://localhost 重定向**:D4 回退实证——本机 mkcert TLS 终结代理满足 HTTPS 要求,不经第三方隧道(ngrok 无凭据,localhost.run 类外部中继不引入)。
3. **配置更新端点是合并语义**:loginDomains 需显式置 `[]` 才能清除;脚本加「配置收敛」步骤保证复用幂等。
