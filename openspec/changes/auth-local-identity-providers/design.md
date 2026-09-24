# Design

## Context

微信与 OTP 均依赖核心 Provider Runtime，但前者是服务端 code exchange，后者是平台 challenge；二者不能塞进 OIDC Driver。

## Goals / Non-Goals

**Goals:** 支持微信网页/小程序和中国手机号登录，保护密钥并提供账号生命周期与反滥用措施。

**Non-Goals:** 不做实名核验、支付、短信供应商之外的通知平台或跨开发者手机号统一账号。

## Decisions

### 微信按通道实现，按身份证据收敛

网页和小程序使用独立 Driver，服务端统一把 unionid/openid 转为 VerifiedExternalIdentity。无 unionid 时宁可独立身份，也不猜测合并。

### OTP 作为认证方式而非永久主键

Phone identity 以加密号码与 lookup HMAC 保存，内部 ClientUser 仍是主键。高风险动作由 risk policy 要求重新认证或第二因素。

本期短信边界只交付 `SmsSender` 与无网络副作用的 `FakeSmsSender`，用于后续 OTP 流程与测试。
不把 Fake Sender 当生产降级：真实供应商选择、凭据配置、模板审核和沙箱 E2E 由显式后续任务完成。

## Risks / Trade-offs

- [微信审核/凭据不可用] → Connection health check、禁用与明确用户错误。
- [短信滥用/SIM swap/号码回收] → 限流、短期 OTP、审计、step-up 与恢复策略。

## Migration Plan

先使用 provider sandbox/mock 验证；选定首个 SMS vendor 后才启用真实发送，微信 Connection 逐个由开发者配置并验收。
