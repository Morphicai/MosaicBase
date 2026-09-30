# provider-credential-assertion Specification

## Purpose
定义仅在标准联邦认证不能满足的远程凭据场景中使用的用户断言边界，使独立服务可以证明本次认证，同时不获得平台会话签发权、额外身份授信权或其它路径密钥。

## Requirements

### Requirement: 独立签名与事务绑定

Remote 凭据结果 SHALL 用供应商独立非对称私钥签发白名单身份和固定服务器上下文，校验 issuer、audience、允许算法/kid、有效期、nonce/jti、Domain/Integration/Connection/方法/指纹以及当前服务授权。平台 SHALL 只从登记的受限 JWKS 取公钥，不从 token 指定任意地址取钥；供应商 SHALL 不持有平台业务签名密钥。

#### Scenario: 正确凭据证明
- **WHEN** 受授权服务签名的结果与准确当前事务匹配
- **THEN** 平台接受统一身份，再经 RCAM 决定是否签业务 Session

#### Scenario: 篡改与重放
- **WHEN** 身份/上下文被替换、签名错误、事务过期或完成结果再次消费
- **THEN** 拒绝结果且不执行第二次业务签发

#### Scenario: 签名密钥轮换
- **WHEN** 已登记 JWKS 换成新的允许 kid
- **THEN** 平台受控刷新公钥并核验；未知/撤回密钥不能绕过签名

### Requirement: 凭据和证明输出边界

身份结果 SHALL 仅含允许身份/证据/显示资料，SHALL NOT 返回 password、token、secret、cookie 或 authorization 材料；固定 evidence.accessTokenType 有界类型元数据 SHALL 可表达。凭据只提交准确选中的供应商，SHALL NOT 放入 state/日志或自动重试其它供应商。

#### Scenario: 类型元数据
- **WHEN** 身份包含 evidence.accessTokenType 字符串且无凭据值
- **THEN** 序列化和 conformance 接受该元数据

#### Scenario: 实际凭据输出
- **WHEN** 远程身份带 accessToken/password/secret 等凭据字段
- **THEN** 签发前及平台解析时拒绝，不公开回显
