# Proposal

## Why

Review 发现联系方式证明准入仍按供应商写死、供应商密码重置未影响平台 Session，无密码账号的用户名设置也缺少密码建立流程。需要完成账号归属和安全生命周期的闭环。

## What Changes

- 由部署期 Driver 核验附加证明，平台通用校验范围和时间；保持 Domain 来源许可与冲突补证。
- Better Auth 将本次 OTP/链接/受信上游联系方式证明签入 OIDC；平台复用统一联系方式模型，避免逐品牌分支。
- 引入通用账号安全状态能力，平台签发、读取与刷新会话核验版本；Better Auth 密码建立/变更/重置都会使版本变化。
- 无密码用户通过近期认证建立密码，随后设置用户名；后台 Domain 策略消费已部署适配器声明的证明来源。
- 添加单元、HTTP、数据库及浏览器验收，更新架构并提交。

## Capabilities

### New Capabilities
无。

### Modified Capabilities
- `auth-provider-extension`: 已部署 Driver 的证明和账号安全能力。
- `client-identity-directory`: 通用可信来源和安全的自动关联资格。
- `client-session-management`: 供应商账号安全版本约束。
- `better-auth-provider-service`: 本次联系方式证明、账号能力与密码建立。

## Impact
Provider Contract、Runtime、Session、Identity Directory、Better Auth 微服务与统一 TypeORM 迁移、账号页面、后台策略目录、测试及文档。已有平台 Session 缺少必要安全状态时拒绝，不回填或兼容旧会话。
