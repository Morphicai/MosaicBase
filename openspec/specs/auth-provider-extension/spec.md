# auth-provider-extension Specification

## Purpose
让受信代码和开发者独立服务扩展身份验证，同时保持认证中心对执行代码、密钥和平台签发权的控制。

## Requirements

### Requirement: 部署期 npm Driver

系统 SHALL 只在构建或部署期加载明确 allowlist 的 npm Provider Driver，并要求其通过 Provider contract suite。系统 SHALL NOT 按数据库配置下载、热加载或执行任意 npm 包。

#### Scenario: 未允许 npm 包
- **WHEN** Connection 引用未在当前部署 allowlist 的 Driver
- **THEN** 系统拒绝启动该 Connection 且不执行该包代码

### Requirement: Remote Provider

系统 SHALL 允许注册独立 Provider 微服务。auth-service SHALL 仅调用具有效服务身份和 `identity:assert` grant 的远程服务；远程服务只能返回 VerifiedExternalIdentity，不能签发平台 JWT 或读取其它 Connection Secret。

#### Scenario: 无 grant 的远程服务
- **WHEN** 未持有 `identity:assert` 的服务尝试返回外部身份结果
- **THEN** auth-service 拒绝结果且不建立平台 session
