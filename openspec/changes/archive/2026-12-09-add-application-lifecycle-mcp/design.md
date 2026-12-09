# Design

## Context

现有 `McpController` 已将 `/mcp` 交给官方 Streamable HTTP transport；`McpService` 每次调用重新验证 OAuth grant、用户、credentialVersion，并由 `AuthService` 加载当前权限。`McpToolsRegistry` 负责 scope 可见性和 JSON Schema，`McpAuditService` 通过 OperationLog 保存白名单元数据。该入口可以直接扩展，无需新 transport、OAuth 服务或 Portal 路由。

部署侧已有真实可复用能力：托管仓库按连接 operator 和 namespace 限制访问；分支预览读取根目录 `mosaic.app.yaml`；注册固定分支和声明快照；仓库×目标授权生成只读 Deploy Key；部署尝试持久化 manifest 快照并以 `activeKey` 串行；后台每 10 秒轮询活跃尝试；健康部署才推进集成与服务目录。当前缺口是：MCP 未导入 DeployModule；若直接调用服务会绕过 controller 上的 `platform:deploy:*` 权限；`triggerDeploy` 没有客户端命令恢复键且会等待一次投影；Driver 只有 stop，没有 start/restart；现有 sanitize 结果含 credentialRef、driverConfig、完整声明/环境覆盖或失败日志，不能原样暴露给 MCP。

主要行为契约见 [application-lifecycle-mcp](specs/application-lifecycle-mcp/spec.md)、[OAuth delta](specs/cms-oauth-server/spec.md) 和 [MCP delta](specs/cms-mcp-server/spec.md)。

## Goals / Non-Goals

**Goals:**

- 一个 `/mcp`、一套 OAuth、一份工具 Registry；部署调用与 Admin/API 复用同一领域服务和治理规则。
- scope 是客户端能力上限，实时用户权限是独立必要条件；二者均不可代替仓库×目标授权或应用×环境权限。
- 部署提交可用 commandId/deploymentId 恢复，构建不占用一次长 MCP 调用；运行控制只作用于明确的既有实例。
- 返回、错误和审计都采用部署专用白名单，不依赖“底层字段目前没有秘密”的假设。

**Non-Goals:**

- 不把现有管理 controller 作为 MCP 的内部 HTTP 后端，不引入通用 REST/Coolify 代理。
- 不重新设计部署队列、服务目录或集成审批，不实现部署取消、回滚、删除或秘密管理。
- 不让启动/重启隐式变成 redeploy，不把停止等同于解除 Gateway、服务目录或授权。
- 不在本变更中创建宣传页或博客内容，也不以本地 fake driver 验收替代真实 dev 验收。

## Decisions

### D1 在统一 MCP 内增加部署适配器，权限在适配器与领域服务双层执行

新增 `ApplicationLifecycleMcpService`，由 `McpService` 仅按已注册的 `deploy_*` 名称分派；CMS 分派保持原路径。McpModule 导入 DeployModule，DeployModule 只导出所需的仓库、注册、授权、编排和运行控制服务，不导出 controller 或 Driver 内部传输。

适配器在调用无自带权限的服务前显式检查当前用户权限；权限匹配统一使用 `@mosaic-base/permission.matches`。OAuth scope 只做精确字符串包含判断，因为 scope 不是角色通配权限。触发和运行控制仍在编排/运行控制服务内重新读取 `PermService`，与现有动态权限路径一致。

| 工具 | 输入摘要 | OAuth scope | 实时业务授权与领域调用 |
| --- | --- | --- | --- |
| `deploy_list_repositories` | `releaseOnly?` | `platform:deploy:read` | `platform:deploy:read`；`listRepositories`，再由连接 operator 范围裁剪 |
| `deploy_list_branches` | repositoryId、page? | read | read + 仓库可见性；`branches` |
| `deploy_list_targets` | 无 | read | read；`DeployTargetService.list` |
| `deploy_list_applications` | 无 | read | read；`AppRegistrationService.list` |
| `deploy_list_deployments` | appId?、envName?、targetId?、limit?（1–50） | read | read；编排历史的受限过滤查询 |
| `deploy_get_deployment` | deploymentId 或 commandId，恰好一个 | read | read；commandId 仅查当前用户提交的命令 |
| `deploy_get_application_status` | appId、envName?、targetId? | read | read；应用、部署投影和集成只读视图 |
| `deploy_preview_application` | repositoryId、branch | `platform:deploy:write` | 当前 `platform:deploy:write` + 仓库范围；`previewFromRepository` |
| `deploy_register_application` | repositoryId、branch、expectedCommitSha | write | write + 仓库范围；`registerFromRepository` |
| `deploy_grant_repository_target` | repositoryId、targetId | write | write + 仓库范围；`RepositoryGrantsService.grant` |
| `deploy_trigger_deployment` | commandId、appId、envName、targetId、manifestDigest、confirmVolumesRemoved? | write | 编排重新检查 `deploy:{env}:{app}`；不要求全局 deploy write |
| `deploy_start_application` | appId、envName、targetId | write | 运行控制重新检查同一动态权限 |
| `deploy_stop_application` | 同上 | write | 同上 |
| `deploy_restart_application` | 同上 | write | 同上 |

