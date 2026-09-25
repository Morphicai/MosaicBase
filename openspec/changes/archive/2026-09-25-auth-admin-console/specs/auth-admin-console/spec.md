# Spec Delta

## Purpose

让系统管理员通过受保护的管理界面配置和验证 Auth0、Supabase 等身份源，同时始终保持
Provider 密钥写入后不可读取、不可回显的安全边界。

## ADDED Requirements

### Requirement: Auth 控制面拓扑可见

系统 SHALL 让系统管理员查看 Auth Realm、Connection、Realm binding、Provider Driver、
启用状态和 credential reference/version 的安全摘要。页面 SHALL 不返回或显示任何
credential payload、AppSecret、client secret、refresh token、session key 或平台 token。

#### Scenario: 查看 Auth0/Supabase 连接
- **WHEN** 系统管理员进入 Auth Console
- **THEN** 页面显示 Realm → Connection → Provider 的关系、配置状态和启停状态，但不显示密钥明文

### Requirement: 管理员可通过界面写入 Auth 配置

系统 SHALL 允许系统管理员通过界面创建 write-only credential、Connection、Realm 和 binding，
并允许停用 Connection。界面 SHALL 引导管理员仅填写 Driver 对应的公开配置，敏感配置 SHALL
单独提交到 credential 写入动作。

#### Scenario: 创建 Supabase Connection
- **WHEN** 系统管理员填写固定 issuer、JWKS URL、audience，并选择已写入的 credential reference
- **THEN** 系统创建 `supabase-jwks` Connection 并允许其绑定到选定 Realm，响应不含 credential payload

### Requirement: 本地开发状态明确

系统 SHALL 在 Auth Console 明确区分本地开发与生产基础设施需求：本地 SQLite + 内存原子缓存
可以用于单进程业务验证；生产 Auth 状态 SHALL 要求共享的原子缓存与受支持的持久化数据库。

#### Scenario: 本地 SQLite 开发
- **WHEN** 未配置外部数据库且运行在非生产环境
- **THEN** 控制台将当前环境标识为 SQLite/Memory 开发模式，并提示该模式不可用于多实例部署
