# Design

## Context

基线 `main=HEAD=2b4f650d4dc2dbc302fbb220d3519de21f6e49be`。本设计只规划增量实现；当前没有本 change 的实现代码。

已核实的当前能力：

- `@mosaic-base/repository-provider` 的 `RepositoryProviderKind` 已是 `gitea | github | gitlab`；三者共享 `RepositoryProvider`，覆盖连接身份、namespace、仓库、分支、提交、按 SHA 读文件及只读 Deploy Key。Core 通过 `createRepositoryProvider`/`REPOSITORY_PROVIDER_FACTORY` 装配，并没有另一套可冒充为 onboarding catalog 的 Registry。
- GitHub 使用 App Manifest 创建、兑换和 installation 两段流程；私钥、client secret、可选 webhook secret 已由 Core 写入 SecretsService。Gitea/GitLab 使用 access token。当前 GitHubAppsService 固定 `https://github.com` 和组织 installation，不能据此宣称 GitHub Enterprise 或个人账号已支持。
- 当前 Gitea namespace 实现只处理 org，GitLab 只处理 group 且仓库列表显式排除隐式 subgroup；user/subgroup 通用发现是待实现，不是现状。GitLab 后续分支、提交和 manifest 读取虽以 project ID 为路径，仍须在解析仓库与授权时保留 namespace kind，user 不得经 group namespace API 解析。
- 生产 Driver 注册 `coolify-api`；`DeployDriverRegistry` 默认表中还可能有 fake，但 fake 仅应用于开发/测试，生产目录必须按显式 exposure 过滤。现有 SupplierCapabilities 已能描述 env、健康、回滚、卷、来源和 poll budget。
- 统一 `/mcp` 已有 14 个 `cms_*` 和 14 个 `deploy_*` 工具。部署工具已覆盖仓库/分支/Target/应用/部署读取、声明预览、应用注册、仓库×目标授权、异步部署和启停；没有连接/Target 创建工具。dev OAuth 已授权但资源为空是 setup 缺口，不是既有 deploy 列表故障。
- ManagedRepositoriesService、GitHubAppsService、DeployTargetService、编排、集成闸和 SecretsService 是可复用领域边界。现有 Target `create` 接收 raw token 的 Admin 路径不能直接被 MCP 复用，因为 MCP 不得接收秘密。现有 RepositoryConnection/ManagedRepository 已有部分 instanceKey 和绑定唯一索引，但连接实例唯一性、完整 namespace 扩展元数据、存量回填与 reverify 仍需独立迁移，不能靠运行时猜测兼容。
- 既有 `registerFromRepository` 对同名应用返回 `APP_NAME_TAKEN`，`syncManifest` 尚未暴露 MCP；外部 push 后的新 manifestDigest 会因应用仍保存旧快照而被拒绝。必需秘密/环境值也缺少完整 MCP 配置路径。这些是后续完整交付缺口，不得塞入八个 setup 工具。
- 历史记录已有真实 GitHub/Gitea/GitLab/Coolify 验收，但只证明当时实现。本 change 的通用 flow、秘密登记、namespace 扩展和 MCP 工具必须重新验收，不回填历史结论。

行为契约见 [deployment-onboarding-mcp](specs/deployment-onboarding-mcp/spec.md)、[OAuth delta](specs/cms-oauth-server/spec.md)、[MCP delta](specs/cms-mcp-server/spec.md)、[既有生命周期 delta](specs/application-lifecycle-mcp/spec.md) 和 [托管仓库 delta](specs/managed-repository-access/spec.md)。

## Goals / Non-Goals

**Goals:**

- 用描述符目录和固定工具面解耦 Provider/Driver 增长，空实例也能完成发现和初始化。
- 一个通用持久化 flow 聚合承载非秘密状态、命令恢复、版本、回调和审计；Provider 差异封装在适配器。
- 复用现有 RepositoryProvider、GitHub App、连接、Target、Supplier Driver、权限和秘密领域，不建立平行部署系统。
- 所有高权限写入 fail-closed，外部副作用可恢复，本地证据与真实外部证据分离。

**Non-Goals:**

- 不重写 14 个部署生命周期工具、部署队列、集成闸、服务目录或 Admin 全站。
- 不在首版支持 GitHub Enterprise、GitHub user namespace、额外生产 Target Driver、自动轮换、reauthorize 或通用删除。
- 不支持 MCP 收养既有 Admin Target，不让 REVOKED 连接通过新凭据 flow 恢复；两者只指向既有受治理 Admin 路径。
- 不增加建仓、代码开发、push、PR 或 Provider 专用 MCP 工具，不实现 `deploy_sync_application`、应用配置或应用秘密登记工具；完整交付由独立后续 change 承担。
- 不引入任意 Admin/Provider/Coolify 代理，不让 OAuth token 调用管理 API，不在 MCP 中传递秘密。
- 不把 webhook 作为 READY 或手动部署的必要条件，不交付宣传页或博客。

