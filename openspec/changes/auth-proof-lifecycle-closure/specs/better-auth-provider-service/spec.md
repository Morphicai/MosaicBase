# Spec Delta

## ADDED Requirements

### Requirement: 可信证明与无密码账号建立
供应商 SHALL 签署本次联系证明和账号安全版本，SHALL NOT 把历史验证标记或客户端字段当成本次证明。无密码账号 SHALL 根据真实能力提供近期认证后的密码建立入口。

#### Scenario: OTP 用户建立密码
- **WHEN** 用户完成近期邮箱 OTP 并在账号页建立密码和用户名
- **THEN** 新用户名密码可登录并归属相同账号，未验证或过期请求被拒绝
