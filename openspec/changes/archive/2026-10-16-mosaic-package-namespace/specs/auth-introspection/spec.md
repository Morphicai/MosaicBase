## MODIFIED Requirements

### Requirement: server-sdk 封装

`@mosaic-base/server-sdk` SHALL 提供 `introspect(token, type)`，内置按 token 的短 TTL
缓存，零第三方依赖。

#### Scenario: 缓存
- **WHEN** 60s 内以同一 token 调用两次
- **THEN** 第二次不发起 HTTP 请求