## Decisions

### D1 以描述符 Registry 生成目录，以八个固定工具执行

新增两个轻量描述入口，而不是按 Provider/Driver 复制 MCP 工具：

- `RepositoryOnboardingRegistry` 以现有 `RepositoryProviderKind` 为 key，注册 descriptor、严格 options schema 和 onboarding adapter；实际仓库操作仍调用现有 `createRepositoryProvider` 和 ManagedRepositoriesService。descriptor 用固定阶段枚举显式声明 `skippedStages`；未来无秘密或无 namespace 的 Provider 可跳过不适用阶段并返回空凭据/namespace 能力，不填哑数据。
- DeployDriverRegistry 在一致性注册门之外保存 `TargetDriverDescriptor`。descriptor 明确 `production | test-only`、displayName、认证策略、options schema 和声明能力；目录只选 production，不能用当前 `list()` 的原始结果直接暴露 fake。

`catalogRevision` 由规范化后的目录描述确定性计算；`flowVersion=1` 是首版状态/命令协议版本。目录不读取连接/Target 行，因此空实例与有配置实例返回相同支持目录（实例策略导致的 availability 除外）。实例策略只公开稳定约束，例如 `requiresHttps`、`allowsSelfHosted`、`allowsPrivateNetwork`、`externalCallbackAvailable`，不返回内部 CIDR、callback secret 或实际网络拓扑。

#### 工具目录设计

| 工具 | 输入摘要 | OAuth scope | 实时授权与结果 |
| --- | --- | --- | --- |
| `deploy_get_setup_catalog` | 无 | `platform:deploy:read` 或 `platform:deploy:bootstrap` | 活跃身份；flowVersion、catalogRevision、providers、targetDrivers |
| `deploy_start_setup` | commandId、flowVersion、catalogRevision、严格 repository/target resource union | bootstrap | 当前 bootstrap 业务权限 + 超管；flowId、state、revision、nextActions |
| `deploy_get_setup` | flowId 或当前 actor + OAuth client 的 commandId，恰好一个 | bootstrap | 当前权限 + flow 可见性；安全 flow 视图和登记回执 |
| `deploy_advance_setup` | flowId、commandId、expectedRevision、严格 action union | bootstrap | 当前权限 + 超管；执行锁定目录允许的 verify/configure/finalize/probe/enable |
| `deploy_list_repository_connections` | 无 | deploy read 或 bootstrap | deploy read + operator/超管，或 bootstrap + 超管；只返回真实连接安全状态 |
| `deploy_list_repository_namespaces` | connectionId、page | deploy read 或 bootstrap | 当前连接可见性、READY 和远端权限；统一 namespace 页 |
| `deploy_discover_repositories` | connectionId、namespaceId、page | deploy read 或 bootstrap | 同上，并执行显式 namespace；远端仓库安全页和 nextPage |
| `deploy_bind_repository` | commandId、connectionId、remoteId、expectedNamespaceId | deploy write 或 bootstrap | 唯一权限例外：deploy write + 当前连接 operator + 所选 namespace 权限，或 bootstrap + 超管；恢复/创建同一绑定，不得 start/advance、修改 operatorIds 或写 Target |

`catalogRevision` 的当前性检查只用于创建新 flow 的 start。start/advance/bind 对既有命令先做实时授权和输入形状检查，再查命令并比较 fingerprint；相同命令即使无关目录项已变化也恢复原结果，异参数稳定冲突。新 start 才要求请求 catalogRevision 等于当前值。advance 使用 flow 锁定的 flowVersion、descriptor/schema 快照和 action 语义；当前 Adapter 仍能解释该快照才执行。若不兼容，flow 进入不可重试 `FAILED/SETUP_ADAPTER_INCOMPATIBLE` 终态，保留安全快照与未确认结果，只能经既有受治理 Admin 对账确认外部/本地事实后关闭或另起新 flow，不得按新 catalog 静默续跑或重放。

McpTool 增加明确 domain/handler 元数据，McpService 按注册工具精确分派到新的 setup adapter；不再靠 `deploy_` 前缀猜测错误域或把所有部署调用交给 ApplicationLifecycleMcpService。既有 14 个部署工具名称、schema 和处理路径不变，Registry 总数由 28 变为 36，其中部署域共 22 个。

