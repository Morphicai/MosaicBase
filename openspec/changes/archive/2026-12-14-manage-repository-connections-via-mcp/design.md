# Design

## Context

动机见 proposal.md。实现依赖以下现状：

- MCP 工具在 `mcp-tools.registry.ts` 注册，`deployment-onboarding-mcp.service.ts` 分发。scope 常量为 bootstrap、deployRead 和 deployWrite；setup 写要求 bootstrap 加实时超管，bind 例外允许 deploy write 加当前连接 operator。
- 命令幂等和凭据登记都依附接入流程。`OnboardingCommandEntity.commandType` 只有 `start`、`advance`、`bind`；`SecretEnrollmentService.issue(actorId, flowId, …)` 要求 flow 处于 `WAITING_EXTERNAL_AUTHORIZATION`。
- 服务层已有管理能力：`ManagedRepositoriesService` 的 `updateConnection`、`probeConnection`、`refresh`、`updateDescription`、`unbind`，`GitHubAppsService` 的 `archive`、`recover`、`cancel`、`reopenCreation`，`RepositoryGrantsService` 的 `grant` 和 `revoke`。`updateConnection()` 目前不接受 namespace，由 `streamline-delivery-admin-workspace` 扩展。
- GitHub 创建的 `browserAction` 返回 `method: "POST"` 和 manifest，由 Admin 在浏览器端构造表单提交（`openGitHubManifest`）。token 登记返回经 Admin 转发的登记页 GET 链接。
- 归档只实现了 GitHub App 流程。

## Goals / Non-Goals

Goals：

- 管理动作调用与 Admin 相同的服务层方法，权限、事务、引用检查和审计不另起一套。
- 新增持久化用于命令幂等和与连接绑定的一次性凭据登记票据。
- 每个需要用户的步骤只给一个可打开的链接。

Non-Goals：

- 不删除连接，不读取或传入秘密，不提供建仓、push、PR。
- 不改 setup 工具的语义和状态机。
- 不扩展 token 连接的归档。

## Decisions

### 1. 一个读取工具加两个带白名单 action 的管理工具

与 `deploy_advance_setup` 的形态一致，而不是每个动作一个工具。约十个独立工具会让 tools/list 膨胀，并且各自重复幂等和审计路径。

### 2. 新增 `RepositoryManagementMcpService` 承载管理动作

放在 `packages/core/src/system/mcp/repository-management-mcp.service.ts`，在 `/mcp` 分发中增加三个 case。管理逻辑不并入 setup 服务，避免把流程状态机和就绪后的管理混在一起。

权限沿用 setup 的划分：

- `deploy_get_repository_connection`：scope 与 `deploy_list_repository_connections` 相同，要求连接 operator 或超级管理员。
- `deploy_manage_repository_connection`：bootstrap scope、`platform:deploy:bootstrap` 和实时超管。
- `deploy_manage_repository`：deploy write 或 bootstrap，加当前连接 operator 和显式 namespace，复用 `setupScope()`。

`update` 的 namespace 字段依赖 `streamline-delivery-admin-workspace` 对 `updateConnection()` 的扩展。若本变更先实施，先在 Core 完成该扩展。

### 3. 命令幂等使用独立的表

新增 `op_repo_management_command`（以 commandId 作为行主键，含 actor_id、client_id、resource_type、resource_id、action、fingerprint、state、result_json、created_at），迁移为 `1798300000000-RepositoryManagementCommand.ts`，迁移内保存静态表定义。通过数据库唯一约束原子 claim：相同 commandId 和相同 fingerprint 返回原结果；fingerprint 不同返回 `SETUP_COMMAND_REUSED`；结果未确认时只读回，不重放远端写入。该迁移还创建 `op_repo_credential_ticket`，用于连接级一次性登记。

- 备选：复用 `op_onboarding_command`，把 flowId 置空并新增 commandType。它的 claim 和 recovery 绑定流程状态机，混用会增加 setup 的恢复分支，拒绝。
- 备选：不做幂等。现有 MCP 契约要求命令可恢复，拒绝。

### 4. 重新授权以连接为登记主体

新增 `RepositoryCredentialService.issue(actor, clientId, connectionId, …)`，复用同一表单渲染、CSRF、CSP 和回调保护。票据只属于发起的 actor 和 client，限时且一次性。提交后走 `updateConnection(actor, id, { credentialToken })` 的同一写入路径，随后自动 `probeConnection()`。登记完成前连接状态不变。

- `reauthorize` 只适用于 `authMode = access-token` 的连接。GitHub App 连接返回不适用错误，安装失效用 `enable` 重新核验。
- `archive` 只适用于 `authMode = github-app` 的连接。其余返回 `REPOSITORY_ACTION_NOT_APPLICABLE`。

### 5. GitHub 创建改为一个 GET 链接

`browserAction` 对 GitHub 创建改为 `method: "GET"`，`url` 指向 Admin BFF 新路由 `deploy/onboarding/github-manifest/<ticket>`，并带过期时间。该路由校验会话、bootstrap 权限和超管后，返回服务端渲染的自动提交表单，等价于 Admin 现在在浏览器端构造的表单。页面设置 `Referrer-Policy: no-referrer`，CSP 的 `form-action` 只允许 `github.com`。票据沿用 `github-create` ticket 及其过期时间。

- 备选：让 Agent 继续自己构造表单。这正是用户要去掉的步骤，拒绝。

### 6. 错误码与审计

沿用现有业务错误码（`REPO_CONNECTION_DISABLED`、`MANAGED_REPOSITORY_IN_USE`、`GITHUB_APP_*`）。新增失败码加入 setup 的失败码白名单。审计沿用 setup 的白名单，metadata 增加 `resourceType`、`resourceId` 和 `action`，不记录参数与结果正文。

### 7. 实施与归档顺序

代码、本地验证和 dev 验证可以先做。规范归档排在 `add-repository-provider-onboarding-mcp` 和 `complete-application-delivery-mcp` 之后，归档前按它们的最终条款文本复核本变更的 delta。

## Risks / Trade-offs

- [连接级动作要求 bootstrap scope，现有授权不含] → 仓库级动作不需要；文档说明需要重新 Consent 一次。
- [管理命令表与 onboarding 命令表并存] → 两张表职责清晰，文档说明；是否合并另提变更。
- [自动提交页被伪造票据滥用] → 票据绑定 actor 和 client，限时、一次性，页面校验会话和超管，表单目标只允许 github.com。
- [GitHub `enable` 的远端核验失败] → 返回现有稳定错误，连接保持已撤销。
- [撤销结果未确认] → 保留记录并显示未确认，不自动重试。

## Migration Plan

迁移新增命令表和连接凭据登记票据表，可向前滚动；回滚镜像时这两张表保留，不影响旧版本。dev 验证连接级动作前，先用现有 OAuth 客户端重新 Consent 取得 bootstrap scope。
