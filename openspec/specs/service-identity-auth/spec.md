# service-identity-auth Specification

## Purpose
定义服务间调用的身份边界：每个服务只能代表自己，能力由平台配置的 grants 决定，用户身份
不得替代服务身份。

## Requirements

### Requirement: 服务身份使用专属密钥

平台 SHALL 只保留服务身份主密钥用于派生/验证；业务服务部署时 SHALL 只获得自身专属派生密钥
和固定 `serviceKey`。SDK 的签发方法 SHALL NOT 接收任意 `serviceKey` 作为调用方身份参数。

#### Scenario: 服务签发自身 token
- **WHEN** order-service 使用自身配置签发 token
- **THEN** token 的 `sub` SHALL 为 order-service，使用其它服务的身份参数 SHALL 被拒绝

#### Scenario: 单服务密钥泄露
- **WHEN** order-service 的专属密钥泄露
- **THEN** 攻击者 SHALL 不能签发有效的 marketing-service token

### Requirement: token 绑定签发者和目标

Service Token SHALL 包含并校验 `iss`、`sub`、`aud`、`iat`、`exp`、`jti`。Gateway/目标服务 SHALL
校验 audience 与目标服务一致，并检查服务目录中的 enabled 状态。

#### Scenario: audience 不匹配
- **WHEN** 面向 points-service 的 token 调用 order-service
- **THEN** Gateway 或 order-service SHALL 返回无效身份

### Requirement: 服务自省返回运行时 grants

`POST /api/auth/introspect` 的 `type: service` SHALL 返回服务身份、trustLevel 和当前 grants；
服务下线后未过期 token 也 SHALL 返回 `active:false`。

#### Scenario: 自省返回当前授权
- **WHEN** 已启用服务使用有效 token 请求 service introspect
- **THEN** 返回的 grants SHALL 来自当前服务目录，而不是 token 自带的授权声明

### Requirement: Internal 业务调用需要目标 grant

目标服务 SHALL 使用 `@ServiceAuth()` 认证服务身份，并使用 `@RequireGrant()` 或等价策略判断
调用方能力。合法 token 本身不得默认获得所有业务写入能力。

#### Scenario: 用户 token 不能替代 service token
- **WHEN** 调用方只持有 admin/client token
- **THEN** Internal Plane 的 Service 路由 SHALL 拒绝该请求

### Requirement: 服务调用不转发用户身份取得服务能力

服务间调用 SHALL NOT 因为携带高权限 admin/client token 获得 service grant；若需代表用户，
必须同时携带受签名、受 audience 限制的 actor context。

#### Scenario: 高权限用户 token 不获得服务能力
- **WHEN** 调用方把 admin token 放入 Internal Service 路由
- **THEN** 目标服务 SHALL 将其作为无效 service identity 拒绝