备选“每 Provider 一套 create/install/token 工具”被否决：会让 Agent 硬编码供应商并无限扩工具。备选“一个接受任意 action/config 的万能代理”也被否决：action 只能是静态白名单，options 是带 discriminator 的封闭 union，服务端按 flow 中锁定的 strategy 再验证一次。

### D2 用同一持久化状态机表达 Repository 与 Target setup

新增通用 `OnboardingFlow` 聚合，持久化：

- `flowId`、`resourceType=repository|target`、providerKind/driverKey、strategy、instanceId；
- flowVersion、catalogRevision、单调 revision、state、resumeState、failureCode、retryable、expiresAt；
- 经过严格校验的非秘密 options、createdBy/clientId、connectionId/targetId、安全远端身份和能力快照；
- 秘密只存独立登记记录中的 kind、secretRef、storedAt；不存 token、私钥或 callback code。

通用迁移如下：

| 当前状态 | 允许事件 | 下一状态与约束 |
| --- | --- | --- |
| STARTED | 创建外部动作/登记票据 | WAITING_EXTERNAL_AUTHORIZATION |
| WAITING_EXTERNAL_AUTHORIZATION | token/Target 登记或 GitHub App 兑换 | CREDENTIAL_STORED |
| CREDENTIAL_STORED | GitHub 开始 installation | WAITING_EXTERNAL_AUTHORIZATION，仅 GitHub 第二段 |
| WAITING_EXTERNAL_AUTHORIZATION | GitHub installation 身份与权限已验收 | IDENTITY_VERIFIED，凭据已在前一段保管 |
| CREDENTIAL_STORED | token 身份/版本/能力验证，或 Target handshake | IDENTITY_VERIFIED |
| IDENTITY_VERIFIED | 显式 namespace/operator 或 Target layout/能力 scope 已配置 | SCOPE_CONFIGURED |
| SCOPE_CONFIGURED | repository：原子完成并启用连接；Target：仅 finalize 创建 flow-owned、未启用 Target | repository READY；Target 仍为 SCOPE_CONFIGURED 且 targetId 已持久化 |
| SCOPE_CONFIGURED（Target 已 finalize） | 新鲜 probe 成功 | 保持 SCOPE_CONFIGURED，记录安全健康快照，不提前 READY |
| SCOPE_CONFIGURED（Target 新鲜 probe 成功） | enable 成功 | READY；probe 过期或 enable 失败均不得 READY |
| 活跃状态 | 可分类失败 | FAILED，并保留安全 resumeState；Adapter 不兼容为不可重试终态 |
| 活跃状态 | 到期 | EXPIRED，不再接受回调 |
| READY/活跃状态 | 本地停用或远端撤权 | DISABLED/REVOKED；首版 MCP 的 REVOKED 为终态 |

`FAILED` 不自动前进。仅可重试失败使用新 commandId 从已证实 resumeState 重试；同 commandId 只恢复原结果，Adapter 不兼容终态不得 advance。`DISABLED` 恢复需重新 probe 和当前权限；首版 MCP 的 `REVOKED` 不得 enable、登记新凭据或 reauthorize，只能转入既有受治理 Admin 的恢复/对账流程，本 change 不实现轮换。webhook 只更新撤权等状态；manual 模式不等待 webhook。

GitHub 现有 provider-specific 记录只保留 App/installation 细节，通用 flow 是唯一对外状态事实源。现有 Admin begin/callback/setup/webhook 和 MCP 共用该聚合及 GitHub adapter，避免双状态机。既有 Admin 返回可映射为原有创建/安装视图，但不得让旧 `creating/installing` 状态继续成为另一条写路径。

Target 也使用同一聚合：登记后 handshake 验证 IDENTITY_VERIFIED，严格 driver options/cloud 确认进入 SCOPE_CONFIGURED；finalize 只创建属于该 flow 且未启用的 Target，新鲜 probe 成功后才允许 enable，enable 成功才 READY。首版 MCP probe/enable 只接受该 setup flow finalize 创建的 flow-owned targetId；既有 Admin Target 不被收养、不关联新 flow，也不能借 targetId 输入越权。

### D3 command、revision、回调和外部结果采用分层恢复

Admin 与 MCP 共用配置解析来生成 Core 回调及 webhook 地址。Admin 的普通流程列表不下发创建票据，管理员按状态续办时才获得新的创建动作。取消与回调提交在同一流程并发边界内核验；进行中的供应商操作须先对账。已安装详情只展示可公开的管理元数据。Mosaic 停用保留安装、关联仓库和现有运行，组织卸载由 GitHub 管理页面完成。

