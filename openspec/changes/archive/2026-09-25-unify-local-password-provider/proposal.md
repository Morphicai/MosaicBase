# Proposal: unify-local-password-provider

## Why

当前用户名密码登录绕过 Provider Runtime，直接由 `ClientUserService` 查询
`op_biz_client_user`、校验密码并签发 session；它与 Auth0/Supabase 的认证事务、外部身份
映射和 Provider lifecycle 形成第二条主链路。与此同时，`op_biz_client_user` 混合保存业务
用户资料、登录标识和密码哈希，无法安全支持可配置的用户名密码规则、验证状态与未来的凭据
生命周期。

## What Changes

- 将 `username-password` 实现为部署期注册的 `local-password` 内置 Driver；登录、注册、刷新、
  登出与 Connection 启停均进入统一 Auth Runtime。项目尚未正式上线，因此旧
  `/client-user/login`、`register`、`refresh` 直接移除，不保留第二套兼容认证链路。
- 新增 Auth 领域的本地标识与凭据存储，保存 domain-scoped 登录标识、验证状态、密码哈希和
  密码生命周期；`op_biz_client_user` 保留为业务用户与展示资料，不再扩展认证字段。
- 为旧本地用户补建稳定的 `username-password` External Identity，使本地、Auth0、Supabase
  身份都能以显式绑定指向同一 ClientUser；绝不按 email/phone 自动合并。
- 将用户名密码规则建模为 Provider Catalog 的强类型 Connection Policy：可配置入口标识、
  是否开放注册/找回、密码强度与验证要求；平台安全下限、哈希策略、限流与抗枚举防护不可被
  管理员降低或绕过。
- 为 Auth Console 提供受 Policy 驱动的内置凭据管理入口；浏览器消费端 SDK 与 Portal 登录体验
  将在后续专门重构中设计，不在本 change 固化 API 形态。
- **BREAKING**：不得再把 `op_biz_client_user.password_hash`、`username`、`email`、`phone`
  当作 Auth Runtime 的凭据事实来源；旧直连认证接口已经移除，Portal/SDK 调用方在后续
  `portal-auth-consumption` change 中迁移。

## Capabilities

### New Capabilities

- `native-password-provider`: 内置用户名密码 Provider 的策略、标识、凭据、注册、认证、恢复与旧数据迁移行为。
- `external-profile-projection`: 将已验证 Provider 的展示资料安全初始化并投影为统一 ClientUser Profile View。

### Modified Capabilities

- `auth-provider-runtime`: Provider Runtime 支持受约束的 credential-request 与内置 Provider 的统一事务完成。
- `client-identity-directory`: 本地凭据身份也以显式 External Identity 映射 ClientUser，且保留禁止自动合并的边界。
- `unified-auth-chain`: 本地密码、外部 Provider 与业务接口统一只消费平台 session；旧直连认证入口移除。
- `auth-admin-console`: 管理员可安全配置用户名密码 Connection Policy，且无法查看凭据或削弱平台安全底线。

## Impact

- `packages/optimus-api`：Auth entities/migrations、Provider contract/runtime、身份目录、
  统一会话与 Guard、注册/恢复/限流实现、旧认证入口删除及测试。
- `packages/auth-provider-contract`：native credential capability 与 policy descriptor。
- `packages/optimus-ui`：policy 驱动的 Auth Console 表单。
- TypeORM：新增 Auth-owned local identifier/credential 表，并对已有 ClientUser/legacy external-account
  数据执行可验证、可回滚的迁移；SQLite 与 MySQL 均需验收。
