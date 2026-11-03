# native-password-provider Specification

## Purpose
让用户名密码成为受策略约束的内置身份 Provider，与外部身份源共享同一身份映射和会话链路，
同时将凭据与登录标识从业务用户资料中剥离。

## Requirements

### Requirement: 内置用户名密码 Provider

系统 SHALL 将用户名密码实现为已注册的 `local-password` Driver，并仅允许其通过已启用且绑定到
目标 Realm 的 `username-password` Connection 运行。用户名密码认证 SHALL 产生与外部 Driver 相同的
VerifiedExternalIdentity，使用稳定的本地 issuer 和以内部用户 ID 派生的 subject；Driver SHALL NOT
签发平台 session 或直接决定业务授权。

#### Scenario: 已启用的内置密码登录
- **WHEN** 用户在已绑定 `username-password` Connection 的 Realm 发起并完成凭据认证
- **THEN** 系统返回已验证的本地身份，并由统一身份目录与 session 链路完成登录

#### Scenario: 密码入口被停用
- **WHEN** `username-password` Connection、其 Realm binding 或 Realm 被停用或归档
- **THEN** 系统拒绝开始或完成用户名密码认证，且不签发新的平台 session

### Requirement: Connection Policy 与不可降低的安全底线

`username-password` Connection SHALL 具有强类型、版本化的公开 Policy，用于定义允许的登录标识
类型、是否开放注册、密码长度范围和是否要求已验证的联系标识。管理员 SHALL 仅能在平台定义的
安全边界内修改 Policy；密码哈希算法与参数、密码最小绝对长度、速率限制、抗枚举响应和一次性
认证事务 SHALL 由平台安全基线强制执行，不能由 Connection Policy 关闭或降低。

#### Scenario: 管理员保存合法密码 Policy
- **WHEN** 管理员为 `username-password` Connection 选择 email 和 username 登录、开放注册并设置高于平台下限的密码长度
- **THEN** 系统保存版本化 Policy，并只向已获准的 Realm 客户端公开可渲染的字段和限制

#### Scenario: Policy 试图降低安全下限
- **WHEN** 管理员提交低于平台最小长度、关闭限流或指定未受支持的哈希算法的 Policy
- **THEN** 系统拒绝该配置且保持最后一个有效 Policy 不变

### Requirement: Auth-owned 本地标识与凭据

系统 SHALL 在 Auth 领域保存当前账号登录标识、验证事实和密码哈希。正式绑定的本地标识 SHALL 在 Identity Domain 与标识类型范围内唯一指向一个 `ClientUser`，该归属 SHALL 跨 Connection 生效；密码明文 SHALL NOT 持久化、记录到日志或返回客户端。`op_biz_client_user` SHALL 继续作为业务用户与展示资料主体，且不得新增密码哈希、登录标识、验证码、失败计数或 Provider 专用认证字段。

#### Scenario: 同一 Domain 内重复注册标识
- **WHEN** 新注册用户提交的已规范化登录标识已被同一 Identity Domain 的另一 Connection 正式绑定
- **THEN** 系统拒绝重复归属，不创建冲突的标识或身份映射，并返回不泄漏既有账号资料的响应

#### Scenario: 密码不会写入业务用户资料
- **WHEN** 用户注册、修改密码或完成密码认证
- **THEN** 密码哈希只存在于 Auth-owned credential storage，`ClientUser` 查询和跨服务资料查询均不返回密码相关字段

### Requirement: 原子注册与凭据生命周期

当 Connection Policy 开放注册时，系统 SHALL 原子创建所需的 `ClientUser`、本地 External Identity、允许立即使用的账号标识和密码凭据。邮箱／手机号只有在完成该类型要求的验证后才可正式绑定并用于登录；等待验证的联系值 SHALL 留在短期 claim 中。用户名可按 Policy 在注册时直接取得归属。未经认证的密码找回仅可在已存在且受支持的已验证联系通道上开启；没有投递能力时，对应恢复能力 SHALL 保持关闭。

#### Scenario: 开放注册后立即进入平台登录态
- **WHEN** Policy 允许立即认证且用户提交未被占用的合格用户名和密码
- **THEN** 系统原子创建本地身份、正式用户名标识和凭据，并仅设置平台 session Cookie

#### Scenario: 邮箱或手机验证前注册
- **WHEN** 用户以尚未验证的邮箱或手机号开始注册
- **THEN** 该联系值不成为正式登录别名，完成验证并确认唯一归属后才可用于后续登录

#### Scenario: 未配置恢复投递能力
- **WHEN** 管理员尝试为没有受支持验证／投递通道的 Connection 开启忘记密码
- **THEN** 系统拒绝激活该恢复入口且不泄漏账号是否存在

### Requirement: 历史本地用户迁移与旧入口退出

系统 SHALL 为具有历史本地凭据的 ClientUser 创建等价的本地 External Identity、登录标识和
Auth-owned credential，使其继续指向原有 userId。旧 `/client-user/login`、`register` 和 `refresh`
入口 SHALL 被移除；本地注册、认证与刷新分别只允许通过 native enrollment、Provider Runtime 和
`/auth/session/refresh`。尚未迁移的 Portal/SDK SHALL 由后续消费端 change 接管，而不是在 API
保留第二条认证链路。

#### Scenario: 历史用户名密码用户首次迁移后登录
- **WHEN** 已有本地用户使用其原有有效凭据登录
- **THEN** 系统返回与迁移前相同的 ClientUser userId，并创建或复用本地 External Identity 与平台 session

#### Scenario: 旧认证入口不可用
- **WHEN** 调用方请求旧登录、注册或刷新端点
- **THEN** API 不提供该路由，且当前文档、权限基线与管理后台不再宣称这些入口可用
