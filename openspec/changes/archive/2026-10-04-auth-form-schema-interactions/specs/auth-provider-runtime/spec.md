# Spec Delta

## ADDED Requirements

### Requirement: 认证事务接收不透明 values

Credential 和 Challenge transaction SHALL 通过 connectionKey 固定适配器上下文，并允许 complete 提交不透明 `values`。平台 SHALL 做事务过期、一次性消费、结构大小、字段 secret 脱敏和重放保护；不得按 email/password 等字段名在核心中分支认证。

#### Scenario: 密码 values
- **WHEN** SDK 提交 `{ email, password }` 到 Supabase Connection
- **THEN** 平台将 values 交给该 Connection 的适配器，验证成功后由 RCAM 归属平台用户并签发平台 Session

#### Scenario: challenge 重放
- **WHEN** OTP 或二维码 challenge 已确认、过期或已消费后再次 complete
- **THEN** API 拒绝请求，不再次调用适配器，不签发新 Session

### Requirement: Challenge 状态查询和订阅

平台 SHALL 提供 transaction-scoped 的 Challenge 状态读取，并允许 SDK 通过轮询、SSE、WebSocket 或等价 transport 订阅状态。状态读取不得泄露用户密码、供应商 token 或未确认的用户身份。

#### Scenario: 二维码确认
- **WHEN** 手机端完成二维码确认
- **THEN** 桌面端 SDK 收到 confirmed，但状态查询不建立 Session；发起端调用 complete，Driver 独立核验最终证明并一次性消费事务，当前响应写平台 Cookie，随后 SDK 读取平台 Session

### Requirement: 认证结果统一为平台 Session

无论输入字段来自密码、OTP、二维码或设备确认，Runtime SHALL 只通过平台身份目录归属用户并签发平台 Session。API SHALL NOT 把供应商 Session 透传给 SDK。

#### Scenario: 多供应商相同 FormSchema
- **WHEN** Auth0 和 Supabase 都返回邮箱密码 FormSchema
- **THEN** SDK/UI 使用相同的通用流程，实际供应商调用和身份证明由各自适配器完成

