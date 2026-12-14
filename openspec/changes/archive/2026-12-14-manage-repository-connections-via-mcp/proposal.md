# Proposal

## Why

仓库接入目前只能通过 MCP 的 setup 工具创建。连接就绪后的修改、停用、恢复、重新授权和归档，以及托管仓库的刷新、解绑和拉取授权撤销，都要求用户进入管理后台。用户要求通过 MCP 完成必要的仓库连接管理，只在必须由人完成的浏览器步骤介入。

## What Changes

- MCP 增加三个受治理的管理工具，复用与 Admin 相同的服务端权限、事务、引用检查和审计：
  - `deploy_get_repository_connection`：读取连接的安全状态、授权 namespace、操作员和引用数量。
  - `deploy_manage_repository_connection`：以 `commandId`、`connectionId` 和白名单 `action` 执行 `update`、`probe`、`disable`、`enable`、`reauthorize`、`archive`。`reauthorize` 只适用于 token 连接，`archive` 只适用于 GitHub App 连接，其余连接返回不适用错误。Gitea 和 GitLab 连接的归档另提变更。
  - `deploy_manage_repository`：以 `commandId`、`repositoryId` 和白名单 `action` 执行 `refresh`、`update`、`unbind`、`revoke-grant`。
- OAuth scope 沿用 setup 的划分：连接读取和托管仓库级动作使用 deploy read 或 deploy write 加当前连接操作员，与 bind 例外一致；连接级动作要求 bootstrap scope、业务权限和实时超管。现有授权不含 bootstrap 的客户端需要重新 Consent 才能使用连接级动作。
- 需要用户完成的浏览器步骤（GitHub App 创建、GitHub 安装、token 登记）由 MCP 返回一个可直接打开的限时链接，不再要求 Agent 代为构造表单提交。链接页面经 Admin 现有的登记页通道提供。
- 凭据值仍只经浏览器登记页进入秘密存储，MCP 的输入和输出不接触凭据。
- 保持不变：不提供建仓、push、PR、秘密读取、日志读取、任意供应商代理或 push-to-deploy；进行中的流程继续由 setup 工具推进。
- **BREAKING**（规范）：修改 `固定且最小的通用工具面`、`可选 webhook 与禁止能力`、`独立 bootstrap、bind 例外与实时授权` 和 `首版不提供破坏性或任意代理能力` 四条首版边界，把受治理的管理工具列为连接、仓库和拉取授权管理的唯一路径。
- 文档对齐：本变更涉及的 MCP 文档在同一变更内更新，并修正已过时的描述。
  - `docs/SDK.md`：MCP 工具表、权限表和接入章节增加三个管理工具、各自的 scope 与链接式 `browserAction`。
  - `docs/DEPLOY_APPLICATION_GUIDE.md`：MCP 接入章节的「8 个接入工具」和「首版没有删除工具」随本变更更新。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `deployment-onboarding-mcp`: 增加连接就绪后的管理工具、对应的 scope 划分和可直接打开的浏览器步骤链接；调整首版工具面与禁止能力条款。主规范由 `add-repository-provider-onboarding-mcp` 归档时创建，本变更的增量以其归档后的文本为基线。
- `application-lifecycle-mcp`: 调整首版禁止能力条款；管理动作只在 manage 工具中提供，不进入部署生命周期工具。

## Impact

- Core：`packages/core/src/system/mcp/{mcp-tools.registry,deployment-onboarding-mcp.service}.ts`，`packages/core/src/system/deploy/repositories/{managed-repositories.service,github-app.service}.ts` 的管理入口，GitHub Manifest 托管页与登记页的链接来源，以及对应测试。
- 持久化：现有命令幂等记录和凭据登记都依附接入流程；对已就绪连接的管理命令和重新授权需要不依附流程的归属方式，由 design 决定。
- Admin BFF：`repository-management.ts` 增加 GitHub Manifest 托管页和登记页的路由。
- 文档与规范：`docs/SDK.md`、`docs/DEPLOY_APPLICATION_GUIDE.md` 的 MCP 接入章节，以及上述两个主规范。
- 顺序依赖：`add-repository-provider-onboarding-mcp` 与 `complete-application-delivery-mcp` 先同步并归档；本变更在这之后归档，并以其归档后的条款文本为准。
