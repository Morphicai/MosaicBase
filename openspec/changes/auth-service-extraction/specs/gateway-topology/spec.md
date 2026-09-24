# Spec Delta

## ADDED Requirements

### Requirement: Auth 入口经 Gateway 路由

Gateway SHALL 将 Auth public、管理和内部入口显式路由到 auth-service，并且生产部署 SHALL NOT 将 auth-service 监听端口直接映射到公网。Gateway SHALL 对内部入口注入并保护可信 context。

#### Scenario: 公网 C 端认证
- **WHEN** C 端应用访问已登记 Realm 的认证入口
- **THEN** Gateway 将请求路由至 auth-service，而浏览器不需要知道其内部地址或端口

#### Scenario: 外部直连 auth-service
- **WHEN** 外部请求直接访问 auth-service 监听端口
- **THEN** 部署网络或服务边界拒绝该请求
