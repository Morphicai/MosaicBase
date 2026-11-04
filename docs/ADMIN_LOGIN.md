# 管理员登录、会话与恢复

运营后台使用自设账号密码登录，正常登录无需验证码。15 分钟窗口内同一账号累计三次凭据失败后，页面显示 ALTCHA，浏览器自动计算；计算失败、过期或网络恢复后可以重新验证，也支持键盘操作，不需要识别图片。

ALTCHA widget 和校验库均为 MIT 开源依赖，随应用部署，不访问验证云服务或 CDN，不需要申请第三方 key。PoW 增加自动尝试的计算成本，不能证明操作者一定是真人。公网使用 HTTPS，使浏览器 Web Crypto 正常运行。

## 服务端规则

| 项目 | 当前策略 |
| --- | --- |
| 触发 | 同一规范化账号在 15 分钟固定窗口内累计三次凭据失败 |
| 恢复 | 登录成功清除失败计数；窗口到期自动恢复 |
| 挑战 | 五分钟有效、绑定账号、单次使用；密码错误也消耗已验证证明 |
| 登录限流 | 每账号每分钟十次、每网络对端每分钟 120 次 |
| 签发限流 | 每账号每分钟十次、每网络对端每分钟 120 次，和登录分别计数 |
| 冷却 | 返回当前窗口剩余秒数，持续请求不延长窗口，无永久账号锁 |
| 状态 | 复用 `AUTH_STATE_PROVIDER`，默认数据库，可选 Redis；故障拒绝登录，不回落内存 |
| 密钥 | 从管理员 `JWT_SECRET` 按用途派生，不新增部署变量；多副本共享密钥与认证状态 |

网络对端来自 Core 的 socket，不信任匿名 `X-Forwarded-For`。经 Admin BFF/反向代理的请求共享该对端额度，当前不宣称能够区分最终访客 IP。公网部署可在可信入口补充按真实来源限流；多实例必须共用当前配置的状态后端。

开发、测试、生产执行同样的保护策略；不存在固定验证码和测试直通。C 端 Auth SDK/Broker 和供应商认证流程独立，不使用这个管理员挑战。

## 浏览器与 API

浏览器通过 Admin 同源 BFF：`POST /api/session` 发送 `{account,password,altcha?}`；要求挑战时使用 `POST /api/login/challenge`，请求体 `{account}`，响应为 ALTCHA 挑战。写入要求 Origin 与后台公开地址完全一致。登录成功只返回 `{ok:true,state:"ready"|"recovery"}`，JWT 保存在 HttpOnly Cookie，不返回到页面 JSON 或浏览器持久存储。

Core 对应 `POST /api/login` 和 `POST /api/login/challenge`，沿用 `{code,msg,data}` 信封。凭据错误 `200002`，要求或拒绝证明 `200005`，限流 `200006`；安全反馈仅包含 `data.protection = {challengeRequired,retryAfterSeconds}`。Admin 将其映射为 `invalidLogin` / `challengeRequired` 的 HTTP 400，或 `loginRateLimited` 的 HTTP 429 和 `Retry-After`。

计算完成后提交官方 widget 产生的 Base64 `altcha` payload；服务端验证签名、参数、账号、有效期和原子消费结果，客户端的 verified 状态不能替代校验。切换账号、已消费或过期后需要新挑战。密码保留首尾空格，不对密码做 trim。

CLI `auth admin-login` 自动处理服务端要求的真实计算；用法见[CLI](../packages/optimus-cli/README.md)。图片接口和 `captchaId/verifyCode` 已删除，仓库内消费者使用当前接口。

## 会话与退出

每次登录建立随机独立 sid，认证状态复用 `AUTH_STATE_PROVIDER`，默认数据库持久化、Redis 可选。即使同一账号在同一秒登录，也属于不同会话。JWT 必须同时通过签名、账号凭据版本和持久会话检查；状态存储不可用时返回 503，不退化成仅验签名。

