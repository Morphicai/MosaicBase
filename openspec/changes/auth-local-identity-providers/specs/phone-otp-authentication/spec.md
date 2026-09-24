# Spec Delta

## Purpose

提供可替换短信供应商的手机号 OTP 身份验证，证明当前号码控制权而不把手机号误建模为永久自然人主键。

## ADDED Requirements

### Requirement: OTP challenge

系统 SHALL 为规范化手机号创建短 TTL、一次性、受保护保存的 challenge，并按手机号、IP、Realm 限流。过期、错误或已使用验证码 SHALL 不建立平台会话。

#### Scenario: OTP 重放
- **WHEN** 同一 OTP 已被成功消费后再次提交
- **THEN** 系统拒绝请求且不签发第二个 session

### Requirement: 手机号身份生命周期

系统 SHALL 将已验证手机号作为 Identity Domain 内的当前 phone-otp 绑定。换号或绑定新手机号 SHALL 要求当前会话和新号码 OTP；外部资料中的手机号 SHALL NOT 自动成为登录身份。

#### Scenario: 换号
- **WHEN** 已登录用户验证一个未被占用的新手机号
- **THEN** 系统更新其 phone-otp 绑定并记录审计事件
