# Tasks

本清单仅供用户评审后再实施；当前所有任务均未完成。组 1–8 是本地代码闭环，组 9 是独立真实外部验收门禁。不得用 fake、历史验收或组 1–8 的结果勾选组 9。

## 1. 描述符目录与独立 OAuth scope

- [x] 1.1 在 `@mosaic-base/repository-provider` 增加 Repository onboarding descriptor/SPI 的严格 discriminated options、固定枚举 `skippedStages`、可选 namespace kind/parent/depth 与 namespaceRef 类型，保留 ReleaseCredentialProvider 的只读 Deploy Key 首版实现和其他只读 clone 凭据扩展点；在 Core 以现有 factory 建立 Registry，新增 `repository-onboarding-catalog.spec.ts` 验证三 Provider 描述、增量旧 ID/path 调用、未来无秘密/无 namespace 不填哑数据、未知字段拒绝，并更新 README 后运行 Provider contract tests。
- [x] 1.2 为 DeployDriverRegistry 增加与一致性注册门关联的 TargetDriverDescriptor 和 `production | test-only` exposure，目录只选择 production；扩展 `contract/__tests__/consistency.spec.ts` 和 Coolify driver 测试，验证空 Target 时仍发现 coolify-api、声明能力/options 完整、fake 永不进入生产目录。
- [x] 1.3 实现确定性 `catalogRevision`、`flowVersion=1` 和实例策略安全投影，新增 catalog 测试证明零连接/零 Target 仍返回完整生产目录、描述/schema/约束变化会改变 revision、配置行不会改变支持目录，且响应不包含 CIDR、凭据或秘密。
- [x] 1.4 在 OAuthService 增加 `BOOTSTRAP_SCOPES` 并统一接入 AS/Resource metadata、DCR、resource grant、introspection 和独立 Consent 文案；扩展 `oauth-protocol.integration.spec.ts` 验证九个 MCP scopes、bootstrap 不隐含 deploy read/write、普通 deploy write 仅显示 bind 例外而旧 token 不获得 start/advance/Target 写工具，并在 `docs/SDK.md` 更新 scope/Consent 矩阵且运行对应 OAuth 测试。

## 2. 通用持久化 flow 与恢复命令

- [x] 2.1 新增可移植 TypeORM 迁移和通用 OnboardingFlow、Command、SecretEnrollment、Callback/Ticket、RateLimitBucket 及 bind receipt 实体，保持秘密值不入表和 `DB_SYNCHRONIZE=false`；新增 `repository-provider-onboarding-mcp.migration.spec.ts` 验证 SQLite up/down、actor/client/command 与资源身份唯一索引、非秘密字段，并在一次性 PostgreSQL 15/MySQL 8.0 fixture 执行同一迁移测试。
- [x] 2.2 实现通用 flow repository/target 状态机、revision/flowVersion/catalogRevision 绑定和安全 nextActions，新增 `onboarding-flow.spec.ts` 覆盖 STARTED 到 READY、GitHub 第二段 WAITING、EXPIRED、MCP REVOKED 终态、DISABLED、FAILED、非法跃迁和旧 revision；验证 REVOKED 仅指向受治理 Admin 恢复、Adapter 不兼容进入不可重试 `SETUP_ADAPTER_INCOMPATIBLE` 终态并可对账，任何失败都不误报 READY。
- [x] 2.3 实现 start/advance/bind 的 commandId+fingerprint、唯一约束、短事务及 flowId 或 actor+OAuth client+commandId 查询恢复；扩展 `onboarding-flow.spec.ts` 覆盖新 start 校验当前 catalog、既有命令实时授权/形状检查后优先恢复、start 后无关目录变化、在途跨 catalog 按锁定 schema advance、异参数冲突、受控并发、callback 竞争、bind 响应丢失与 unknown 结果，不自动重放非幂等写入。
- [x] 2.4 为既有 RepositoryConnection/ManagedRepository 实施独立实例身份与 namespace 元数据迁移：reverify 后回填 instanceKey、kind/path/parent/depth，建立连接实例及 `(instanceKey, remoteId)` 唯一约束；扩展 migration/managed-repositories 测试，在 SQLite、PostgreSQL 15、MySQL 8.0 覆盖存量连接/绑定、跨实例同 ID、冲突对账和 reverify 失败，证明无运行时 legacy 兼容分支。
- [x] 2.5 在 2.4 数据迁移与 reverify 完成后，将现有 GitHub App 非秘密状态映射到通用 flow，provider detail 只保留 App/installation 与 secretRef，并切换 Admin/API/callback/MCP 不再各写一套状态；扩展 `github-app.spec.ts` 和 migration 测试验证存量连接、安装、绑定与 secretRef 可用、创建不等于安装、Admin 创建/安装/撤权无回归及 REVOKED 仅走 Admin 恢复。

