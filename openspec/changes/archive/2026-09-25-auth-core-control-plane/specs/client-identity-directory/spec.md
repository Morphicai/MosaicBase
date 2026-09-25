# Spec Delta

## Purpose

将已验证的外部身份稳定映射到平台内部 ClientUser，同时避免 email、手机号和显示资料造成越权自动合并。

## ADDED Requirements

### Requirement: 外部身份唯一映射

系统 SHALL 以 `identityDomainId + connectionId + issuer + subject` 唯一标识外部身份，并将其映射到一个内部 ClientUser。email、昵称、头像和外部资料手机号 SHALL NOT 作为自动合并依据。

#### Scenario: 同 email 的不同身份
- **WHEN** 两条已验证外部身份有相同 email 但不同 connectionId、issuer 或 subject
- **THEN** 系统不自动合并其 ClientUser

### Requirement: 用户主动绑定身份

系统 SHALL 仅在用户同时证明当前平台会话和待绑定外部身份后建立新的映射；已绑定给其它 ClientUser 的身份 SHALL NOT 被自动转移。

#### Scenario: 主动绑定成功
- **WHEN** 已登录用户完成一个未绑定外部身份的重新认证
- **THEN** 该身份被绑定到当前 ClientUser，之后可用于登录
