# service-governance-mcp Specification

## Purpose
让拥有授权的操作者通过既有 Mosaic `/mcp` 完成服务目录维护、应用声明审批、Portal 多域名映射治理，以及经超级管理员与独立 scope 门控的 Site Login 和 Admin ESMApp 操作。

## Requirements

### Requirement: 独立 OAuth Scopes 与运行时权限校验
Mosaic `/mcp` SHALL 提供 `platform:service:read`、`platform:service:write` 和高风险 `platform:service:admin` 三个 OAuth scope，并在 Consent 页面清晰展示各自边界。所有 `service_*` 和 `portal_domain_*` 工具 SHALL 同时校验 token scope 与当前用户运行时权限；仅持有 token scope SHALL NOT 替代当前 `PermService` 校验。

#### Scenario: 缺少写 scope 或业务权限
- **WHEN** 仅持 `platform:service:read` token 的客户端调用写工具，或持 `platform:service:write` token 但用户当前缺少 `platform:service:write` 权限
- **THEN** 分别返回 `INSUFFICIENT_SCOPE` 或 `SERVICE_MANAGEMENT_ACCESS_DENIED`，不改变服务目录或域名状态

#### Scenario: 高风险动作要求独立 scope 与超管身份
- **WHEN** 调用 `service_revoke_esmapp`、`portal_domain_set_identity`，或在 `service_approve_application` 中传入 `esmAppEntries` / `trustEsmAppCode`
- **THEN** 缺少 `platform:service:admin` 时返回 `INSUFFICIENT_SCOPE`，非当前超级管理员时拒绝执行

### Requirement: 服务目录与应用声明治理工具
MCP SHALL 通过 `service_list`、`service_list_applications`、`service_get_application`、`service_upsert_manual`、`service_remove_manual`、`service_register_application`、`service_approve_application`、`service_set_application_enabled`、`service_remove_application` 和 `service_revoke_esmapp` 复用 `ServiceRegistryService` 与 `ApplicationDiscoveryService` 的基线和乐观锁约束。`service_upsert_manual` SHALL 拒绝设置 `adminEsmApp`。

#### Scenario: 乐观锁冲突与手动 ESMApp 拒绝
- **WHEN** 写入携带过期的 `expectedRevision`，或 `service_upsert_manual` 传入 `adminEsmApp`
- **THEN** 分别返回 `SERVICE_CONFIGURATION_CONFLICT` 或拒绝请求，不覆盖现有记录

### Requirement: Portal 域名映射治理与站点身份隔离
MCP SHALL 通过 `portal_domain_list`、`portal_domain_history`、`portal_domain_preview`、`portal_domain_publish`、`portal_domain_approve_request`、`portal_domain_disable`、`portal_domain_rollback` 和 `portal_domain_set_identity` 复用 `PortalDomainService` 的校验与版本历史。`portal_domain_preview` 与 `portal_domain_publish` 的契约 SHALL 不包含 `identity` 字段，站点身份登记与撤回仅通过 `portal_domain_set_identity` 执行。

#### Scenario: 普通发布与站点身份分离
- **WHEN** 调用方在 `portal_domain_publish` 中传入 `identity`
- **THEN** schema 校验直接拒绝；仅超管持 `platform:service:admin` 调用 `portal_domain_set_identity` 可登记或撤回站点身份

#### Scenario: 带冒号后缀的域名冲突错误归一化与审计脱敏
- **WHEN** `PortalDomainService` 抛出如 `PORTAL_PATH_CONFLICT: /path` 的异常
- **THEN** MCP 将其归一化为稳定业务错误码 `PORTAL_PATH_CONFLICT`，审计日志仅记录白名单标量字段且不记录完整配置或输入载荷