tools/list 继续只按 token scope 过滤，避免在发现阶段泄露资源存在性；真正列表和调用才加载当前用户并裁剪资源。完整工作流客户端需同时申请 read/write；write 不隐式包含 read。未授权仓库沿用 `MANAGED_REPOSITORY_NOT_FOUND`，不区分“不存在”和“其他操作员可见”。

备选方案“为每个工具新增平行管理 API 再由 MCP 调 HTTP”被否决：会重复 DTO、权限和审计，并引入 OAuth token 不能调管理 API 的额外桥接。

### D2 OAuth 只扩允许清单，不改变既有 grant 语义

在 OAuthService 增加 `DEPLOY_SCOPES = ["platform:deploy:read", "platform:deploy:write"]`，再组成 `MCP_SCOPES`。同一常量驱动 AS metadata、Protected Resource Metadata、resource grant、DCR allowlist 和 introspection scope 投影。Consent 增加两个明确文案：读取仓库/应用/部署状态，以及注册、授权、部署和启停应用。

旧 client 不必改 metadata，旧 token 不含新 scope，因此看不到也不能调用新工具。新 client 可只申请部署 scopes；它不获得任何 `cms_*` 工具。现有内容 token 的权限和工具数量不变。scope 与业务权限码即使字符串相同，也分别来自 OAuth grant 和实时用户角色，绝不合并为一个判断。

### D3 部署提交复用现有尝试记录，以 commandId 做恢复而非新建任务系统

`DeploymentEntity` 增加 nullable `clientCommandId`（UUID 字符串）和 `commandFingerprint`（SHA-256），并对 `(startedBy, clientCommandId)` 建唯一索引。fingerprint 只覆盖 appId、envName、targetId、manifestDigest、confirmVolumesRemoved，不包含秘密或声明正文。旧 Admin/API 行保持 null；MCP 必须提供 commandId 和 manifestDigest。

提交顺序如下：

1. 加载应用并用最新角色检查 `deploy:{env}:{app}`；计算 fingerprint。
2. 若当前用户已有该 commandId：fingerprint 相同则返回原记录且不重新检查供应商可用性、不再次执行；不同则返回 `DEPLOYMENT_COMMAND_REUSED`。MCP inputSchema 只接受小写 UUID，避免同一 UUID 的大小写变体形成不同恢复键。
3. 新命令继续现有 manifestDigest、环境、Target、卷确认、秘密、来源与仓库×目标授权检查。
4. 在供应商调用前保存独立 `submitting` 记录。唯一索引或 activeKey 冲突时重新读取：同命令同参数返回原记录；不同命令保持 `DEPLOYMENT_IN_PROGRESS`。
5. 执行既有 ensureApp/deploy。接受后记录 supplier ref 并转 queued；响应丢失转 unknown，不自动重试。
6. MCP 路径不等待首次 `refreshProjection`，立即返回安全投影；现有 10 秒轮询负责 queued/building/verifying/healthy/failed。现有 Admin/API 仍保留当前首次刷新行为。

因此客户端即使在供应商响应或 MCP 响应中断时，也可用 commandId 找到已持久化记录。commandId 重试是查询原命令结果，不是“再部署一次”。构建仍是异步；本设计不声称提交阶段零等待，也不引入内存 fire-and-forget 队列。

备选方案“每次 MCP 超时都重新 trigger”被否决，因为供应商可能已经接受；备选“新建通用作业队列”超出现有持久化尝试和轮询已能覆盖的首版需求。

### D4 状态查询区分构建尝试、运行投影和最近健康版本

编排历史查询增加可选 appId/envName/targetId 和 1–50 条限制，默认 20；不按任意字段拼接 SQL。`deploy_get_deployment` 返回指定尝试，commandId 查询带当前 startedBy 约束。

