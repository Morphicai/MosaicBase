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

### Requirement: 实例与具体路径管理

系统 SHALL 关联 Integration 与 Connection 并共用实例配置/凭据引用；直连与原生路径 SHALL 可无远端实例。实例、路径和 Realm Binding SHALL 独立启停/排序；重开总开关 SHALL NOT 覆写子选择。已有身份来源不能因编辑 issuer/tenant/RP 被重定义。读取 SHALL 不回显 Secret，结构迁移 SHALL 使用 SQLite/MySQL 统一 TypeORM 机制。

#### Scenario: 同供应商多 Google
- **WHEN** 管理员导入两个供应商实例的 Google 并同时发布到 Realm
- **THEN** 两个准确 Connection 均可见、独立控制，不重复要求上游 Google Secret

#### Scenario: 实例暂停再开
- **WHEN** 管理员暂停后重新开放实例
- **THEN** 子方法和 Binding 的先前本地开关不变

#### Scenario: 修改身份来源
- **WHEN** 已有映射实例被编辑为另一个 tenant/issuer/RP
- **THEN** 拒绝重新解释既有身份，要求新实例和明确关联