启动与绑定命令以 `(actorId, clientId, commandId)` 唯一。start fingerprint 覆盖 resource、strategy、规范化非秘密 options、catalogRevision 和 flowVersion；bind fingerprint 覆盖 connectionId、remoteId、expectedNamespaceId。推进命令以 `(flowId, actorId, clientId, commandId)` 唯一，并覆盖 action、expectedRevision 和参数。数据库唯一约束与条件更新共同处理并发；HTTP/Provider 调用不放在长数据库事务中。

1. 所有调用先验证 scope、实时身份/资源权限和输入形状；既有命令随后立即按上述键查询并校验 fingerprint，相同参数恢复，异参数返回 `SETUP_COMMAND_REUSED`，不让无关 catalog 变化阻断。
2. 只有未命中命令的新 start 校验当前 catalogRevision；advance 校验 flow 锁定的 flowVersion、schema 与 Adapter 兼容。所有新外部工作再扣减 actor/client/instance 等适用预算。
3. 在本地短事务中创建/认领命令并持久化 flow/revision 或 bind receipt，再生成一次性外部动作；bind 使用同一唯一约束处理并发与响应丢失。
4. 外部调用前保存不可变操作快照；明确拒绝进入 FAILED，响应未知进入可查询的 unconfirmed 结果，不自动重放。bind 对账只接受已证实 `(instanceKey, remoteId)` 与 namespace。
5. 回调按 state/ticket 哈希定位并原子消费；重放只有相同已确认 fingerprint 才恢复，异参数稳定冲突。
6. 最终连接/Target 写入使用唯一 instance/remote identity 或 target name 约束；冲突时读取并对账，不按名称认领远端对象。

`deploy_get_setup` 以 `(actorId, OAuth clientId, commandId)` 限定查询，start、advance 和 bind 重试都能恢复响应丢失。外部创建已经可能成功但无法证实时，不用同名搜索收养 App、仓库或 Target；真实对账必须证实 App/installation ID、远端 repository ID 或 flow-owned Target 本地创建记录。

### D4 秘密只走一次性受保护通道，secretRef 是 setup 专用回执

token/Target credential 登记由 Core 提供短期 HTTPS 表单端点。start/nextAction 可返回只含一次性 ticket 的登记 URL；ticket 只存哈希，绑定 flow/action/actor/strategy/instance/到期时间，校验准确的 Origin 和 CSRF，并禁止缓存。登记表单用 `Referrer-Policy: strict-origin`，浏览器提交时可携带 Origin，Referer 只包含来源域，省略票据路径。回调和提交后的跳转用 `no-referrer`。Core 校验当前权限后调用内部 SecretEnrollmentStore，秘密只在受保护的表单请求中提交。

GitHub 的创建 state 和安装 state 分开；Manifest code 由 Core callback 兑换，返回的 private key、client secret、webhook secret 在同一受控服务端流程直接写入 SecretEnrollmentStore。MCP 不接收 Manifest 返回的秘密。

首版 SPI 以现有 SecretsService 为 adapter，提供内部 `store`、`resolve` 和归属绑定，不提供 `readViaMcp`。未来秘密管理器只替换 adapter。setup flow 视图可含 `credentials: [{ kind, secretRef, state }]`；连接列表、deploy_list_targets 和既有 14 工具仍不得返回引用。MCP 审计省略 secretRef，SecretsService 自身的受控内部审计继续记录引用而不记录值。

备选“Agent 调 secret write 工具再拿 ref”被否决：即使传输加密，秘密也会进入 Agent 上下文、MCP 参数和潜在审计。备选“setup 完全隐藏 ref”不符合用户要求的登记回执，因此仅在该回执开放不可解析的引用。

### D5 严格 Provider/Target options 与共享 SPI 对齐

repository start 使用 discriminator 两层收窄，概念结构如下（不包含任何秘密字段）：

- GitHub：`resource.type=repository`、`provider=github`、`strategy=github-app-manifest`；options 只允许 name、固定 baseUrl=`https://github.com`、organization、webhookEnabled、operatorIds。
- Gitea/GitLab：对应 provider + `strategy=access-token`；options 只允许 name、baseUrl、operatorIds。namespace 不在身份验证前预设为事实，而在 IDENTITY_VERIFIED 后由远端 ID 选择。
- Target：`resource.type=target`、`driverKey=coolify-api`、`strategy=access-token`；options 是严格 Coolify adapter options（name、baseUrl、project/server 布局、cloudConfirmed），经校验后映射到现有 driverConfig。通用 Target SPI 不出现 Coolify 类型。