`deploy_get_application_status` 按应用及可选环境/目标分组，返回每组：环境级 integration 只进入实际存在部署尝试的 `(envName, targetId)` 组，不得生成 `targetId` 为空的组；同一环境的多个目标共享该环境级 integration 摘要，但最新尝试与最近健康版本严格按目标分组。每组包含：

- 最新尝试的构建/部署状态；
- 最近一次 `attemptPhase=healthy` 的部署及其运行投影；
- 当前 integration 状态、approvalDeploymentId、已声明/已批准域名和 pendingReason；
- 可安全公开的运行 URL、checkedAt、isStale、isDeploying 和 sourceRevision。

最新失败不能覆盖“最近健康版本”的独立字段，integration 待审批也不能被描述为已接入。状态读取不强制 Target active，停用后仍能读取最后投影或由既有巡检恢复真实状态。

### D5 运行控制进入 Supplier 契约和控制面服务

新增 `ApplicationRuntimeControlService`，输入必须是 appId+envName+targetId 精确三元组。服务重新检查 `deploy:{env}:{app}`，拒绝任何同应用环境的活跃发布，解析该三元组最新一条有 supplierAppId 的记录，并要求 Target active、lastProbeOk 和已注册 Driver。找不到实例返回 `RUNTIME_INSTANCE_NOT_FOUND`；条件冲突使用现有部署冲突语义。

`DeploySupplierDriver` 增加 `start` 和 `restart`，保留已有 `stop`；fake driver 与 Coolify 实现同一一致性套件。Coolify 映射到经当前支持版本核实的 start/restart REST 端点，restart 不得由 deploy 替代。控制面只传已有 DeployHandle，不重新构造声明、环境或 Deploy Key。

供应商明确接受后返回 `{ accepted: true, action, deploymentId, ...safeProjection }`。随后可做有界单次运行状态刷新；读取失败只返回 accepted + stale/unknown，不把“已接受”写成“已健康/已停止”。响应丢失返回 `RUNTIME_ACTION_UNCONFIRMED` 和 deploymentId，不自动重放。既有健康巡检继续刷新被控制实例，即使其最新构建尝试失败，也只更新运行投影，不改写该次构建结果。

运行控制不创建 Deployment 新行、不推进 integration、不改服务目录、grants、Gateway 或公开入口。停止不会自动删除路由，启动也不会绕过待审批状态。

### D6 MCP 专用 DTO 和错误白名单阻止秘密透传

不直接返回领域服务的 sanitize 结果。适配器按工具构造新对象：

- 仓库：id、path/name、visibility、archived、defaultBranch、releaseEligible、connection id/name/provider；不含 credentialRef、operators、namespace 内部详情或凭据 URL。
- Target：targetId、name、driverKey、capabilities、state、cloudLabeled、lastProbeAt/Ok、createdAt；不含 baseUrl、credentialRef、driverConfig。
- 应用和声明预览：appId、name、codeSourceId、manifestDigest、安全的服务/域名/来源摘要；env 只含 key、kind、required。原始 YAML、env default、envOverrides、ref 目标、repoRef 和 Deploy Key 材料均不返回。
- 授权：id、repositoryId、targetId、version、state、verifiedAt、lastOperationCode；公钥正文和 privateKeyRef 也不返回。
- 部署：deploymentId、commandId、app/target/env、attemptPhase、state、时间、stale/deploying、manifestDigest、sourceRevision 和安全 URL；不含 supplier token/ref、runtime identity、failureSummary tail 或上游响应。

只有已验证为 http(s)、无 userinfo 且属于预期供应商/声明来源的 URL 才可返回；返回前删除 query 和 fragment，避免合法主机 URL 携带秘密。`MANIFEST_INVALID` 的 details 固定为 `issues: [{ field, code }]`，field 是声明字段路径、code 是稳定约束代码，不包含原始非法值、解析消息或原始 YAML；domainConflicts 可返回域名与冲突方。未预期异常继续归一为 `MCP_INTERNAL_ERROR`。

`normalizeMcpFailure` 只把明确的用户权限代码归为 `DEPLOYMENT_ACCESS_DENIED`；`GITHUB_APP_REVOKED` 等白名单业务状态即使使用 403 也保留原 failureCode，原有无声明 CMS 403 仍映射 `CONTENT_ACCESS_DENIED`。缺失环境值使用 `ENV_VALUE_MISSING` / `SECRET_VALUE_MISSING` 和经过格式校验的 envKey。部署参数校验使用 `DEPLOYMENT_INPUT_INVALID`；白名单业务错误以 `isError:true + structuredContent.failureCode` 返回，文本也只含稳定代码或审核过的安全摘要。

