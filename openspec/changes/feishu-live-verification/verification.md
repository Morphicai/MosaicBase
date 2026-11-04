# 真实租户验收记录(feishu-live-verification)

日期:2026-11-04。凭据、令牌、邮箱明文、open_id/union_id 全值均不记录;身份标识只保留前缀。

## 环境

- Core:开发实例(:8084,SQLite + memory 缓存),`nest start --watch`;联调脚本 `scripts/auth-admin-invitation-feishu-e2e.mjs`。
- 飞书:真实企业自建应用(企业自建、已发布版本),重定向白名单含平台回调地址;受邀人是该租户真实成员。
- 邮件:本地 Mailpit 沙箱(`AUTH_EMAIL_SMTP_REQUIRE_TLS=false` 显式豁免,见 .env.example 契约)。

## 结果:11/11 通过(任务 3.1)

| 步骤 | 结果 |
| --- | --- |
| 管理员登录 | PASS |
| 管理域 Realm 发现 | PASS |
| 身份域白名单登记 `feishu-tenant-email` | PASS |
| 飞书 Connection 创建/复用(密钥 write-only) | PASS |
| Connection 绑定管理泳道(幂等) | PASS |
| 邀请创建/重发(token 轮换) | PASS |
| 邀请邮件投递 + token 提取(Mailpit) | PASS |
| 受邀邮箱验证码闭环 | PASS |
| SSO begin(管理泳道事务) | PASS |
| 受邀人真实飞书授权 → sub 钉死 | PASS(invitation=accepted) |
| 钉死后管理域方式清单可读 | PASS |

数据库终态(脱敏):`op_admin_auth_identity` 新行 status=linked、issuer=`https://open.feishu.cn`、subject 为 union_id(前缀 `on_51e0d04…`)、verified_at 已置位;邀请行 status=accepted。审计链完整:邀请创建/重发 → `admin_sso_login`。

## 联调实证修正(本变更的额外产出)

1. **v1 authen 响应包裹层**:真实飞书 `authen/v1/access_token`、`authen/v1/user_info` 把业务字段包在 `data` 里(`auth/v3` 平铺),`feishuCall` 统一拍平;mock fixture 已改为包裹形态防回归。
2. **证据准入闸口**:运行期要求产出 `verifiedEmail` 的 Driver 实现 `identityEvidenceSources` + `validateIdentityEvidence`;飞书 Driver 补齐,准入分支按三件套精确形态 + issuer/subject 一致性校验(单测覆盖篡改拒绝)。
3. **methodKind 创建期推导**:单方法 Driver(feishu-web)未显式指定时按 Driver 清单唯一推导,修复「创建期无提示、绑定期才报错」的缺口(含单测)。
4. **SMTP TLS 豁免**:`requireTLS` 默认跟随 `secure`,本地邮件沙箱需 `AUTH_EMAIL_SMTP_REQUIRE_TLS=false` 显式放宽(含单测与 env 契约文档)。
5. **飞书邮箱语义实证**:登录方式邮箱(账号凭据)不经任何 API 暴露;`user_info` 的 `email` 是通讯录档案数据,需租户管理员在成员资料登记 + 应用开通 `contact:user.email:readonly`。字段在场性诊断日志(只记有无)用于区分「权限缺失」与「档案未填」。对通讯录数据不全租户的降级路径另立变更 `invitation-claim-email-proof-optional`。

## 未完成

- 任务 3.2(负向实测:另一个邮箱不匹配的飞书账号登录被拒)需要第二个真实飞书成员账号,本轮未执行;负向逻辑由单测覆盖(admin-sso-completion / admin-invitation 规格),实测待有第二个账号时补。