schema 和运行时 validator 使用同一 descriptor 事实源，全部 `additionalProperties:false`。Provider adapter 负责 begin/verify/listNamespaces/能力协商；共享 RepositoryProvider 继续负责仓库域操作。descriptor 的 `skippedStages` 只从固定状态阶段选择，nextActions 必须与实际阶段策略一致；未来无秘密/无 namespace Provider 不得伪造 secretRef 或 namespace。新增 Provider/Driver 通过注册 descriptor + adapter + 契约测试加入目录，不修改工具名称或通用 flow schema 版本，除非状态协议本身确实改变。

### D6 统一实例、网络和版本协商策略

新增 Core 内部 RemoteEndpointPolicy 供新 setup 的 Provider 与 Target 共同使用：

- 规范化 http(s) baseUrl，拒绝 userinfo/query/fragment/控制字符和重定向；生产默认 HTTPS 和系统可信证书，不允许关闭 TLS 校验。
- 默认阻断 loopback、link-local、metadata、multicast、unspecified 和私网地址；仅显式受保护策略允许指定私网/HTTP 开发实例。DNS 解析和每次实际连接都执行策略，防重绑定，不能只在表单提交时检查一次。
- instanceId 是平台稳定 opaque 标识；内部 instanceKey 由 provider、规范化 baseUrl 和远端 installation/account identity 派生。相同数字 ID 跨实例不复用，callback 必须匹配同一 instanceId。RepositoryConnection 对 `(provider, instanceKey)` 唯一，ManagedRepository 对 `(instanceKey, remoteId)` 唯一并保存连接实例一致性。
- 独立存量迁移为 RepositoryConnection/ManagedRepository 补齐并校验 instanceKey、namespace kind/path/parent/depth 元数据和唯一索引。回填必须通过当前受治理凭据 reverify 远端 installation/account、namespace 与 repository 身份；无法证实者进入明确迁移失败/待 Admin 对账清单，不按 baseUrl、名称或路径猜测，不在运行时保留缺字段 legacy 分支。
- adapter 在 READY 前复核实例、远端身份、API/Provider 版本和显式 namespace 的可读发现能力。GitHub 保持固定 API 版本及 App Manifest 权限。Gitea/GitLab 快照仅记录已核实的身份、读发现范围和版本，不声明凭据具有仓库写权。目录的只读 Deploy Key 支持描述协议机制。任一所选 namespace 不可访问即不进入 READY；未实测版本不标为已验收。

备选“为了自托管默认允许全部私网 HTTP”被否决：setup 接受高权限凭据，SSRF 与凭据外发风险更高。实例 allowlist 是部署策略，不由 Agent 在 options 中自行关闭。

### D7 namespace 与仓库访问以远端 ID 和实时 scope 为准

共享 `ProviderNamespace` 增量扩展为 `{ id, path, kind?, parentId?, depth? }`，Core 持久化完整 `{ id, instanceId, kind, path, parentId, depth }`。需要显式 namespace 的共享操作增加可选 `namespaceRef: { id, kind }`；旧 `{id,path}` 调用仅在现有已判定 namespace 内保持原语义，新 user/subgroup 路径必须传 kind，属于增量 contract 扩展而非运行时数据迁移兼容分支。kind 是可扩展稳定字符串，首版定义 `user | organization | group | subgroup`；新增 kind 不得改变 parentId/depth 的层级含义或显式授权规则，未知 kind 不得按 group 猜测执行。

- GitHub：首版只列 installation 对应的 organization，installation 与 org 必须匹配。
- Gitea：列当前 token user 和有权限的 org；user/org 使用各自合法远端操作，不把 user 当 org 请求。
- GitLab：列当前 user、有权限的 group/subgroup，并保留 full_path 与 parent；选择父 group 不包含未选 subgroup，仓库发现保持 `include_subgroups=false`。discover/bind 先按 namespaceRef.kind 分派 user 或 group/subgroup API；仓库解析及后续分支、提交、manifest 读取也用持久化 kind 校验当前 namespace，user 不得走 `/groups` 发现或解析，子级需显式发现和选择。

operatorIds 只是连接可见/操作分配，不写角色或权限码。只有当前超管的 bootstrap 写动作可修改；普通 operator 不能修改 operatorIds、选择越权 namespace 或借 self 输入提升。每次 discover/bind/read/release 重新校验 operator、连接状态、namespace kind/hierarchy 与远端当前位置。`deploy_bind_repository` 允许 deploy write + operator + namespace 权限，是唯一的非 bootstrap 写例外；它不开放 start/advance、Target 写或 operatorIds 修改。

