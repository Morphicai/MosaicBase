# Spec Delta

## Purpose

定义所有外部身份 Driver 共用的认证事务、验证结果和注册行为，使 Provider 只验证身份而不接管平台用户、会话或授权。

## ADDED Requirements

### Requirement: 统一 Provider 事务

系统 SHALL 通过 `begin` 和 `complete` 两阶段处理 Provider 认证。`complete` 成功时 SHALL 只返回已验证的 connectionId、issuer、subject、认证时间、证据和白名单资料。

#### Scenario: Provider 完成认证
- **WHEN** 已启用 Connection 的 Driver 完成验证
- **THEN** 身份目录收到统一 VerifiedExternalIdentity，而 Driver 不创建 ClientUser 或签发平台 token

### Requirement: Driver allowlist 与契约测试

系统 SHALL 只解析已注册且允许在当前部署运行的 Driver；每个 Driver SHALL 通过共用 conformance suite 覆盖成功、失败、过期和重放行为。

#### Scenario: 未注册 Driver
- **WHEN** Connection 引用未注册 Driver
- **THEN** 系统拒绝启动该 Connection 的认证事务

### Requirement: Provider 认证入口

系统 SHALL 只提供 realm-scoped 的 begin 与 transaction-scoped 的 complete 入口。OIDC
callback SHALL 通过一次性 `state` 找回 transaction；Supabase 等 token exchange SHALL 通过
一次性 transaction ID 完成。入口不得接受客户端指定的 issuer、JWKS URL、Driver 或
Connection 公开配置，且响应不得回传外部 token 或平台 token。

#### Scenario: 浏览器完成 OIDC callback
- **WHEN** IdP 将 code 与 state 回调至平台固定 callback
- **THEN** 系统消费对应 transaction、设置平台 session Cookie，并仅跳转至管理员预配置的完成地址
