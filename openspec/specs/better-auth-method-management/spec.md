# better-auth-method-management Specification

## Purpose
管理员可以在既有平台后台配置自部署 Better Auth 的真实登录方式。供应商拥有凭据和运行配置，通过适配器提供就绪方式，平台保持权限、发布和业务身份边界，实现安全可重复的接入闭环。

## Requirements

### Requirement: 在线供应商设置
系统 SHALL 提供邮箱密码与已部署社交方式的可视化配置。设置 SHALL 持久化、加密敏感值，保存成功后实际生效并可跨进程重启恢复。已有 Secret SHALL 不回显；更新冲突或无效配置 SHALL 不覆盖当前生效配置。

#### Scenario: 配置社交方式
- **WHEN** 管理员保存合法凭据并启用方式
- **THEN** 微服务开始使用该方式，管理面仅返回安全摘要与版本

#### Scenario: 配置冲突
- **WHEN** 管理员提交过期版本或启用缺少必需配置的方式
- **THEN** 拒绝修改，现有认证实例与配置继续可用

### Requirement: 适配器与平台边界
设置管理 SHALL 通过受权限保护的固定来源调用和配对管理凭据执行。适配器 SHALL 提供设置语义、字段与能力目录；平台 SHALL 不复制供应商密码规则或向客户端返回其管理凭据。

#### Scenario: 无管理授权
- **WHEN** 调用方没有平台管理权限或供应商专用管理凭据
- **THEN** 不得读取管理设置或修改供应商登录方式

### Requirement: 配置到发布闭环
适配器 SHALL 返回实际开启就绪方式的 name/icon/slug、交互模式和唯一方式 ID。导入与发布 SHALL 独立；管理员 SHALL 无需先试登录。关闭方式 SHALL 停止新登录且保留平台账号关系。

#### Scenario: 开启与发布
- **WHEN** 管理员保存、检查、导入并发布方式
- **THEN** 该 Realm API/SDK 与默认 UI 可以按唯一 connectionKey 选择

#### Scenario: 关闭方式
- **WHEN** 上游方式明确关闭
- **THEN** 新认证拒绝，不删除关联用户或假装撤销已存在的平台 Session