共享 ReleaseCredentialProvider SPI 以现有只读 Deploy Key 为首版实现，并保留返回其他只读 clone 凭据的扩展点；首版不实现额外 clone 凭据类型，也不向 MCP 暴露私钥或 secretRef。

绑定以 `(instanceKey, remoteId)` 唯一，输入带 commandId 和 expectedNamespaceId 防止重放及发现后漂移。沿用现有分页和绑定服务，新增 namespace 分页 adapter；所有分页有页数/条目上限，不跟随远端 next URL。首版不增加 MCP 建仓、unbind、revoke 工具，既有 Admin 能力与部署 grant 保持不变。

### D8 Target 复用 Supplier Driver 和 DeployTargetService，而非 Coolify 专用旁路

Target descriptor 描述的是 DeploySupplierDriver；catalog 的声明能力与 Target 行中 handshake 得到的实际能力快照分开。只有 descriptor 标为 production 且通过既有一致性注册门的 Driver 可启动 setup。首版只登记 coolify-api，fake 可用于同一契约测试但永不进入生产目录。

DeployTargetService 提炼共享的内部 handshake/persist 路径：现有 Admin raw-token create 仍受原权限保护；新 MCP 路径只接受 flow 内 secretRef，由 Core 在握手前解析，二者进入同一 Driver handshake、能力落库和 Target 持久化逻辑。setup 的动作顺序固定为 verify → configure → finalize → probe → enable：finalize 仅持久化 flow-owned、未启用 Target，probe 必须在 enable 前新鲜成功，enable 成功才 READY/active。probe/enable 复用现有 health 语义，但只接受该 flow 创建的 targetId、当前 bootstrap + 超管和新鲜 probe；不支持既有 Admin Target adoption。失败不留 active 半成品，重复 finalize/probe/enable 使用各自 command 恢复。

目录中的 `pollBudgetPerMinute` 只是 Supplier 预算提示；真正的 setup 限流还必须有本地预算。Target READY/active 不触发部署、不授权仓库、不批准集成，也不证明某应用 healthy。

### D9 OAuth、错误、限流与审计作为独立安全层

OAuthService 增加 `BOOTSTRAP_SCOPES=["platform:deploy:bootstrap"]`，同一常量驱动 AS/Resource metadata、DCR、resource grant 和 introspection；Consent 使用独立高风险文案。旧 token 不含新 scope。tools/list 只按 scope 过滤，tools/call 再检查 scope 和实时用户。除 bind 外的 setup 写操作要求当前 bootstrap 业务权限（通过共享 permission.matches）和超管，不用手写 includes 代替业务权限匹配。bind 仅接受 bootstrap + 超管，或 deploy write + 当前连接 operator + 显式 namespace 权限；后者仍不能 start/advance、修改 operatorIds、写 Target 或获得应用环境权限。

McpFailureDomain 增加 `setup`，使用独立错误白名单。安全结果包括 failureCode、retryable、retryAfter、flowId、revision、state、requestId；details 只含 schema path、允许 capability/namespace ID 等白名单值。至少区分：

- INSUFFICIENT_SCOPE / SETUP_ACCESS_DENIED；
- SETUP_INPUT_INVALID / SETUP_CAPABILITY_UNSUPPORTED / SETUP_CATALOG_STALE；
- SETUP_FLOW_NOT_FOUND / EXPIRED / STATE_CONFLICT / COMMAND_REUSED / SETUP_ADAPTER_INCOMPATIBLE；
- SETUP_CALLBACK_INVALID / SETUP_IDENTITY_MISMATCH / SETUP_SCOPE_INVALID；
- SETUP_RATE_LIMITED / SETUP_REMOTE_UNAVAILABLE / SETUP_OUTCOME_UNCONFIRMED；
- MCP_INTERNAL_ERROR。

数据库限流桶以 actor/client/flow/instance 的规范化哈希为 key，使用原子窗口计数，避免多副本只靠内存；bind 必须同时消耗 actor、OAuth client 和 instance 预算，不能借换 commandId 绕过。回调另受请求来源与 ticket 哈希预算限制。429 或预算耗尽返回有界 retryAfter，上游 Retry-After 只在解析、限幅后投影，不回显原始 header/body。限流拒绝也审计，换新 commandId/flowId 不重置 actor/client/instance 预算。

