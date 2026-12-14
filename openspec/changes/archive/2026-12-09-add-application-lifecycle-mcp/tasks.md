# Tasks

执行顺序与后续统一验收见 [ROADMAP](ROADMAP.md)。

当前完成边界仅包含下列代码、测试、类型检查、生产构建和文档任务。后续真实 dev 与站点使用验收见文末，不属于这些复选框的完成条件。

## 1. OAuth scopes 与工具契约

- [x] 1.1 在 OAuthService 增加 `DEPLOY_SCOPES` 并统一用于 AS/Resource Metadata、DCR、resource grant、introspection 和 Consent 文案；扩展 `oauth-protocol.integration.spec.ts` 验证两个部署 scope、拒绝未知 scope、write 不含 read、旧内容 token 不显示或调用部署工具，运行该 OAuth 定向测试通过。
- [x] 1.2 在 McpToolsRegistry 注册设计表中的 14 个 `deploy_*` 工具及严格 JSON Schema（标识、分支、SHA、UUID commandId、manifestDigest、互斥查询和 1–50 limit）；更新 `mcp-tools.registry.spec.ts` 验证全量 28 个工具、部署读/写各 7 个、未知字段和非法输入在业务调用前失败，运行 Registry 定向测试通过。
- [x] 1.3 在 `docs/SDK.md` 更新八个 MCP scopes、Consent/重新授权和部署读写权限矩阵，明确 scope 与同名实时业务权限是两层检查；以文档中示例对应 Registry/OAuth 测试且 `pnpm check:docs` 通过为完成判据。

## 2. MCP 部署适配与安全读写

- [x] 2.1 新增 `ApplicationLifecycleMcpService` 并接通 McpModule/DeployModule/PermModule 的最小服务导出和 `McpService` 分派，实现七个只读工具；用真实 Nest TestingModule 装配 smoke、`application-lifecycle-mcp.service.spec.ts` 与真实 SQLite `managed-repositories.spec.ts` 验证当前 `platform:deploy:read`、仓库 operator/namespace 裁剪、实时撤权及无权限仓库与不存在仓库统一为 `MANAGED_REPOSITORY_NOT_FOUND`，定向测试通过。
- [x] 2.2 实现 `deploy_preview_application`、`deploy_register_application`、`deploy_grant_repository_target`，复用现有预览 SHA、注册、域名/来源/分支校验和授权状态机；以真实 SQLite 仓储与真实领域服务编排测试覆盖无 deploy write、停用/撤销连接、无效声明、过期预览、无目标注册、停用 Target、重复授权，以及预览/注册/授权失败无应用/来源/授权写入；部署时 missing grant 的拒绝归入 3.2，不作为 grant 工具自身的行为。
- [x] 2.3 为仓库、Target、应用、声明预览、授权、部署和应用状态实现逐工具白名单 DTO 与安全 URL 过滤；用秘密 canary 测试证明原始 YAML、环境值、credentialRef、driverConfig、repoRef、密钥、token、供应商响应和失败日志均不出现在结果中，合法主机 URL 的 query/fragment 也被删除，并在 `docs/SDK.md` 记录实际字段边界。

## 3. 可恢复部署提交与状态查询

- [x] 3.1 新增 TypeORM 迁移和 `client_command_id`、`command_fingerprint` 字段及 `(started_by, client_command_id)` 唯一索引，保持存量行 null 和 `DB_SYNCHRONIZE=false`；新增 `migrations/__tests__/application-lifecycle-mcp.migration.spec.ts` 验证 SQLite up/down、旧行保留、空命令不冲突及同用户命令唯一性，定向迁移测试通过。
- [x] 3.2 扩展部署编排支持 MCP 必填小写 UUID commandId/manifestDigest、fingerprint、防并发重复和 deferred 首次投影，保持 Admin/API 原行为；扩展真实 SQLite `deployment-orchestration.spec.ts`，用受控并发分别从 submitting、已记录 supplier ref、queued、unknown 四种中断点恢复，证明同命令同参数并发只 ensure/deploy 一次，大小写变体不能绕过恢复键；另覆盖供应商调用前可持久化恢复、异参数 `DEPLOYMENT_COMMAND_REUSED`、不同命令活跃冲突、missing grant 不调用供应商、接受/unknown 返回及后台轮询，定向测试通过。
- [x] 3.3 实现部署有界过滤、按 deploymentId/当前用户 commandId 查询和应用状态分组，区分最新尝试、最近健康版本及环境级 integration 摘要；integration 只附着到实际 `(envName,targetId)` 尝试组，不生成空 target 组。测试覆盖最新失败不覆盖旧健康、stale/unknown、无权限查询、集成 pending 和多目标分组，且在 `docs/DEPLOY_DELIVERY.md` 写明 commandId 恢复与禁止盲目重试。

