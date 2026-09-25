# auth-control-plane Specification

## Purpose
为开发者的真实外部身份账号提供归属、配置、启停、轮换和审计控制面，不把协议实现、密钥或用户数据散落到业务服务。

## Requirements

### Requirement: Realm 与 Connection 归属

系统 SHALL 允许受授权的系统管理员创建 Auth Connection 并将其绑定到 Auth Realm。Connection SHALL 指向一个已允许的 Provider Driver，Realm SHALL 只接受自身已启用 binding 的认证请求；客户端不得提交任意 issuer、JWKS URL 或 Provider 配置。Connection SHALL 保留不承载业务语义的 owner scope 字段，供未来开发者组织控制面使用。

#### Scenario: 多 Connection Realm
- **WHEN** 一个 Realm 启用 Supabase 和企业 OIDC 两个 Connection
- **THEN** 系统仅接受这两个 binding 的认证事务，并按 Realm 配置决定默认入口和显示顺序

### Requirement: Secret 引用与轮换

系统 SHALL 将 Provider 密钥保存为 write-only credential reference。读取 Connection 配置的任何 API SHALL NOT 返回密钥明文，轮换 SHALL 记录审计并使后续认证使用新版本。

#### Scenario: 管理员读取 Connection
- **WHEN** 管理员查询包含 Auth0 client secret 或微信 AppSecret 的 Connection
- **THEN** 响应只包含 credential reference 与状态，不包含密钥值