绝对会话期限由 `JWT_REFRESH_EXPIRES_IN` 决定，访问令牌由 `JWT_EXPIRES_IN` 决定并受绝对期限约束。有效访问令牌可通过个人页面续期；续期沿用 sid，不延长绝对期限，过期后重新登录。管理员不再签发未使用的独立 refreshToken；C 端 Realm/Auth SDK 的刷新协议保持独立。

| 操作 | Admin 同源 BFF | Core |
| --- | --- | --- |
| 安全状态（purpose、expiresAt） | `GET /api/session` | `GET /api/auth/admin/session` |
| 续期当前会话 | `POST /api/session/refresh`，空对象 | `POST /api/update/token` |
| 退出当前会话 | `DELETE /api/session` | `POST /api/auth/admin/logout` |
| 退出全部设备 | `POST /api/session/logout-all`，空对象 | `POST /api/auth/admin/logout-all` |
| 首次恢复改密 | `POST /api/session/recovery`，`{newPassword}` | `POST /api/auth/admin/recovery` |

当前退出删除该 sid，既有刷新身份及其 embed 子身份同时失效，其他设备保持。全部退出只推进当前账号凭据版本，使全部已有管理会话与委托身份失效。Core 的 HTTP、Passport、自省和 WS 后续受保护操作均校验会话；子应用自省缓存仍按各自 SDK TTL 感知变化，不承诺所有应用零延迟刷新界面。

退出时 Core 不可达，BFF 可清本地 Cookie，但返回 `revocationUnconfirmed/localSignedOut` 并显示“服务器撤销未确认”。不能把这个结果当作全部设备已经退出。已失效身份可幂等完成本地退出；签名有效但访问令牌过期、sid 尚有效时，当前退出端点仍可撤销该 sid。

## 邀请制账号开通

超管可在用户管理页按邮箱邀请开通管理后台账号，无需预先知道受邀人在企业身份源里的标识。受邀人点击邮件链接后先完成受邀邮箱的验证码验证，然后二选一激活：指定企业身份源时经 SSO 首登完成并把该身份的 issuer/subject 钉死到其账号（此后登录只认钉死标识，邮箱变更不影响）；未指定或方式已不可用时设置本地密码激活。

邀请 token 一次性、默认 7 天有效（`ADMIN_INVITATION_TTL_HOURS` 可配置，范围 1 小时至 30 天），服务端只存哈希；重发会轮换 token 使旧链接立即失效；撤销立即生效。SSO 激活要求 IdP 断言的已验证邮箱与邀请邮箱严格一致（且证明来源在身份域可信白名单内），不一致即拒绝并记录审计，不做自动降级或账号合并。邀请邮件依赖既有 SMTP 通道（`AUTH_EMAIL_SMTP_*`），未配置时创建邀请即明确报错。新建账号默认不授予任何业务角色，由超管事后分配。

### 飞书身份源接入（企业自建应用）

以企业自建应用接入，步骤与前提如下（App Secret 只经管理端密钥表单写入，平台只存不读；文档与日志不出现秘密值）：

1. 飞书开放平台创建企业自建应用，取得 App ID / App Secret。
2. 应用权限开通 `contact:user.base:readonly` 与 `contact:user.email:readonly`，并**发布应用版本**（权限改动发布后才生效）。
3. 安全设置的重定向 URL 白名单加入平台回调地址 `<Core 公开地址>/api/auth/callback`（路径固定，开发环境允许 localhost；错路径会在登录时才以通用 503 暴露）。
4. 受邀人必须是该租户成员，且其**通讯录成员资料**中的邮箱与邀请邮箱一致：飞书「账号与安全」里的登录方式邮箱不对任何 API 暴露，应用读到的是管理员在通讯录维护的成员邮箱（`email`，无则 `enterprise_email`）；成员资料邮箱为空时 SSO 激活按「未绑定」拒绝。
5. 管理端创建 Connection（Driver `feishu-web`）：公开配置 App ID 与回调地址、主体字段 `union_id`（默认，跨应用稳定），App Secret 走 write-only 凭据；发布到管理完成泳道，并在身份域可信来源白名单显式登记 `feishu-tenant-email`（采信是显式决策，不默认信任）。随后即可按邮箱发出邀请。

