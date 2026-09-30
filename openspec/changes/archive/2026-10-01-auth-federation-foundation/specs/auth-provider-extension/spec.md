# Spec Delta

## MODIFIED Requirements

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
