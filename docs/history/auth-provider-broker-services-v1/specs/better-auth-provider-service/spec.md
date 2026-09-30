# Spec Delta

## Purpose

以随项目提供的独立 Better Auth 认证供应商验证自定义微服务扩展，让该供应商拥有其认证数据和流程，同时保持平台账号、别名唯一性、权限与业务会话的独立权威。

## ADDED Requirements

### Requirement: Independent supplier and platform owned model
Better Auth 供应商 SHALL 独立运行并通过 Provider 协议接入；平台业务数据、SDK 和会话 SHALL 只使用平台模型，不要求消费 Better Auth User/Session 或访问其密码表。

#### Scenario: Supplier replacement
- **WHEN** 管理员停用或替换 Better Auth 供应商
- **THEN** 既有 ClientUser 和业务外键保持不变

### Requirement: Provider data scope
供应商认证数据和唯一键 SHALL 按 Integration＋Identity Domain 隔离，所有查改删、批量及原子操作 SHALL 使用服务端固定 scope。

#### Scenario: Same email in independent domains
- **WHEN** 两个独立 Domain 在同一配置实例注册相同邮箱
- **THEN** 两个供应商账号互不读取、修改或认证到对方

### Requirement: Password and registration capability
已发布的密码方法 SHALL 验证该方法实际支持的标识；注册和邮箱验证 SHALL 按能力和投递状态决定是否开放。平台仅用户名注册 SHALL NOT 被强迫增加邮箱。

#### Scenario: Wrong password
- **WHEN** 用户对选中的密码路径提交错误密码或未知标识
- **THEN** 返回不泄漏账号存在性的失败，且不建立平台会话

#### Scenario: Username without email
- **WHEN** 项目只开放原生用户名密码，用户注册时未提供邮箱
- **THEN** 原有用户名流程仍可以完成，Better Auth 的邮箱要求不影响它

### Requirement: No implicit email takeover
供应商 SHALL 禁止按同邮箱隐式绑定新认证身份；同邮箱未关联状态 SHALL 经过明确的补证或返回受控错误，不得当作新近认证成功。

#### Scenario: Existing email and unlinked social account
- **WHEN** 新 Google 身份命中该供应商已有邮箱但未绑定
- **THEN** 不授予已有平台账号权限，用户须完成旧账号认证及受支持的显式链接

### Requirement: Controlled Google callback
Google 方法 SHALL 固定本次 provider 与回调，验证实际认证后才输出 ticket；仅有历史 Google 关联列表 SHALL NOT 形成原始 Google 证明。

#### Scenario: Wrong method callback
- **WHEN** 回调实际方法与用户选中的方法不同
- **THEN** 方法完成被拒绝，不建立平台会话

### Requirement: Shared migration mechanism
Provider 数据升级 SHALL 使用项目统一迁移机制，SQLite/MySQL 共享同一迁移定义；服务启动 SHALL NOT 自动同步 schema 或运行另一套迁移。

#### Scenario: Existing database start
- **WHEN** Provider 使用未完成升级的数据库启动
- **THEN** 它报告迁移需求，不能静默建表修改既有数据