钉死完成后登录只认 `(connection, issuer, union_id)`，成员邮箱后续变更不影响登录。

联调排障：Core 日志的「飞书 userinfo 字段在场性」只记录字段有无（不记值）——`email=false` 时先区分是权限未开通/未发版，还是成员资料未登记邮箱。本地邮件沙箱（Mailpit 等无 TLS）需要 `AUTH_EMAIL_SMTP_REQUIRE_TLS=false` 显式豁免，生产环境不要设置该变量。

### Slack 身份源接入（OIDC 标准通道）

Slack 走通用 OIDC Driver（`generic-oidc`），无需专属 Driver。接入步骤（Client Secret 只经管理端密钥表单写入，平台只存不读）：

1. https://api.slack.com/apps 创建应用（可直接粘贴 manifest：`oauth_config.scopes.user` 为 `openid`/`profile`/`email`，`redirect_urls` 为 `<Core 公开地址>/api/auth/callback`），安装到目标工作区。
2. **重定向地址必须是 HTTPS**——Slack 拒绝 `http://localhost`（实证）；本地联调可用本机 TLS 终结代理（如 mkcert 本地 CA + 8443 端口转发），生产用 Core 的公开 HTTPS 地址。
3. 管理端创建 Connection（Driver `generic-oidc`）：`issuer=https://slack.com`、Client ID 与回调地址进公开配置，Client Secret 走 write-only 凭据；发布到管理完成泳道。
4. 身份域 linkPolicy 的 `trustedEmailSources` 显式登记 `oidc-verified-email`：Slack 在 id_token 显式签发 `email_verified: true`，证明的信任锚是 IdP 自身的邮箱验证；**管理泳道不能声明 `loginDomains`**（登录域名路由仅适用于 C 端），`oidc-domain-email` 不适用于管理域邀请钉死。
5. 受邀邮箱必须等于受邀人 Slack 账号的资料邮箱；不一致时认领拒绝（403 未绑定 + digest-only 审计），不泄露任何一方邮箱。

钉死完成后登录只认 `(connection, issuer, sub)`（sub 为 Slack 用户 ID），邮箱后续变更不影响登录。

## 临时口令与改密

有权限的管理员重置他人账号时生成随机口令，返回 `{temporaryPassword,expiresAt,requiresPasswordChange:true}`，默认 60 分钟有效；拒绝自重置、禁用账号和越权重置超管。页面只展示本次结果，不将明文写入日志或浏览器持久存储。本机 SQLite 的受控恢复命令采用相同状态和期限，见[CLI恢复](../packages/optimus-cli/README.md#本机管理员恢复)。

临时口令登录仅建立最长 15 分钟、且不超过口令截止时间的受限会话，后台引导到 `/recover`。该身份仅可读取恢复状态、设置新密码或退出；不能读取工作区、续期普通身份、获取 embed 委托或访问上传 WS。BFF 拒绝业务调用时保留恢复 Cookie，避免中断改密。

新密码至少 8 个字符、最多 72 个 UTF-8 字节，且必须不同于临时口令。首次成功改密通过条件更新消费恢复资格、清除期限并推进凭据版本；并发请求仅一次成功。临时口令在成功改密前可重复进入恢复流程。密码已修改而新会话建立失败时明确要求用新密码重新登录，不回滚或误报密码未修改。

## 隔离验收

```sh
pnpm --filter @mosaic-base/core build
node --test packages/optimus-api/scripts/login-protection.test.mjs
pnpm --filter @mosaic-base/admin test
pnpm --filter @mosaic-base/admin test:setup
```

状态测试使用临时 SQLite 和真实加密计算。Setup 验收在临时数据目录运行 production Core，在无私有 env 文件的临时应用目录构建/运行 Admin，自动创建随机临时口令，验证实际浏览器计算、重启、会话和双语截图；不连接已有体验数据库或要求人工识图。