## 3. 一次性秘密登记与回调安全

- [x] 3.1 建立以 SecretsService 为首版 adapter 的内部 SecretEnrollmentStore SPI，实现短期一次性 token/Target 登记端点及 flow 归属；新增 `onboarding-secret-enrollment.spec.ts` 验证 secretRef 回执、内部解析、未来 adapter 可替换边界，以及 token/privateKey/clientSecret/webhookSecret/credentialToken 在 MCP 参数、结果、错误和审计中的 secret canary 均为零泄露。
- [x] 3.2 实现登记 URL/ticket 和 GitHub create/install state 的高熵生成、哈希存储、flow/action/actor/strategy/instance/expiry 绑定、Origin/CSRF、禁止缓存、表单 Referer 仅保留来源域、回调 `no-referrer` 与精确回跳；新增 `onboarding-callback-security.spec.ts` 覆盖跨 flow/App/instance 重放、开放重定向、过期、并发消费和异参数冲突，相同合法重放只恢复结果。
- [x] 3.3 让 GitHub Manifest 兑换继续由 Core 直接保管私钥、client secret 和可选 webhook secret，并适配通用 CREDENTIAL_STORED/第二段 WAITING 状态；在 `github-app.spec.ts` 验证权限/组织/installation 不匹配、秘密存储失败、回调响应丢失和 manual webhook 模式，更新 `docs/SECURITY_MODEL.md` 的秘密与回调边界并运行文档检查。

## 4. 三 Provider onboarding 与网络/能力协商

- [x] 4.1 实现新 setup 共用的 RemoteEndpointPolicy，覆盖规范化 baseUrl、HTTPS/证书、禁止重定向/userinfo/query/fragment、DNS 与每次连接的 SSRF/私网策略；新增 `remote-endpoint-policy.spec.ts` 验证 DNS rebinding、metadata/loopback/link-local、私网 allowlist 和开发 HTTP 例外，Agent options 不得关闭策略。
- [x] 4.2 将 GitHubAppsService 接入 Repository onboarding adapter，固定首版 GitHub.com organization + github-app-manifest，完成 App 创建、安装、版本/权限/能力协商和通用 READY；扩展 `github-app.spec.ts` 与 Provider contract tests，覆盖组织/权限不匹配、安装暂停/撤销、手动部署可用及 webhook 可选，不宣称 GitHub Enterprise/user 支持。
- [x] 4.3 为 Gitea 实现 access-token 通用登记后验证、版本与显式范围读权限协商和 user/organization 有界 namespace 发现，复用现有共享仓库操作；扩展 Provider contract 与 `managed-repositories.spec.ts`，验证 user 不按 org 调用、operator/namespace 裁剪、token 撤权和跨实例同 ID 隔离，并更新 Provider README 的实际支持矩阵。
- [x] 4.4 为 GitLab 实现 access-token 通用流程及 user/group/subgroup 层级发现、full_path/parent/depth 持久化和 kind-aware 分派，discover/bind 及分支、提交、指定 SHA manifest 读取均复核当前 kind，user 不走 group API，未选 subgroup 不隐式扩权；扩展 Provider contract 与 `managed-repositories.spec.ts`，覆盖 user 仓库发现/绑定/读取、可选 namespaceRef 增量调用、分页、仓库移动、版本/权限不足和撤权，并更新实际支持矩阵。