## 4. 应用运行控制

- [x] 4.1 在 Supplier Driver 契约增加 start/restart，保留 stop，并补齐 fake 与 Coolify 实现和一致性套件；扩展 `consistency.spec.ts`、`coolify-driver.spec.ts` 验证精确实例句柄、请求方法/路径、非 2xx、响应丢失和 restart 不调用 deploy，相关定向测试通过且只声明 fake/传输契约证据。
- [x] 4.2 新增 `ApplicationRuntimeControlService`，实现精确 appId/envName/targetId 解析、最新动态权限、活跃发布互斥、Target active/可达检查及 start/stop/restart；新增 `application-runtime-control.spec.ts` 验证越权不到达 Driver、无实例、活跃部署、停用/失联 Target、未确认结果不自动重试。
- [x] 4.3 接通运行操作后的有界状态刷新与既有巡检，保持构建 attemptPhase、最近健康版本、集成和服务目录语义独立；测试覆盖 stopped≠failed、accepted≠healthy/stopped、失联 stale/unknown、操作不新增 Deployment 或审批，并在 `docs/DEPLOY_APPLICATION_GUIDE.md` 说明启停和重启边界。

## 5. 传输、错误与审计闭环

- [x] 5.1 扩展 `mcp-transport.integration.spec.ts`，通过真实 Streamable HTTP transport 验证匿名/无效/撤销 token 为 401、缺 scope 为 `INSUFFICIENT_SCOPE`、scope 通过但实时权限不足为 `DEPLOYMENT_ACCESS_DENIED`、未知/破坏性工具不转发，以及部署调用使用最新用户权限；现有 CMS transport 场景全部保持通过。
- [x] 5.2 扩展 `mcp-errors.spec.ts` 与 `mcp-audit.service.spec.ts`，覆盖部署输入/业务/内部错误分层、安全 details、CMS 403 回归，以及 sub/client/grant/requestId 和 repository/target/app/env/deployment/command 白名单；用秘密 canary 断言参数、结果、日志和错误正文均不进入 OperationLog，定向测试通过。
- [x] 5.3 在 `docs/SDK.md` 补充匿名、越权、未授权仓库/目标、停用连接、无效声明、长调用/unknown、审计降级和秘密脱敏恢复表；逐项对照新增 transport/service 测试名称，`pnpm check:docs` 通过。

## 6. 后续统一使用验收入口与文档

- [x] 6.1 新增 `scripts/verify-application-lifecycle-mcp.mjs`，使用官方 MCP SDK 完成 discovery、DCR、PKCE、Consent、14 个部署工具的适用路径、负向权限、commandId 恢复和秘密输出检查；脚本仅从受保护环境读取输入且不打印 token/秘密，当前以 `node --check scripts/verify-application-lifecycle-mcp.mjs` 和静态审查通过为完成判据，不执行或宣称真实外部验收。
- [x] 6.2 更新 `docs/SDK.md`、`docs/DEPLOY_APPLICATION_GUIDE.md`、`docs/DEPLOY_DELIVERY.md` 的后续使用入口、前置连接/Target/角色、命令示例、fixture 隔离和证据边界；明确宣传页不替换首页、博客管理/公开访问另验，运行 `pnpm check:docs` 与 `node --test scripts/check-docs.test.mjs` 通过。

## 7. 当前代码完成检查

