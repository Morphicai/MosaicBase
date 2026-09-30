# Spec Delta

## Purpose

定义独立认证供应商与平台之间可跨语言复用的服务协议，支持能力发现、明确方法的认证、短期完成凭据和签名结果，使供应商可以证明用户身份而不能直接授予平台业务权限。

## ADDED Requirements

### Requirement: Authorized provider commands
系统 SHALL 只接受已登记、已启用且具 identity:assert 的服务作为认证供应商；管理及运行命令 SHALL 验证调用服务、受众和授权，静态元数据 SHALL 不包含密钥。

#### Scenario: Unauthorized caller
- **WHEN** 未授权服务或错误受众调用 begin/complete
- **THEN** 请求被拒绝，认证状态和平台会话均不创建

### Requirement: Fixed transaction context
系统 SHALL 将每个供应商 flow 固定到平台事务、Domain、Realm、Integration、Connection、上游方法、配置指纹、nonce 和截止时间；客户端 SHALL NOT 通过请求字段替换这些上下文。

#### Scenario: Context substitution
- **WHEN** 完成请求中的 Domain、Connection、方法或 nonce 与开始时不同
- **THEN** 请求被拒绝且不建立平台会话

### Requirement: Signed authentication result
认证完成结果 SHALL 使用供应商专属签名绑定身份摘要、事务上下文及有效期；普通服务身份令牌 SHALL NOT 单独授权用户登录。

#### Scenario: Tampered result
- **WHEN** 合法签名 envelope 搭配被修改的 subject 或 profile 返回
- **THEN** 平台拒绝结果

#### Scenario: Revoked service
- **WHEN** 供应商在认证过程中被撤销 identity:assert 或停用
- **THEN** 平台拒绝其完成结果，即使签名仍有效

### Requirement: One time redirect completion
跳转认证 SHALL 通过短期不透明 ticket 返回平台固定回调；ticket SHALL 原子消费并绑定原 flow，且 SHALL NOT 包含可读身份、密码或 token。

#### Scenario: Replay or expired ticket
- **WHEN** 已使用或过期 ticket 再次完成认证
- **THEN** 请求被拒绝且没有第二次会话签发

### Requirement: Provider failure stays local to selected path
供应商不可达、取消或认证失败 SHALL 返回准确错误；系统 SHALL NOT 将用户凭据自动重试到其它供应商或同进程实现。

#### Scenario: Provider outage
- **WHEN** 选定供应商服务不可达
- **THEN** 客户端获得可恢复的该路径错误，其它供应商不收到凭据