## 5. 八个 MCP 工具与仓库发现/绑定

- [x] 5.1 在 McpToolsRegistry 注册设计 D1 的八个工具及封闭 JSON Schema，为 McpTool 增加明确 domain/handler 并精确分派 setup adapter；扩展 `mcp-tools.registry.spec.ts`、`mcp.service.spec.ts` 验证总数 36、部署域 22、既有 14 工具不变、scope 可见性、flowId/commandId 互斥、未知 action/options/秘密字段在业务调用前失败。
- [x] 5.2 实现 `deploy_start_setup`、`deploy_get_setup`、`deploy_advance_setup` 的实时 bootstrap 业务权限 + 超管检查、flow 可见性和白名单 DTO；新增 `deployment-onboarding-mcp.service.spec.ts` 覆盖空实例启动、actor+OAuth client 限定的 commandId 查询、响应丢失与跨 catalog 恢复、Adapter 不兼容终态、实时撤权、普通 deploy write/operator 拒绝和 self-escalation 无效。
- [x] 5.3 实现只读 `deploy_get_setup_catalog`、`deploy_list_repository_connections`、`deploy_list_repository_namespaces` 和 `deploy_discover_repositories`，复用 ManagedRepositoriesService 并增加 namespace adapter；扩展 service/真实 SQLite 测试验证支持目录与配置状态分离、三 Provider 统一可扩展 kind 字段、有界 nextPage、安全 provider/instance/namespacePath/repositoryPath/defaultBranch handoff 无凭据，以及越权资源不可区分。
- [x] 5.4 单独实现 bind 写入及 receipt：commandId fingerprint 覆盖 connectionId/remoteId/expectedNamespaceId，唯一约束处理异参数复用、并发、响应丢失和已证实身份对账；扩展 service/transport 测试验证 deploy write + 当前 operator + namespace 可 bind、bootstrap + 超管可 bind，以及无 operator/越权 namespace 拒绝，bind 不能 start/advance、修改 operatorIds、写 Target、创建来源/授权/应用或触发部署。
- [x] 5.5 在 `docs/SDK.md` 写入八工具的实际输入、目录驱动选择、flow/command/bind 恢复、handoff 和权限矩阵；以 Registry/OAuth/transport 测试逐项对照示例，确保普通 deploy write 仅获得 bind 例外，bootstrap-only 可 setup/bind 但不能注册应用、触发部署、启停或读取部署历史，八工具不包含建仓/push/PR/应用同步/配置代理。

## 6. Driver 中立 Target setup 与既有生命周期衔接

- [x] 6.1 从 DeployTargetService 提炼共享 handshake/persist 内部路径，新增仅 Core 可用的 secretRef 创建入口并保留现有 Admin raw-token 能力；扩展 `deploy-target.service.spec.ts` 验证 MCP 路径不接收秘密、现有 Admin 行为不回归、握手失败不写 active Target、secretRef 只能解析给目标 Driver。
- [x] 6.2 通过 `deploy_advance_setup` 白名单动作实现 Target verify/configure/finalize/probe/enable 的单一顺序：finalize 只创建 flow-owned 未启用 Target，新鲜 probe 成功后才允许 enable，enable 成功才 READY；强制 targetId 由该 flow 创建、当前 bootstrap/超管，不支持既有 Admin Target adoption。新增 `deployment-target-onboarding.spec.ts` 覆盖状态表、能力快照、cloudConfirmed、probe 过期/失联、重复各阶段命令、响应未知恢复和审计，不重复创建或提前 active。
- [x] 6.3 用同一 contract suite 验证 Target catalog 与 Coolify adapter 能力一致、fake 只用于测试；扩展 `application-lifecycle-mcp.service.spec.ts` 和 transport 集成测试，跑通空目录发现→setup→bind→既有 preview/register/grant/deploy/status 的适用首次交付，并验证外部 push 后同 digest 重试不重复、新 digest 在后续同步前仍拒绝；明确当前 change 只负责 setup，不实现或宣称 APP_NAME_TAKEN 收养、deploy_sync_application、应用配置或完整交付。
- [x] 6.4 更新 `docs/DEPLOY_APPLICATION_GUIDE.md` 的 Provider/Driver 中立 setup、Target finalize/probe/enable、manual webhook、外部代码工具安全 handoff 与既有 deploy 工具衔接；写明代码开发/建仓/push/PR 由外部 MCP、新 digest 重复部署依赖 `complete-application-delivery-mcp`，真实宣传页必须等待该后续 change；运行相关部署测试与文档检查，不新增 Target 删除、轮换、reauthorize 或 Coolify/配置代理。

