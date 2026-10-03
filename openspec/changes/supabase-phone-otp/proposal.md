# Proposal

## Why

Supabase 已开启的 phone 仍被适配器主动过滤，无法导入或发布手机号登录。三种登录模式已具备 Form actions 与可信交接，需要实际实现供应商短信 OTP 调用。

## What Changes

- Supabase phone 使用 form，增加发送／验证／重新发送与供应商字段 schema。
- Driver 调用 Supabase /otp、/verify；供应商发送短信，平台只接入公共 Key。
- 验证 JWT、用户 subject、手机号与确认状态，生成当前短信验证证明，通过既有票据／RCAM／Session 链路完成登录。
- 支持通用 Form notice 和动作冷却，SDK 不新增供应商特定方法。
- 保持 Supabase provider-account 锚点，Domain 可配置可信手机号来源；已有手机号归属冲突不静默合并。
- 补齐手机号资料展示与配置、HTTP/SQLite、浏览器验收。真实短信由开发者手工验收，不作为导入／发布门槛。

## Capabilities

### New Capabilities
- `supabase-phone-otp`: 使用 Supabase 短信 OTP 的手机号登录、证明与资料展示。

### Modified Capabilities
- `auth-provider-runtime`: 接受经过当前 SMS OTP 证明校验的可信手机号声明。

## Impact

Supabase Adapter/Runtime 注册、FormSchema/UI 描述、Profile 投影、Domain 配置、规范与测试。无数据库表迁移或测试数据清理。未接入独立短信厂商，未新增扫码。
