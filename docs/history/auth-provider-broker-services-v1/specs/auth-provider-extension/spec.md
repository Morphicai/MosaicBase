# Spec Delta

## MODIFIED Requirements

### Requirement: Remote Provider
系统 SHALL 允许注册独立 Provider 微服务，只调用具当前有效服务身份与 identity:assert 的来源。微服务 SHALL 通过统一元数据、方法发现及 begin/complete 协议返回与本次事务签名绑定的已验证身份；微服务 SHALL NOT 签发平台 JWT、读取其它 Connection Secret 或通过自声明获得额外身份证明信任。

#### Scenario: 无 grant 的远程服务
- **WHEN** 未持有 identity:assert 的服务尝试返回外部身份结果
- **THEN** 平台拒绝结果且不建立平台 session

#### Scenario: 注册第三方服务
- **WHEN** 第三方实现同一协议并获得明确授权
- **THEN** 平台可以发现其支持的交互并调用认证，业务用户模型和 SDK 不需要使用该服务的私有类型
