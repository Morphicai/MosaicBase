## ADDED Requirements

### Requirement: 受控读取已核验的 Generic OIDC 外部主体

系统 SHALL 仅在 `generic-oidc` 登录签发会话时于服务端元数据记录已核验外部主体 `{ issuer, subject }`，并在刷新轮换时与 `centerId` 一同保留，且 SHALL NOT 写入 JWT Claims 或常规验证结果。系统 SHALL 通过 `POST /api/auth/internal-oidc-actor` 仅向持有显式权限 `auth:oidc-actor:read`、使用 `mosaic-internal` Audience 且命中 fail-closed 白名单的服务返回对应外部主体，并重新核验会话、中心会话、启用绑定与 `<= 30s` 有效期上限。

#### Scenario: 白名单服务读取有效 Generic OIDC 会话外部主体

- **WHEN** 已获授 `auth:oidc-actor:read` 且在 `MOSAIC_OIDC_ACTOR_BINDINGS` 中绑定 `(serviceKey, realmKey, connectionKey, issuer)` 的服务携带有效服务身份与 `x-mosaic-audience: mosaic-internal` 请求 `POST /api/auth/internal-oidc-actor`
- **THEN** 系统返回 `{ issuer, subject, realmKey, connectionKey, expiresAt }`，其中 `expiresAt` 不超过当前时间加 `30s`；会话刷新轮换后仍可读取同一外部主体。

#### Scenario: 未授权、配置异常、跨绑定或会话撤销时 fail-closed 拒绝

- **WHEN** 调用方缺少 `auth:oidc-actor:read`、Audience 不匹配、请求体包含未声明字段、服务拥有多条绑定却省略选择器、`MOSAIC_OIDC_ACTOR_BINDINGS` 存在格式错误或重复项、会话并非 `generic-oidc`、Connection/Binding 被停用或归档、或原会话及中心会话已撤销
- **THEN** 接口拒绝请求（`403`）且不返回外部主体信息。
