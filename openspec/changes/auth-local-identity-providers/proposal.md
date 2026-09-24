# Proposal

## Why

中国 C 端普遍需要微信和手机号入口，但两者分别使用服务端 code 交换和 SMS OTP，不能伪装为 OIDC 或以手机号永久代表自然人。

## What Changes

- 新增微信网页和小程序 Driver，服务端交换一次性 code；优先使用 unionid，缺失时使用 application-scoped openid。
- 新增 phone-otp Driver 与可替换 SMS Sender 契约，支持手机号规范化、短期一次性 challenge、哈希保存和多维限流。
- 新增换号、身份绑定和高风险动作的 step-up 规则；外部资料携带的手机号不自动成为登录身份。

## Capabilities

### New Capabilities

- `wechat-client-authentication`: 微信网页/小程序 code 认证与稳定身份映射。
- `phone-otp-authentication`: 手机号 OTP 登录、反滥用与手机号身份生命周期。

### Modified Capabilities

- None.

## Impact

- 微信开放平台凭据、Secret Store、SMS Provider、Redis transaction/rate-limit、SDK bridge 和安全审计。