### D7 审计复用 OperationLog，但扩展的是元数据白名单

McpAuditService 增加可选 repositoryId、targetId、appId、envName、deploymentId、commandId 字段，序列化为固定 snake_case 键。McpService 从已校验输入和安全结果提取这些标识，不保存 params/result。注册后补 appId，触发/运行控制后补 deploymentId；失败时仅使用已验证输入中的受限标识。

匿名 401 保持现有 transport 审计且身份字段为空。OperationLog 写入失败仍告警降级，不回滚部署或授权，也不自动重试业务调用。底层部署服务原有审计继续保留；MCP 审计记录客户端调用链，两者以 requestId/业务标识互补，而不是把敏感 before/afterData 带入 MCP 日志。

### D8 文档与验收分层

更新 `docs/SDK.md` 的 scope、14 个部署工具、输入/恢复/错误示例，以及 `docs/DEPLOY_APPLICATION_GUIDE.md` 和 `docs/DEPLOY_DELIVERY.md` 的 Agent 路径。新增 `scripts/verify-application-lifecycle-mcp.mjs`，复用官方 SDK 的 discovery、DCR、PKCE、浏览器 Consent 和 Streamable HTTP，不复制管理员密码到 Agent，不打印 token、配置或结果中的敏感字段。

当前代码完成边界是实现、针对性单元/集成测试、Core 生产源码类型检查（`tsconfig.build.json`）、生产构建和文档检查全部有实际结果；完整 `tsconfig.json` 的已证实存量依赖问题单列，不宣称全量 typecheck 通过。这些检查只证明实现与 fake/集成契约。构建后的统一使用环节才部署同一候选到 Morphix dev，使用已配置的 GitHub 连接、仓库和 Coolify Target 走 MCP 闭环，再发布一个不替换首页的宣传页，并用现有 CMS MCP 开启 dev 博客内容管理和公开浏览。上述外部使用均不是当前代码任务的完成或勾选阻塞，且不得把本地通过回填为真实使用已通过。

## Risks / Trade-offs

- [提交响应前仍可能耗时，客户端过早断开] → commandId 在供应商调用前持久化，查询工具按当前用户+commandId 恢复；文档禁止盲目重试。
- [commandId 唯一索引在不同数据库对 null/并发语义有差异] → 新行均为 MCP 非空 command，旧行 null；以 SQLite 迁移/并发测试和 dev PostgreSQL 实测验证，不用运行时 synchronize。
- [启动/重启供应商行为与部署不同] → 扩展 Driver 契约和一致性套件，Coolify 真实 dev 复验；不伪造为 redeploy 或即时健康。
- [停止后最近健康版本的构建记录仍显示 healthy attemptPhase] → 明确区分构建结果与 state 运行投影，checkedAt/stale 一并返回，不改写历史构建结果。
- [白名单遗漏导致敏感字段泄露] → 对每个工具做响应键和秘密 canary 测试；错误 details 也白名单化，禁止直接 JSON.stringify 领域结果到审计。
- [只读全局权限与仓库 operator 是不同维度] → 两层都检查；触发已注册应用时不额外要求仓库浏览权限，沿用“部署员不能浏览其他仓库但可使用已授权来源”的现有边界。
- [真实验收会留下应用和运行资源] → 使用唯一命名的专用 fixture，最终停止并记录残留；首版不借验收偷偷加入删除工具，也不重置现有体验站。

## Migration Plan

1. 通过新 TypeORM 迁移添加 `client_command_id`、`command_fingerprint` 和 `(started_by, client_command_id)` 唯一索引；生产保持 `DB_SYNCHRONIZE=false`。存量行均为 null，无历史数据回填或清理。
2. 同版本打包 Core 的迁移、OAuth/MCP、部署提交与 Driver 改动。当前阶段先跑迁移测试、定向测试、类型检查和生产构建；旧 Admin/API 不传 commandId，行为保持。dev 部署留待后续统一使用环节。
3. 回滚应用代码时使用不可变旧候选；已签发的新 scope token 在旧代码下不能调用新工具。数据库 down 迁移仅在确认不再需查询新命令元数据后删除索引和两列，不删除部署历史、应用、仓库或授权。
4. 后续 dev 使用验收使用隔离应用、环境和域名；记录候选版本、deploymentId/commandId、权限角色和审计 requestId。不得重置现有站点或复用首页域名。