## 7. 稳定错误、限流与审计闭环

- [x] 7.1 增加独立 setup 错误域和白名单 details，覆盖 INSUFFICIENT_SCOPE/SETUP_ACCESS_DENIED、输入/能力/catalog/flow/command/callback/identity/scope/remote/unconfirmed/internal 分类；扩展 `mcp-errors.spec.ts` 和 service 测试验证 retryable/retryAfter/flowId/revision/state/requestId 可用，原始上游响应、堆栈、baseUrl 和秘密不泄露。
- [x] 7.2 实现数据库原子限流桶和 actor/client/flow/instance/回调来源预算，bind 同时消耗 actor、OAuth client 和 instance 桶，解析并有界投影上游 retry 信号；新增 `onboarding-rate-limit.spec.ts` 验证 429、超额 discovery/bind/probe/callback、并发、多桶隔离、多副本共享语义、换 commandId/flowId 不绕限及无自动重试。
- [x] 7.3 扩展 McpAuditService 与领域回调审计白名单，覆盖 flow/resource/provider/driver/strategy/instance/connection/namespace/action/state/version 等设计字段；扩展 `mcp-audit.service.spec.ts` 验证成功、拒绝、限流、撤权和回调可由 requestId 串联，options/operator 列表/ticket/state/code/secretRef/秘密/上游正文均不入日志，审计失败仍只告警降级。
- [x] 7.4 扩展 `mcp-transport.integration.spec.ts` 验证匿名/撤销 token、scope 不足、实时权限收回、deploy write operator 的 bind 正反例、未知/破坏性/代码写入/代理工具和长调用恢复，同时跑既有 CMS 与 14 个部署工具 transport 回归；在 `docs/SECURITY_MODEL.md` 记录稳定错误、限流、审计和 bind 唯一权限例外并运行对应测试。

## 8. 本地集成证据与交付检查

- [x] 8.1 新增 `scripts/verify-repository-provider-onboarding-mcp.mjs`，使用官方 OAuth/MCP client 覆盖空实例目录、三 Provider 合约 fixture、通用 flow 恢复、Target catalog、权限负例和秘密扫描；仅从受保护环境读取输入且不打印 token/ticket/ref，当前先以 `node --check` 和静态审查验证，不执行或宣称真实外部验收。
- [x] 8.2 更新 `docs/DEPLOY_DELIVERY.md` 与验收入口，分别列出本地证据和组 9 的真实 GitHub/Gitea/GitLab/Coolify fixture、版本、隔离、清理及证据格式；写明首次组合、外部 push 后重复部署的后续 change 依赖和真实宣传页门禁，运行 `pnpm check:docs` 与 `node --test scripts/check-docs.test.mjs`。
- [x] 8.3 运行本 change 的 Provider、OAuth、MCP、onboarding、三 Provider namespace、Target、迁移、并发、限流、秘密和既有部署回归定向 suites，保存实际 suite/test 数与失败；再运行 `pnpm --filter @mosaic-base/core exec tsc --noEmit -p tsconfig.build.json`、Core/Admin 生产构建和适用权限目录检查，不将定向结果描述为全仓测试。
- [x] 8.4 对照 proposal、design 和五份 delta 审核最终 diff，运行 `openspec validate add-repository-provider-onboarding-mcp --strict`、`openspec validate --specs --strict`、`git diff --check` 及适用仓库检查；确认仅八工具、无任意代理/秘密读取/建仓/push/PR/泛化删除/强制 webhook/应用同步或配置实现，保留独立评审，不以实现者自查替代验收。复审使用生产 Gitea/GitLab factory 与模拟 HTTP，覆盖可读 READY、范围不足拒绝、绑定不写 Key，以及仓库×Target 显式只读 Key 授权的成功、拒绝、重试和撤权。

