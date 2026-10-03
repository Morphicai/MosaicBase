# Spec Delta

## ADDED Requirements

### Requirement: 已审查的短信手机号证明准入
Runtime SHALL 只接收来源、当前认证、主体与手机号相符的已审查短信验证证明，经过统一身份准入后交给目录；前端 phoneVerified 标记 SHALL NOT 作为账号归属证明。

#### Scenario: 当前 Supabase SMS OTP 证明
- **WHEN** 部署的手机号 Driver 完成 /verify 并核验返回身份和手机号
- **THEN** Runtime 接受固定的供应商证明来源及证据组合，按 Domain 策略处理手机号别名

#### Scenario: 伪造手机号验证字段
- **WHEN** 未审查来源返回 verifiedPhone 或资料声称 phoneVerified
- **THEN** 不授予可信手机号归属证明或签发不匹配身份的会话
