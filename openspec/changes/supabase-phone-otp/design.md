# Design

## Context

已完成三种 mode、Form actions、private adapterState、owner token、完成票据和 RCAM。Supabase phone 在目录中可观察到，但 describeMethod 返回 null，缺少 Runtime。Domain 的手机号可信来源可配置，现有规则在别名冲突时要求补证。

## Goals / Non-Goals

Goals：实际 /otp 与 /verify 调用、表单发送／重发／验证、当前手机号证明、同 Supabase 用户跨方式归属及资料展示。只通过公共 Key 运行。

Non-Goals：不配置或接独立短信厂商，不实现扫码或邮件 Magic Link，不修改上游真实账号，不默认放宽 Domain 电话信任／合并规则。

## Decisions

1. 独立 supabase-phone-otp Driver，invoke 管理 send/resend/verify。初始 form 含手机号；发送后返回 OTP form。手机号固定在私有 adapterState，验证值不能替换号码。公开表单只显示发送提示，不保存或返回 OTP。
2. 复用供应商 /otp：phone、channel=sms、create_user；signin 时 false，显式 signup 且上游允许时 true。/verify 使用保存的号码、用户输入 token、type=sms。owner 与操作上下文由现有 Runtime 固定。
3. 重新发送使用同一供应商号码和事务；冷却最少 60 秒；本次私有验证码状态最多五次验证失败，耗尽后需重新开始。实际供应商错误、状态限制和最终校验由 Driver 处理；不臆造供应商 OTP 长度与有效期。
4. FormSchema 增加安全 notice 与 action.availableAt，默认 UI 渲染消息和冷却。平台仍只处理通用描述；SDK 只透传。失败不会消费平台事务或创建会话。
5. 验证返回的 JWT issuer/audience/expiry、user.id=sub、phone_confirmed_at 和已验证手机号一致，生成 verifiedPhone(source=supabase-phone-otp)。平台仅接收该已审查 Driver 与固定证据组合；手机号的别名唯一性仍由 Domain.trustedPhoneSources 决定，不默认自动转移或合并。
6. provider-account 锚点为 integration+Domain+Supabase subject，密码／Google／手机返回同一用户 ID 时归属同一平台用户。短信号变更不改变业务 userId。
7. 用户摘要与 Profile 使用同一安全投影补充供应商 phone/phoneVerified，手机号只作为展示资料时不写入旧全局唯一列。补证票据保留 phone proof，避免丢失验证。
8. 后台显示 phone 已部署支持，按现有导入／发布流程开放。检查仅查询 settings，不能主动发送短信；真实短信由开发者手工体验。

## Risks / Trade-offs

- 供应商 phone 开关不保证短信厂商投递可用 → 引导 Supabase 后台，运行时返回脱敏投递失败提示；不强制试登录。
- 验证码尝试和重复发送 → 私有尝试计数、冷却、现有事务请求预算与供应商限流；确认平台事务失效时无 Session。
- 手机号回收与跨供应商碰撞 → 仅明确可信来源建立唯一别名，碰撞要求独立账号补证，不静默合并。
- 上游账号可能在发送注册短信时创建 → 业务用户只在验证与身份归属后创建，不以发送成功判定登录。

## Verification

Driver fixture、真实 Nest/SQLite/Cookie/SDK session 的 HTTP 测试、浏览器表单 fixture、现有邮箱／OIDC 回归、目录 supported/publish 状态。真实短信不发送给未知收件人，不索取 Admin Secret Key，不把 fixture 记作真实短信投递验收。无数据库迁移或数据清理。