## 9. 后续真实外部验收（独立门禁，不属于本地代码闭环）

- [ ] 9.1 用同一候选在隔离 GitHub.com 组织完成真实 App 创建/安装、组织 namespace、私有仓发现/绑定、权限不足/撤权/回调重放和 manual 部署；记录 App/installation 安全标识、实际版本、requestId 和清理，历史 GitHub 记录不得替代本轮结果。
- [ ] 9.2 在受控自托管 Gitea 完成 token 受保护登记、user/org 发现和绑定、TLS/私网策略、分页、token 撤权和手动部署；记录实际 Gitea 版本、只读 Deploy Key 验证与临时凭据清理，不放宽生产 SSRF 默认值。
- [ ] 9.3 在隔离 GitLab user/group/subgroup fixture 完成 token 登记、层级发现、user 与显式 subgroup 仓库绑定，以及 user 仓库分支/提交/指定 SHA manifest 读取；验证 user 不走 group API、父 group 不隐式包含未选子级，覆盖分页、权限收回和手动部署，记录真实版本/权限和清理。
- [ ] 9.4 在隔离 Coolify 实例通过一次性 secretRef 流程依次 finalize 未启用 Target、新鲜 probe、enable 为 READY，并验证既有 Admin Target 不会被 MCP 收养；以既有 14 工具完成三 Provider 适用路径的实际 SHA、健康和状态回读，分别记录证据，停用/撤权后拒绝新操作，不借验收增加删除、轮换或 reauthorize 工具。
- [ ] 9.5 在真实环境复核普通 deploy write 非 operator、有效 operator + namespace 的 bind 正反例、bind 不能 start/advance/修改 operatorIds/Target、被撤权超管和 bootstrap-only client 的边界，以及 429/retryAfter、审计 requestId 和秘密 canary；记录 fixture 残留与线下清理，不创建宣传页/博客、不替换首页、不重置既有体验站。

## 10. Admin 手动 GitHub App 验收补齐

- [x] 10.1 Admin 和 MCP 共享可信回调地址解析，移除 Admin 地址输入；覆盖正确配置和非法来源。
- [x] 10.2 按状态重开创建/安装入口、取消未完成流程，验证旧回调、重复提交及并发安全。
- [x] 10.3 Admin 提供安装详情、关联仓库、检查、Mosaic 停用/恢复和 GitHub 安装管理入口。以最终候选和 `Morphicai` 指定仓库复验。

## Workflow follow-up

- 用户评审 proposal、design、五份 delta 和 Review Gates 后再进入实现；本规划阶段不修改代码、不 commit/push。
- 另立小型 `complete-application-delivery-mcp`，最小补充 `deploy_sync_application`、非秘密应用/环境配置和按 app/env/key 的一次性秘密登记，解决同名 APP_NAME_TAKEN、syncManifest 无 MCP、新 digest 被旧快照拒绝及必需配置缺口；它依赖本 change 的 setup/handoff 边界，但不在本 change 勾选或实现。
- 外部代码工具 push 后的新 digest 重复部署，必须在后续 change 同步当前应用快照后用既有 trigger/status 验收；真实宣传页发布前必须完成并验收该后续 change，本 change 不宣称单独完成全部应用交付。
- 本地与真实验收分别满足后，按项目文档治理同步主 specs、归档 change 并验证归档结果。
