# auth-introspection Specification

## Purpose

为受信服务提供受身份及授权约束的 token 自省契约，核实管理员或客户端会话有效性，并由 server-sdk 封装统一调用，避免业务服务自行解释平台令牌。

## Requirements

### Requirement: Token 自省接口

系统 SHALL 提供受调用方服务身份与必要 grant 保护的内部 token introspection，接受 `{ token, type: "admin"|"client" }`，对有效 token 返回 `{ active: true, user, perms? }`，对无效/过期/伪造 token 一律返回 `{ active: false }` 且 HTTP 200。对 `type=client`，系统还 SHALL 验证 realm、audience、`sid` 与内部 ClientUser 状态；外部 Provider token SHALL NOT 被当作平台 client token 接受。

#### Scenario: 有效管理端 token
- **WHEN** 以有效管理员 accessToken 调用 introspect（type=admin）
- **THEN** 返回 active=true、user 基本信息、该用户全部权限码数组

#### Scenario: 有效 C 端 token
- **WHEN** 以有效 client-user accessToken 调用（type=client）
- **THEN** 返回 active=true 与 client 用户信息，无 perms 字段

#### Scenario: 无效 token 不泄露失败原因
- **WHEN** 以过期、被篡改、或随机字符串调用
- **THEN** 均返回 HTTP 200 `{ active: false }`，响应体不区分失败原因

#### Scenario: 限频
- **WHEN** 单 IP 短时间内高频调用
- **THEN** 超限请求被 429 拒绝

#### Scenario: 未授权调用方
- **WHEN** 未携带受信服务身份的调用方请求内部自省
- **THEN** 系统拒绝调用而不返回 token 对应用户资料

### Requirement: server-sdk 封装

`@mosaic-base/server-sdk` SHALL 提供 `introspect(token, type)`，内置按 token 的短 TTL
缓存，零第三方依赖。

#### Scenario: 缓存
- **WHEN** 60s 内以同一 token 调用两次
- **THEN** 第二次不发起 HTTP 请求
