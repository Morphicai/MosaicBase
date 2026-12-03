# 消息外部触发

## Purpose

让管理员仅通过两端配置，把外部认证系统接到已授权的消息场景。独立的签名入口能够验证来源、约束调用范围并记录触发结果，同时保留外部系统对认证的控制。

## ADDED Requirements

### Requirement: 按接入协议转换触发与回执
平台 SHALL 根据已登记的接入类型验签、提取所需字段并按该协议响应。发送触发 SHALL 转换为受固定场景约束的发送请求；供应商回执 SHALL 转换为关联原连接与尝试的投递事件，不能触发发送。首版 Core 管理接口 SHALL 只提供已接入的协议类型，无需管理员编辑请求结构或自定义脚本。

#### Scenario: 两类入口使用不同的协议
- **WHEN** Supabase 发来验证码触发请求，且 Resend 另行回传一条投递事件
- **THEN** 前者按绑定场景申请发送并收到 Supabase 约定的响应，后者只更新已关联的投递尝试；两者分别验证各自的签名

### Requirement: 为 Supabase 项目配置独立发送入口
平台 SHALL 提供 Supabase Send SMS 类型。每条 Hook SHALL 具有独立地址、项目或环境标记、独立的签名密钥和固定的验证码短信场景，支持停用及轮换。配置或轮换 SHALL 拒绝跨 Hook 复用密钥。Core 管理接口 SHALL 提供部署 HTTPS 地址、最近验证和触发结果，不返回签名密钥。未激活的 Hook SHALL 不产生发送。

#### Scenario: 无需编写 Edge Function
- **WHEN** 运维设置已验证的短信连接和场景，在 Mosaic 启用 Hook 并将地址与匹配密钥配置到 Supabase Auth
- **THEN** Supabase 可直接触发 Mosaic 发送验证码；该流程不要求按项目编写或部署 Edge Function

#### Scenario: 停用一个项目不影响另一个项目
- **WHEN** 运维停用测试项目的 Hook，两个项目各发一次请求
- **THEN** 已停用入口拒绝发送，另一个启用入口不受影响

### Requirement: 验签并限制请求只能触发绑定场景
Webhook SHALL 在原始请求上验证签名、时间及事件标识后才处理有效载荷。目标使用已签名的 `sms.phone`；仅在明确验收的旧登录载荷模式下、该字段缺失时使用 `user.phone`。显式无效号码 SHALL 被拒绝。平台 SHALL 按 Hook 和事件 ID 持久去重，同 ID 不同内容须拒绝。请求不得改写场景、渠道、供应商或模板；缺可靠语言时使用场景默认语言。

#### Scenario: 错误签名或跨项目复用
- **WHEN** 请求未签名、时间超出允许范围，或将一个项目的签名请求发到使用不同密钥的 Hook
- **THEN** Mosaic 拒绝请求，不调用任一供应商，不将原始认证请求体写入日志

#### Scenario: 同一事件并发重放
- **WHEN** 已验签的同一事件因为重试同时或再次到达
- **THEN** 能确认原发送已受理时返回成功；尚无受理事实时不返回成功，且两种情况均不因重放开始第二次投递

#### Scenario: 送达失败不会抹去曾经受理的结果
- **WHEN** 供应商确认受理后回报送达失败，仍启用的 Hook 收到同一已验签事件的合法重放
- **THEN** Hook 按原受理结果返回成功，不再投递；发送记录保留后续送达失败

#### Scenario: 目标号码与账户号码不同
- **WHEN** 已验签且受支持的请求中 `sms.phone` 与 `user.phone` 不同
- **THEN** 只向 `sms.phone` 投递；显式目标号码无效时不降级到账号号码

### Requirement: 在 Supabase 请求时限内返回可核对的发送结果
Mosaic SHALL 在 Supabase Auth HTTP Hook 的总时限内同步提交到供应商，确认受理后才返回该 Hook 的成功响应。平台 SHALL NOT 把进入队列或实际送达作为成功响应的判定条件。明确拒绝或结果未知时返回符合 Hook 契约的错误，后台可定位原因，未知结果不得自动补发。验证码生成、有效期、验证及认证状态由 Supabase Auth 管理。

#### Scenario: 完成真实的验证码验证
- **WHEN** 用户通过 Supabase 请求验证码且短信供应商返回受理
- **THEN** Supabase 在其 5 秒 HTTP Hook 总预算内收到成功响应；用户收到短信后由 Supabase 验证，Mosaic 可凭供应商流水号跟踪送达
- **AND** 上线说明 SHALL 列明已验收的认证流程；仅验证登录时，不引导依赖未验收的换绑或短信 MFA 流程的项目切换

#### Scenario: 供应商调用超时
- **WHEN** 供应商未在 Mosaic 的调用预算内确认是否受理
- **THEN** Hook 不报成功，发送记录显示结果未知，并且该事件的重试不会使 Mosaic 再向供应商发出验证码
