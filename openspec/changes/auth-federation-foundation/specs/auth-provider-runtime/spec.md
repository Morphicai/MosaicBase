# Spec Delta

## ADDED Requirements

### Requirement: 标准联邦认证与本次证明

系统 SHALL 优先以 OIDC authorization code + PKCE 接入交互式 IdP，固定发行者、运行应用、回调和事务；核验签名、算法、issuer、audience/azp、时间、state、nonce。身份及额外声明 SHALL 经来源准入后交目录；供应商 token SHALL NOT 出现在平台 SDK 响应。认证时间 SHALL 使用可信认证事件，签发时间不能代替旧账号再认证。

#### Scenario: 标准 IdP 登录
- **WHEN** 已配置标准 IdP 返回匹配 state 的 code 和有效 ID token
- **THEN** 平台解析供应商身份并由 RCAM 归属后发平台 Cookie，供应商无需实现私有 begin/complete

#### Scenario: 签名或事务替换
- **WHEN** 返回错 nonce/issuer/audience/azp/算法/过期签名或被消费的 state
- **THEN** 认证失败且不签平台 Session

#### Scenario: 声明原始方法但没有证据
- **WHEN** 托管 IdP 仅返回自己的 subject 或历史关联账号列表
- **THEN** 平台只接受供应商身份，不凭 hint/列表生成 Google 原始锚点

#### Scenario: 再认证时间
- **WHEN** 旧会话只获得新签发 token，未满足补证需要的认证时间
- **THEN** 不把 iat 当作刚完成再认证，不完成旧账号补证
