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

### Requirement: 管理域 Realm 的控制面管理
控制面 SHALL 支持创建管理端入口域的 Auth Realm 并绑定同域 Connection,管理域 Realm 的绑定 SHALL 只接受管理端认证请求,C 端 Realm SHALL NOT 被用于建立管理会话。Connection SHALL 按入口域隔离,任一域的配置、凭据与发布变更 SHALL NOT 影响另一域。管理域与 C 端域的配置、发布与审计 SHALL 相互独立;密钥沿用 write-only credential reference,任何读取 API SHALL NOT 返回密钥明文。

#### Scenario: 管理域发布来源
- **WHEN** 超管将管理域的飞书 Connection 发布到管理域 Realm 并启用
- **THEN** 管理后台登录页出现对应 SSO 入口,该来源对 C 端入口不可见

#### Scenario: 域隔离
- **WHEN** 请求以 C 端 Realm 标识发起管理端认证
- **THEN** 控制面与运行时均拒绝,不产生跨域会话

#### Scenario: 配置域隔离
- **WHEN** 尝试将 C 端域的 Connection 绑定到管理域 Realm(或反向)
- **THEN** 绑定被拒绝,两域供应商配置互不可见、互不影响

### Requirement: Connection 登录域名管理

控制面 SHALL 允许受授权的系统管理员在 client 入口域 Connection 上创建、更新登录域名（domains）与 enforced 标记。保存时 SHALL 校验域名格式合法并规范化为小写，校验同入口域内启用且未归档 Connection 之间的域名唯一性，冲突 SHALL 拒绝写入并指明冲突对象。域名与 enforced 属公开配置，SHALL NOT 携带或变相嵌入任何凭据；全部变更 SHALL 记录审计。admin 入口域 Connection SHALL 拒绝保存登录域名。

#### Scenario: 正常保存域名
- **WHEN** 管理员为某企业 OIDC Connection 保存域名列表与 enforced 标记
- **THEN** 控制面完成格式与唯一性校验后持久化，并写入审计记录

#### Scenario: 冲突与非法输入拒绝
- **WHEN** 保存的域名与另一启用中 Connection 重复，或包含通配符、端口、路径等非法成分
- **THEN** 写入被拒绝，原配置保持不变，错误提示指出冲突或非法的域名

#### Scenario: 管理域不受理域名
- **WHEN** 管理员尝试为 admin 入口域 Connection 保存登录域名
- **THEN** 控制面拒绝该写入，提示域名路由仅适用于 client 入口域

#### Scenario: 来源与 Connection 同一不变量
- **WHEN** 管理员在认证来源（integration）上创建或更新登录域名
- **THEN** 控制面执行与 Connection 写入相同的格式与有效声明唯一性校验，冲突同样拒绝；来源的写入、启停与删除即刻使发现目录缓存失效

#### Scenario: 强制 SSO 防锁死护栏
- **WHEN** 管理员为某声明方开启 enforced，但该身份源从未完成过一次成功试登录或真实登录
- **THEN** 开启被拒绝；enforced 生效期间 issuer/clientId/redirectUri 的变更同样被拒绝，须先关闭 enforced
