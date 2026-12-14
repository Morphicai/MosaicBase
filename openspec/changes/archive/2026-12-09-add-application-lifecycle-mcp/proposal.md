# Proposal

## Why

当前 `/mcp` 只覆盖内容、站点配置和只读 Skill；应用从已授权仓库注册、仓库×目标拉取授权、手动部署、状态查询及运行控制仍只能在 Admin/API 操作。现在优先补齐这条受治理的 Agent 路径，使后续能够先部署 Morphix dev，再通过 Mosaic OAuth + MCP 和现有 GitHub Provider 发布独立宣传页并管理公开博客，而不把 MCP token 变成绕过应用权限、集成闸或密钥边界的超级凭据。

## What Changes

- 在现有统一 `/mcp` Streamable HTTP transport 上增加 14 个 `deploy_*` 工具：仓库/分支/声明预览、目标与应用列表、从仓库注册应用、仓库×目标授权、触发部署、部署记录与应用状态查询，以及已有应用实例的启动、停止、重启。
- 新增 `platform:deploy:read` 与 `platform:deploy:write` 两个 OAuth scopes，纳入 discovery、DCR、Consent 和 token resource grant；旧 token 不自动获得新工具。每个调用仍实时加载用户并执行当前业务权限、仓库操作员/namespace 范围、`deploy:{env}:{app}` 应用环境权限和目标授权。
- 复用 `ManagedRepositoriesService`、`AppRegistrationService`、`RepositoryGrantsService`、`DeploymentOrchestrationService`、集成闸、服务目录和投影轮询，不建立平行部署存储或 Provider API。为部署提交增加可查询的客户端命令标识与幂等恢复；构建异步执行并返回 `deploymentId` 和当前状态，长调用不盲目重试。
- 在供应商契约与 Coolify Driver 中补齐启动/重启，并将停止纳入受权限保护的应用运行控制；运行控制不创建部署版本、不自动批准接入、不修改服务目录授权。
- 为 MCP 建立部署专用安全 DTO、稳定错误和审计元数据白名单。原始 YAML、环境值、Target 凭据引用/布局、供应商凭据、Deploy Key 私钥、OAuth token 和原始失败日志不得进入工具结果或审计。
- 更新 `docs/SDK.md` 与部署交付文档，提供后续统一使用验收的官方 MCP client 入口。真实宣传页不替换首页、dev 博客内容管理及公开浏览属于后续端到端整体验收，不能由本地单元/构建检查代替。
- 首版明确不提供删除应用/目标/连接/授权，不创建或轮换连接与 Target，不审批集成，不直接代理任意 Coolify MCP/API，不增加 push-to-deploy、GitLab 新接入、Dokploy、回滚、日志读取或秘密写入工具；统一空卷、Next.js 与 Public Build 工作不随本变更启动。

当前代码完成边界是实现、针对性单元/集成测试、Core 生产源码类型检查（`tsconfig.build.json`）、生产构建和文档检查全部有实际结果；完整 `tsconfig.json` 的已证实存量依赖问题单列，不宣称全量 typecheck 通过。dev 部署、GitHub 私有仓宣传页和博客公开访问保留到构建后的统一使用环节，不作为当前代码任务完成或勾选的阻塞条件；本地 mock、fake driver 和集成测试只证明各自覆盖的契约。

## Capabilities

### New Capabilities

- `application-lifecycle-mcp`: 通过统一 OAuth MCP 入口发现和操作受授权的应用生命周期，覆盖工具契约、双层权限、仓库/目标约束、异步部署、运行控制、安全返回、错误与审计。

### Modified Capabilities

- `cms-oauth-server`: 将两个部署 scopes 纳入 AS/Resource Metadata、DCR 与 Consent，并保持既有 token、内容和站点授权不扩权。
- `cms-mcp-server`: 将统一工具注册、实时授权、错误和审计要求扩展到部署工具，同时保持现有 14 个 `cms_*` 工具及内容/站点 scope 语义不变。

## Impact

- **Core/MCP/OAuth**：`packages/core/src/system/mcp` 的 Registry、执行分派、错误、审计与模块装配；`system/oauth` 的 scope 清单、metadata、DCR 和 Consent；相关 transport、OAuth 与权限测试。
- **部署控制面**：`system/deploy` 的模块导出、部署提交查询/幂等字段及迁移、应用运行控制服务、Supplier Driver 契约、fake/Coolify 实现和一致性测试。既有 Admin API 行为保持，MCP 不经过 HTTP 管理端自调用。
- **安全与数据**：复用实时身份权限、仓库 operator/namespace、仓库×目标只读 Deploy Key、目标状态、集成闸、服务目录与 OperationLog；仅新增部署命令幂等所需的非秘密持久化字段，不保存或返回秘密。
- **文档与验收**：`docs/SDK.md`、部署使用/交付文档和新的 MCP 使用验收脚本。后续统一使用验收才需要真实 dev、已配置的 GitHub 仓库连接、Coolify Target、测试账号和最小权限角色；不重置既有体验站或数据。
