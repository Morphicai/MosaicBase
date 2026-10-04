# auth-provider-extension Specification

## Purpose
让受信代码和开发者独立服务扩展身份验证，约束部署期代码加载、远程凭据证明与平台身份准入，同时保持认证中心对密钥、账号归属和业务会话签发权的控制。

## Requirements

### Requirement: 部署期 npm Driver

系统 SHALL 只在构建或部署期加载明确 allowlist 的 npm Provider Driver，并要求其通过 Provider contract suite。系统 SHALL NOT 按数据库配置下载、热加载或执行任意 npm 包。

#### Scenario: 未允许 npm 包
- **WHEN** Connection 引用未在当前部署 allowlist 的 Driver
- **THEN** 系统拒绝启动该 Connection 且不执行该包代码

### Requirement: Remote Provider

系统 SHALL 允许注册独立 Provider 微服务。标准 OIDC 服务 SHALL 以固定信任配置接入；必要 Remote 凭据服务 SHALL 具有当前有效服务身份及 identity:assert grant，用户证明 SHALL 由供应商独立非对称密钥签名并绑定本次平台上下文。普通 service token 或 manifest 自声明 SHALL NOT 充当用户证明或额外身份准入。供应商 SHALL NOT 签平台 JWT 或读取其它 Connection Secret。

#### Scenario: 无 grant 的远程服务
- **WHEN** 未持有 identity:assert 的 Remote 凭据服务返回身份
- **THEN** 拒绝结果且不建立平台 Session

#### Scenario: 仅服务身份
- **WHEN** Remote 返回有效服务 token 但缺失匹配本次上下文的独立用户证明
- **THEN** 平台拒绝结果

#### Scenario: 标准第三方 IdP
- **WHEN** 管理员配置受信 OIDC issuer/client 和固定回调
- **THEN** 供应商通过标准授权码协议接入，无需复制平台数据库或私有 ticket 流程

### Requirement: 受信适配器证明能力
已部署 Driver SHALL 核验其额外身份与联系方式证明，平台 SHALL 验证通用范围及时间并拒绝未声明来源。账号安全状态能力 SHALL 只读取已配对供应商的当前账号状态。

#### Scenario: 新增方式
- **WHEN** 适配器返回合法本次联系方式证明
- **THEN** 平台按同一准入规则接受，无供应商品牌分支
