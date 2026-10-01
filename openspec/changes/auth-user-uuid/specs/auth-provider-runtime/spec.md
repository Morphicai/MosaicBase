# Spec Delta

## ADDED Requirements

### Requirement: 不可预测且稳定的平台用户标识

系统 SHALL 为每个新平台客户端用户生成随机 UUID v4，所有认证响应、会话、JWT subject、身份归属和业务引用 SHALL 使用同一个字符串 userId。用户标识 SHALL NOT 为自增数字或由邮箱、手机号、供应商 subject 派生的可预测值。不可预测标识 SHALL NOT 替代资源权限验证。

#### Scenario: 原生注册和第三方登录
- **WHEN** 原生注册或首次第三方认证创建平台用户
- **THEN** 返回 UUID v4 字符串，身份、别名、审计和会话引用相同 UUID

#### Scenario: 再次认证及跨来源归属
- **WHEN** 已有用户再次登录，或另一来源经既定 RCAM 策略归属同一个用户
- **THEN** userId 保持不变，资料查询和会话刷新使用同一个 UUID

#### Scenario: 开发数据重建
- **WHEN** 迭代期将旧自增用户模型升级为 UUID 模型
- **THEN** 明确清理客户端测试账号与会话后重建；管理员和认证来源配置保留，不提供旧数字 ID 映射或运行时兼容
