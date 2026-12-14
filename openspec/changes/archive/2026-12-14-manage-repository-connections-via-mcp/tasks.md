# Tasks

## 1. 持久化与服务骨架

- [x] 1.1 新增迁移 `1798300000000-RepositoryManagementCommand.ts`、实体 `RepositoryManagementCommandEntity`、对应 schema 快照和 `repository-management-command.migration.spec.ts`；该 migration 测试在空库和既有完整 schema 上都通过。
- [x] 1.2 新增 `RepositoryManagementMcpService`，以数据库唯一约束原子 claim commandId，相同 fingerprint 返回原结果，不同返回 `SETUP_COMMAND_REUSED`，unconfirmed 只读回；Core 测试覆盖重放、冲突和 unconfirmed 不重放。

## 2. 读取与仓库级动作

- [x] 2.1 实现 `deploy_get_repository_connection` 的安全 DTO（状态、namespace、操作员、引用仓库数、GitHub App 与安装标识），权限与连接列表一致；Core 测试覆盖脱敏和越权拒绝。
- [x] 2.2 实现 `deploy_manage_repository` 的 `refresh`、`update`、`unbind`、`revoke-grant`，权限复用 `setupScope()`；Core 测试覆盖 `MANAGED_REPOSITORY_IN_USE`、撤销未确认和越权。
- [x] 2.3 在 `mcp-tools.registry.ts` 注册三个工具并接入 `/mcp` 分发，tools/list 按 scope 过滤；Core 测试覆盖 deploy write 客户端可见仓库级工具、不可见连接级工具，直接调用连接级工具返回权限错误。

## 3. 连接级动作

- [x] 3.1 实现 `update`（namespace、操作员）、`probe`、`disable`、`enable`，其中 GitHub 连接的 `enable` 走 `recover()` 重新核验；权限为 bootstrap 加实时超管；Core 测试覆盖停用后返回 `REPO_CONNECTION_DISABLED`、GitHub 恢复的三种结果和越权。
- [x] 3.2 实现 `archive`（仅 GitHub App 连接）和适用范围校验，新增 `REPOSITORY_ACTION_NOT_APPLICABLE` 并加入失败码白名单；Core 测试覆盖引用冲突和 token 连接不适用。
- [x] 3.3 实现 `reauthorize`（仅 token 连接）：`RepositoryCredentialService.issue`，提交后经 `updateConnection()` 写入并自动探测；Core 测试覆盖登记前状态不变、GitHub 连接不适用、票据归属和过期。

## 4. 浏览器步骤链接

- [x] 4.1 Admin BFF 新增 GitHub Manifest 托管页路由（校验会话、bootstrap 和超管，服务端渲染自动提交表单，`Referrer-Policy: no-referrer`，`form-action` 只允许 github.com）；MCP 的 GitHub 创建 `browserAction` 改为带过期时间的 GET 链接；Core 与 Admin 测试覆盖无会话拒绝和表单目标。
- [x] 4.2 链接过期时页面说明并指向 `deploy_get_setup`；Core 测试覆盖过期票据不推进流程。

## 5. 文档与本地验证

- [x] 5.1 更新 `docs/SDK.md` 的工具表、权限表和接入章节（共 11 个工具、各自 scope、链接式 `browserAction`），以及 `docs/DEPLOY_APPLICATION_GUIDE.md` 的 MCP 章节（工具数量、删除「首版没有删除工具」等过时描述）；`pnpm check:docs` 通过。
- [x] 5.2 扩展 `scripts/verify-repository-provider-onboarding-mcp.mjs` 的管理工具检查，并以 `scripts/verify-repository-management-local.mjs` 实际运行三个管理工具的隔离 fake Provider 路径；Core 相关套件、`tsconfig.build.json` 生产源码类型检查和生产构建通过。
- [x] 5.3 运行 `openspec validate manage-repository-connections-via-mcp --strict` 和 `git diff --check`，并在 `verification.md` 记录本地验证结果。

## Workflow follow-up

- dev 发布后，用现有 OAuth 客户端重新 Consent 取得 bootstrap scope，验证连接读取、仓库刷新与解绑、拉取授权撤销和 GitHub 连接 `enable`；不对正式的 `morphicai-org` 连接执行停用或归档。
- `add-repository-provider-onboarding-mcp` 与 `complete-application-delivery-mcp` 归档后，复核本变更 delta 的条款文本，再归档并同步主规范。
- 在 Mosaic Base ledger 更新对应任务的进度和证据引用。