- [x] 7.1 运行所有本变更定向测试：`pnpm --filter @mosaic-base/core exec jest --config jest.unit.config.js --runInBand --runTestsByPath src/system/mcp/mcp-tools.registry.spec.ts src/system/mcp/content-provider.registry.spec.ts src/system/mcp/application-lifecycle-mcp.service.spec.ts src/system/mcp/application-lifecycle-mcp.module.spec.ts src/system/deploy/repositories/__tests__/managed-repositories.spec.ts src/system/mcp/mcp-transport.integration.spec.ts src/system/mcp/mcp-errors.spec.ts src/system/mcp/mcp-audit.service.spec.ts src/system/mcp/mcp.service.spec.ts src/system/oauth/oauth-protocol.integration.spec.ts src/system/deploy/orchestration/__tests__/deployment-orchestration.spec.ts src/system/deploy/apps/__tests__/application-runtime-control.spec.ts src/system/deploy/contract/__tests__/consistency.spec.ts src/system/deploy/drivers/__tests__/coolify-driver.spec.ts src/migrations/__tests__/application-lifecycle-mcp.migration.spec.ts`，保存实际通过/失败结果，不把定向结果描述为全仓测试。
- [x] 7.2 运行 `pnpm --filter @mosaic-base/core exec tsc --noEmit -p tsconfig.build.json` 和 `pnpm --filter @mosaic-base/core build`，生产源码类型检查与生产构建必须通过并记录实际结果；完整 `tsconfig.json` 仅在已复现并核对为存量依赖问题时单独列出，不宣称全量 typecheck 通过。
- [x] 7.3 运行 `pnpm check:docs`、`node --test scripts/check-docs.test.mjs`、`pnpm check:ports`、`pnpm check:licenses`、`pnpm check:perm-codes`、`openspec validate --specs --strict`、`openspec validate add-application-lifecycle-mcp --strict` 和 `git diff --check`，记录实际结果与适用限制。
- [x] 7.4 对照 proposal、三份 delta spec 和 design 审查最终 diff，确认只有首版 14 工具、无删除/任意 Coolify 代理/push-to-deploy/GitLab 扩张，所有当前复选框均有代码或本地命令证据；真实 dev、GitHub 私有仓、宣传页和博客公开访问仍明确标为后续统一使用验收。保留给独立评审收口，不以实现者自查代替评审勾选。

本地执行记录：主 Pi 已在最终 diff 上重新运行 7.1 的 15 个定向 suite，共 129 个测试全部通过，Admin 87/87 通过；7.2 的生产 `tsconfig.build.json` 类型检查和 Core 生产构建均通过。完整 `tsconfig.json` 在未改动的 `fast-check@4.10.1` 声明文件处以当前 TypeScript 语法解析失败，并已在未修改 main 基线复现，因此只作为存量限制列出，不宣称全量 typecheck 通过。7.3 所列文档、端口、许可证、权限码、OpenSpec 与 diff 检查均通过，权限目录同步、权限快照及验收脚本语法检查也通过。独立终审确认首轮 P0/P1 及后续三项错误脱敏/Admin 兼容问题全部修复，短评审结论 READY。以上均为本地证据，不是外部使用验收。

## 后续统一使用验收（非当前代码任务，不参与完成度勾选）

- 将已构建的同一候选部署到 Morphix dev，确认 Core/Portal/Admin、OAuth metadata 和 `/mcp` 健康后，运行 `node scripts/verify-application-lifecycle-mcp.mjs`；使用已配置的 GitHub 私有仓和 Coolify Target，记录真实命令、候选版本、deploymentId/commandId、权限拒绝和审计 requestId，不以本地 mock 替代。
- 通过 MCP + 现有 GitHub Provider 注册并发布独立 Mosaic 宣传页，使用隔离环境和新域名，确认首页内容及路由未被替换；首版无删除工具，fixture 停止、残留和任何线下清理由运维另行记录。
- 通过现有 CMS MCP 创建/修订/发布 dev 博客内容，并从匿名公开入口验证列表、详情和语言行为；博客公开浏览与宣传页结果单独记录，均不回填为当前代码测试证据。
- 当前代码评审通过后再进入上述统一使用环节；所有外部验收完成前，不宣称真实 dev 闭环或整站交付完成。