McpAuditService 增加白名单 flowId、resourceType、providerKind、driverKey、strategy、instanceId、connectionId、namespaceId、action、fromState、toState、catalogRevision、flowVersion。callback 由领域审计记录相同 requestId 关联。禁止记录 options 全文、operator 列表、baseUrl、ticket/state/code、secretRef、秘密值、响应正文和上游错误。

### D10 此前方案缺口已成为可测试需求

| 评审缺口 | 本设计的规范落点 |
| --- | --- |
| rate limit / 429 / retryAfter / 多副本预算 | “本地与远端限流和恢复预算” + D9；覆盖 actor/client/flow/instance 与回调 |
| 稳定错误与不确定外部结果 | “稳定错误与不确定结果恢复” + D9；禁止上游正文和盲目重试 |
| 能力版本兼容 | “目录和流程版本协商” + D1/D2/D5；仅新 start 校验当前目录，在途流程按锁定 schema 恢复，Adapter 不兼容终态可对账 |
| Target 创建顺序与收养边界 | D2/D8 + Target Requirements；finalize 未启用、新鲜 probe、enable 才 READY，仅 flow-owned Target |
| bind 幂等、权限例外与预算 | D1/D3/D7/D9 + bind/command/authorization Requirements；fingerprint、actor/client/instance 限流及正反例 |
| GitLab user 与可扩展 namespace | D6/D7 + 共享 contract/namespace Requirements；全操作 kind-aware，存量迁移 reverify |
| 外部代码工具与完整交付组合 | D11 + 组合 Requirements/Workflow follow-up；安全 handoff，不在八工具内实现同步或配置 |
| 审计白名单 | “setup 审计白名单” + D9；含回调、拒绝、限流、撤权，不含秘密和 ticket |
| 实例标识与跨实例碰撞 | “实例、TLS 与 SSRF 约束” + D6/D7；instanceId + 远端身份共同隔离 |
| 回调、CSRF、重放与并发 | “回调、票据和重放安全” + D3/D4；一次性哈希票据、fingerprint、原子消费 |
| 权限收回与自我提升 | “独立 bootstrap”“过期、失败和权限收回”“通用层级 namespace” + D7/D9；每次实时复核 |
| baseUrl、自托管、TLS/SSRF、版本/权限协商 | 对应两个独立 Requirements + D5/D6，不作为实现期自由裁量 |

### D11 外部代码工具与既有/后续交付能力组合

代码开发、建仓、push、PR 由调用方选择的 GitHub/Gitea/GitLab MCP 等外部代码工具执行。本 change 的仓库发现、绑定和安全列表只返回 handoff 引用：`provider`、`instanceId`、`remoteId`/`repositoryId`、`namespacePath`、`repositoryPath`、`defaultBranch` 等白名单字段；不返回 token、secretRef、凭据化 clone URL 或供应商响应。外部工具自行认证，Mosaic 不代理其写入，也不新增 Provider 专用 setup 工具。

空目录到首次部署的组合路径是：setup catalog → repository/Target setup → bind → 既有 `deploy_preview_application`、`deploy_register_application`、`deploy_grant_repository_target`、`deploy_trigger_deployment` 和状态读取。仓库×Target 的授权仅由显式 grant 执行。现有权限通过后生成、登记并读回精确匹配的只读 Deploy Key；registered 可用于首次部署，verified 记录该 Target 已成功构建。供应商拒绝时返回稳定错误，不能使用该 grant。setup/bind 无 key 写入、探测写、自动授权或部署。读取、列键和单仓成功均不证明其他仓库有写权限。该路径只证明 setup 与现有生命周期的衔接，不宣称本 change 单独交付完整应用。

外部 push 后的新提交必须先由独立 `complete-application-delivery-mcp` 最小补齐 `deploy_sync_application`，使新 manifestDigest 成为已审核的当前快照，再复用既有 trigger/status 重复部署；该后续 change 同时最小补齐非秘密配置和按 app/env/key 的一次性秘密登记。当前 `APP_NAME_TAKEN`、syncManifest 无 MCP、旧快照拒绝新 digest 和必需配置缺口不得通过新增 setup action/config 代理绕过。真实宣传页以该后续 change 完成并验收为前置条件。

## Risks / Trade-offs

- [目录演进阻断响应恢复或旧 flow] → 命令 fingerprint 先于新目录检查，在途按锁定 schema；Adapter 不兼容进入明确终态，经 Admin 对账而非静默迁移。
- [存量身份回填误并连接或绑定] → 独立迁移先 reverify 再建唯一索引，冲突进入对账清单，不增加运行时 legacy 猜测。
- [组合场景被误宣传为完整交付] → 文档区分首次部署、外部 push 后同步与配置依赖；后续 change 和真实宣传门禁显式记录。

