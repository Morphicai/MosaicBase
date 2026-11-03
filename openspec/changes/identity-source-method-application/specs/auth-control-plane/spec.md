# Spec Delta

## MODIFIED Requirements

### Requirement: Connection 登录域名管理

控制面 SHALL 允许受授权的系统管理员在登录方式（LoginMethod，演进前称 Connection）上创建、更新登录域名（domains）与 enforced 标记。保存时 SHALL 校验域名格式合法并规范化为小写，校验同一应用内启用且未归档方式之间的域名唯一性，冲突 SHALL 拒绝写入并指明冲突对象。域名与 enforced 属公开配置，SHALL NOT 携带或变相嵌入任何凭据；全部变更 SHALL 记录审计。admin-app 方式 SHALL 拒绝保存登录域名。供应商来源（IdentitySource）的注册配置 SHALL NOT 承载登录域名或 enforced 标记；本变更不做向后兼容，来源层同名旧字段由一次性迁移移除。

#### Scenario: 正常保存域名
- **WHEN** 管理员为发布到 client-app 的某企业 OIDC 方式保存域名列表与 enforced 标记
- **THEN** 控制面完成格式与唯一性校验后持久化，并写入审计记录

#### Scenario: 冲突与非法输入拒绝
- **WHEN** 保存的域名与同应用另一启用中方式重复，或包含通配符、端口、路径等非法成分
- **THEN** 写入被拒绝，原配置保持不变，错误提示指出冲突或非法的域名

#### Scenario: 管理域不受理域名
- **WHEN** 管理员尝试为 admin-app 的方式保存登录域名
- **THEN** 控制面拒绝该写入，提示域名路由仅适用于 client-app

#### Scenario: 来源与 Connection 同一不变量
- **WHEN** 管理员在方式配置界面写入域名（来源层已无此入口）
- **THEN** 控制面执行格式与应用内唯一性校验，冲突拒绝；写入、启停与删除即刻使发现目录缓存失效

#### Scenario: 强制 SSO 防锁死护栏
- **WHEN** 管理员为某方式开启 enforced，但该方式对应身份源从未完成过一次成功试登录或真实登录
- **THEN** 开启被拒绝；enforced 生效期间 issuer/clientId/redirectUri 的变更同样被拒绝，须先关闭 enforced
