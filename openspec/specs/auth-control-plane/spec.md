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

### Requirement: 删除未使用供应商来源

系统 SHALL 允许有效超级管理员删除没有被实际用户消费的供应商实例，并清理该实例的本地登录路径、项目绑定、认证事务、接入计划及不再被引用的凭据版本。存在用户身份、供应商账号 canonical 锚点或历史用户会话（包括归档路径）时 SHALL 拒绝删除并返回明确依赖原因；仅配置、发布或试登录记录 SHALL NOT 阻止无用户来源的删除。删除 SHALL NOT 修改上游项目、OAuth App、用户、身份、用户会话、Realm 或 Domain。迟到的管理同步结果 SHALL NOT 重新创建已删除实例。

#### Scenario: 删除重复测试来源
- **WHEN** 管理员删除一个没有登录路径的来源
- **THEN** 来源、所属接入计划与独占凭据被事务性清理，其他来源和审计记录保留

#### Scenario: 来源已经被用户消费
- **WHEN** 来源存在关联用户身份、供应商账号锚点或用户会话
- **THEN** 返回依赖原因且不执行任何删除

#### Scenario: 只有配置和验证记录
- **WHEN** 来源已有登录路径、项目绑定或试登录记录但没有用户关系
- **THEN** 允许删除并清理这些配置和验证记录，保留项目及用户目录

#### Scenario: 共用凭据
- **WHEN** 被删来源的凭据仍被其他来源或路径引用
- **THEN** 保留该凭据的所有版本

#### Scenario: 同步结果迟到
- **WHEN** 来源删除后此前发起的同步请求返回
- **THEN** 已删除来源保持不存在，不以保存结果重新插入

### Requirement: 争议审查只记录决策
超级管理员 SHALL 按服务端争议ID记录no-transfer或manual-recovery-required，重新读取显示审查状态与决策。审查 SHALL 不变更既有账号标识拥有者，已审查争议 SHALL 拒绝重复写入。普通主体 SHALL 不可读取或写入该控制面。

#### Scenario: 记录不转移
- **WHEN** 管理员审查一个开放争议
- **THEN** 实际争议变为reviewed，既有归属不变，重复请求返回冲突
