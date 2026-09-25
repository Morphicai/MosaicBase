# supabase-client-authentication Specification

## Purpose
允许已有 Supabase 用户 session 在不泄露 Supabase signing secret 的前提下兑换为平台 C 端会话。

## Requirements

### Requirement: Supabase JWT 兑换

系统 SHALL 仅使用 Connection 固定 Project 的非对称 JWKS、允许算法、issuer、audience、有效期和 subject 验证 Supabase 用户 JWT。默认允许算法 SHALL 为 `RS256` 与 `ES256`，管理员配置 `algorithms` 时 SHALL 仅接受该更窄的明确白名单。验证成功后 SHALL 产生 VerifiedExternalIdentity；shared signing secret、任意 JWKS URL 或错误 audience 的 token SHALL 被拒绝。

#### Scenario: 合法 Supabase session
- **WHEN** C 端提交来自已绑定 Supabase Project 的合法用户 JWT
- **THEN** 系统完成身份兑换且不保存或要求该项目 JWT signing secret
