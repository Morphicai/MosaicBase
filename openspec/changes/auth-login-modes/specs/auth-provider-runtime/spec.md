# Spec Delta

## MODIFIED Requirements

### Requirement: 统一 Provider 事务
系统 SHALL 通过 begin 与 complete 处理 Provider 认证，公开方式仅为 form、redirect、custom-ui。供应商步骤 SHALL 由适配器拥有，平台 SHALL 固定来源、账号边界与事务。complete SHALL 只在可信身份证明通过后归属账号和建立平台 Session；供应商 token SHALL NOT 返回消费端。

#### Scenario: Provider 完成认证
- **WHEN** 已启用 Connection 的 Driver 完成验证
- **THEN** 身份目录收到统一 VerifiedExternalIdentity，而 Driver 不创建 ClientUser 或签发平台 token

#### Scenario: 内置凭据请求
- **WHEN** 对启用的 username-password Connection 调用 begin
- **THEN** 返回 form 方式与允许公开的描述，不暴露凭据或账号存在性

#### Scenario: 凭据 transaction 重放
- **WHEN** 完成或已消费的事务被再次 complete
- **THEN** 拒绝请求，不重复认证和 Session 签发

## ADDED Requirements

### Requirement: 事务动作与可信完成票据
form/custom-ui 的动作 SHALL 绑定原事务和发起端；服务器 SHALL 依据部署适配器处理不透明输入，只公开安全 UI 数据。供应商身份验证完成后，平台 SHALL 返回绑定该事务的短期一次性完成票据；票据兑换 SHALL 经过来源重验和统一身份准入，且 SHALL NOT 依赖前端声明的用户身份。

#### Scenario: 任意供应商步骤
- **WHEN** 发起端提交适配器支持的动作
- **THEN** 返回下一份安全 UI 数据或完成票据，SDK 不决定供应商步骤

#### Scenario: 票据来自另一个事务或发起端
- **WHEN** 使用错 owner token、跨事务票据或已消费票据
- **THEN** 认证被拒绝，不创建 Session

#### Scenario: 等待期间来源变化
- **WHEN** 来源、Realm、绑定被停用或配置发生变化
- **THEN** 后续动作或票据兑换失败，不签平台 Cookie

### Requirement: 自定义事务取消与并发
取消 SHALL 使事务不可完成，动作和完成 SHALL 有并发保护、过期检查及请求预算。迟到的组件通知 SHALL NOT 改变已取消或已切换的登录实例。

#### Scenario: 用户取消后迟到完成
- **WHEN** 取消后再次提交动作或完成票据
- **THEN** 拒绝认证，用户状态不变