- [通用 flow 与现有 GitHub 状态并存造成双事实源] → 通用 flow 成为唯一对外状态，GitHub 表仅保存 provider 细节；Admin/MCP 同步切换并用并发/回调回归证明。
- [一次性登记 URL 本身是短期能力] → 高熵、哈希存储、短期、一次性、绑定流程和来源、禁止缓存和表单仅携带来源域作为 Referer。票据禁止写入审计或分析日志。
- [私网自托管与 SSRF 防护冲突] → 默认拒绝、部署方显式 allowlist、每次连接复查；Agent 无策略关闭选项。
- [真实 Provider 的 namespace 权限语义不同] → adapter 显式声明和验证，不用路径猜测；首版不支持 GitHub user 和隐式 GitLab descendant 扩大。
- [外部响应未知但资源已创建] → 持久化命令和未确认状态，只按已证实远端 ID 对账；自动重试被禁止。
- [生产目录误暴露 fake] → descriptor exposure 白名单和生产装配测试，而不是依赖 Registry 当前碰巧只有 Coolify。
- [secretRef 回执扩大引用泄露面] → 仅 setup flow 视图开放；生命周期 DTO、MCP 审计和普通连接/Target 列表继续禁止。
- [八工具 action union 可能演变成万能代理] → action 静态白名单、逐 flow capability 校验、严格 schema 和未知工具/字段契约测试。

## Migration Plan

1. 新增可移植 TypeORM 迁移：通用 flow、command、secret enrollment、callback/ticket 和限流桶表/索引；生产保持 `DB_SYNCHRONIZE=false`。秘密值不进入这些表。
2. 以独立迁移扩展 RepositoryConnection/ManagedRepository 的实例身份与 namespace 元数据，使用当前凭据 reverify 后回填并建立 `(provider, instanceKey)`、`(instanceKey, remoteId)` 唯一约束；SQLite、PostgreSQL 15、MySQL 8.0 覆盖存量连接和绑定、冲突与失败清单。不添加运行时 legacy 数据分支。
3. 将现有 GitHub App flow 的非秘密流程字段映射到通用聚合，provider detail 仅保留 App/installation 数据与 secretRef；数据迁移与 reverify 先完成，再同变更切换 Admin 和 callback 调用，不保留双生产写路径。已有连接、安装、secretRef 和仓库绑定继续可用。
4. 以 additive 方式加入 descriptor/SPI、scope 和八个工具；既有 OAuth client 需重新 Consent 才获得 bootstrap，既有 14 部署工具和 Admin/API 不依赖新 scope。
5. 实际生产按备份、不可变候选和健康检查发布；回滚到不可变旧代码后，新 scope/tools 不可调用，但已 READY 的连接/Target 仍由原领域代码读取。仅在确认无活跃 setup 且不需恢复记录后执行新表 down 迁移；不得删除连接、Target、部署历史或秘密。

## Review Gates

以下均已写入 specs/design 的默认方案，不是留给实现期猜测的问题；实施前由用户评审确认：

- 固定八工具与 `deploy_advance_setup` 白名单动作，而非每 Provider/Driver 新工具或任意代理；建仓/push/PR 和后续应用同步/配置均不在本 change。
- 除 bind 外的 setup 写操作首版限当前超级管理员 + 实时 bootstrap 业务权限；bind 额外允许 deploy write + 当前连接 operator + namespace 权限，但不能借此初始化基础设施或修改授权。
- 新 start 校验当前 catalog，既有命令优先 fingerprint 恢复；在途 advance 按锁定协议，Adapter 不兼容进入终态并走 Admin 对账。
- 首版 Target 严格 finalize（未启用）→新鲜 probe→enable→READY，仅管理 setup 创建的 flow-owned Target，不收养 Admin Target。
- 首版 MCP REVOKED 为终态，不提供轮换/reauthorize；恢复只指向既有受治理 Admin。
- GitHub 首版仍限 GitHub.com organization；Gitea 扩 user/org，GitLab 扩 user/group/subgroup 且全操作 kind-aware，GitHub Enterprise 留扩展点。
- setup 回执允许 opaque secretRef，但既有生命周期和普通资源列表仍禁止返回任何凭据引用；安全 handoff 引用不含凭据。
- 首版生产 Target 只有 coolify-api；fake 只用于测试。真实三 Provider/Coolify 复验是独立门禁，真实宣传页还必须等待 `complete-application-delivery-mcp`，博客继续后置。
