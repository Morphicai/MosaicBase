# 管理员登录保护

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

浏览器通过 Admin 同源 BFF：`POST /api/session` 发送 `{account,password,altcha?}`；要求挑战时使用 `POST /api/login/challenge`，请求体 `{account}`，响应为 ALTCHA 挑战。写入要求 Origin 与后台公开地址完全一致。登录成功只返回 `{ok:true}`，JWT 保存在 HttpOnly Cookie。

Core 对应 `POST /api/login` 和 `POST /api/login/challenge`，沿用 `{code,msg,data}` 信封。凭据错误 `200002`，要求或拒绝证明 `200005`，限流 `200006`；安全反馈仅包含 `data.protection = {challengeRequired,retryAfterSeconds}`。Admin 将其映射为 `invalidLogin` / `challengeRequired` 的 HTTP 400，或 `loginRateLimited` 的 HTTP 429 和 `Retry-After`。

计算完成后提交官方 widget 产生的 Base64 `altcha` payload；服务端验证签名、参数、账号、有效期和原子消费结果，客户端的 verified 状态不能替代校验。切换账号、已消费或过期后需要新挑战。密码保留首尾空格，不对密码做 trim。

CLI `auth admin-login` 自动处理服务端要求的真实计算；用法见[CLI](../packages/optimus-cli/README.md)。图片接口和 `captchaId/verifyCode` 已删除，仓库内消费者使用当前接口。

## 隔离验收

```sh
pnpm --filter @mosaic-base/core build
node --test packages/optimus-api/scripts/login-protection.test.mjs
pnpm --filter @mosaic-base/admin test
pnpm --filter @mosaic-base/admin test:setup
```

状态测试使用临时 SQLite 和真实加密计算。Setup 验收在临时数据目录运行 production Core，在无私有 env 文件的临时应用目录构建/运行 Admin，自动创建随机临时口令，验证实际浏览器计算、重启、会话和双语截图；不连接已有体验数据库或要求人工识图。
