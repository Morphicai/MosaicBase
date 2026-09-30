# Spec Delta

## MODIFIED Requirements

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
