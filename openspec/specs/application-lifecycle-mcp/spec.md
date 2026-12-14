# application-lifecycle-mcp Specification

## Purpose
为已授权 Agent 提供 Mosaic 应用从仓库声明到部署和运行控制的统一 MCP 路径，同时保持 OAuth、实时用户权限、仓库与目标授权、集成治理、秘密保护和操作审计在每一次调用中生效。

## Requirements

### Requirement: 部署只读工具发现与调用
MCP SHALL 提供 `deploy_list_repositories`、`deploy_list_branches`、`deploy_list_targets`、`deploy_list_applications`、`deploy_list_deployments`、`deploy_get_deployment` 和 `deploy_get_application_status`。tools/list SHALL 按 scope 过滤，直接 tools/call SHALL 再校验，不因工具隐藏而省略授权。

#### Scenario: 只读客户端发现部署工具
- **WHEN** token 含 `platform:deploy:read` 且客户端执行 tools/list
- **THEN** 七个只读工具及其实时 inputSchema 可见，写工具不可见

#### Scenario: 缺少只读 scope 的直接调用
- **WHEN** token 不含 `platform:deploy:read` 却直接调用任一只读工具
- **THEN** 返回 `INSUFFICIENT_SCOPE`，且不读取仓库、目标、应用或部署数据

### Requirement: 应用声明与授权写工具
MCP SHALL 提供 `deploy_preview_application`、`deploy_register_application` 和 `deploy_grant_repository_target`。预览与注册 SHALL 使用仓库分支及完整提交 SHA 绑定，授权 SHALL 只创建仓库×目标的只读拉取授权。

#### Scenario: 有写 scope 但无部署写权限
- **WHEN** token 含 `platform:deploy:write` 而当前用户缺少 `platform:deploy:write`
- **THEN** 三个写工具可被 scope 发现，但调用返回 `DEPLOYMENT_ACCESS_DENIED`，不产生应用、来源、授权或密钥变更

#### Scenario: 分支在预览后推进
- **WHEN** 注册输入的 `expectedCommitSha` 不再是所选分支头
- **THEN** 返回 `REPO_PREVIEW_STALE`，不创建或复用新的发布来源，不注册应用

### Requirement: 部署与运行控制工具
MCP SHALL 提供 `deploy_trigger_deployment`、`deploy_start_application`、`deploy_stop_application` 和 `deploy_restart_application`。四个工具 SHALL 要求 `platform:deploy:write` 和当前 `deploy:{env}:{app}` 权限，SHALL NOT 把 `platform:deploy:write` 当作应用环境权限的替代。

#### Scenario: 只有目标应用权限的部署员
- **WHEN** 用户只有 `deploy:prod:app-a` 而操作 `app-b/prod`
- **THEN** 返回 `DEPLOYMENT_ACCESS_DENIED`，供应商不收到底层操作

#### Scenario: 权限在 Consent 后收回
- **WHEN** token 仍有效但用户的应用环境权限已收回
- **THEN** 下一次触发或运行控制按最新权限拒绝，不复用 Consent 时快照

### Requirement: 匿名和实时身份边界
部署工具 SHALL 复用统一 `/mcp` Bearer 校验与实时用户加载。匿名、无效、过期、撤销、错误 audience/type 或凭据版本失效 SHALL 在任何业务读取或写入前失败。

#### Scenario: 匿名访问
- **WHEN** 请求不带 Bearer token 调用部署工具
- **THEN** transport 返回 HTTP 401 和 `WWW-Authenticate`，不暴露部署数据或执行操作

#### Scenario: 用户或 grant 已失效
- **WHEN** token 曾有效但用户被停用、grant 被撤销或 credentialVersion 已变化
- **THEN** 请求被拒绝，且不以 token 中旧身份或权限继续执行

### Requirement: 仓库可见性与连接状态
仓库工具 SHALL 只暴露当前用户作为操作员或超级管理员可访问的已绑定仓库，并继续执行 namespace 和远端状态检查。无权限仓库与不存在仓库 SHALL 使用相同的 `MANAGED_REPOSITORY_NOT_FOUND` 结果。

#### Scenario: 越权读取或操作仓库
- **WHEN** 用户指定其他操作员连接下的 repositoryId
- **THEN** 不返回该仓库元数据、分支或声明，也不创建应用或授权

#### Scenario: 仓库连接被停用或安装被撤销
- **WHEN** 列表后的读取、预览、注册或授权遇到 `REPO_CONNECTION_DISABLED` 或 `GITHUB_APP_REVOKED`
- **THEN** 返回稳定业务错误，且不调用部署供应商或写入半成品

### Requirement: 声明预览和安全注册
`deploy_preview_application` SHALL 接受 repositoryId 和 branch，返回 commitSha、经校验的声明摘要及 domainConflicts，不返回原始 YAML 或环境值。注册 SHALL 重新读取分支头、解析根目录声明并执行名称、域名、来源和分支校验。

#### Scenario: 无效声明
- **WHEN** 仓库为空、声明缺失、字段非法、来源或分支不匹配
- **THEN** 返回对应稳定错误；`MANIFEST_INVALID` 的 details 仅含 `issues: [{ field, code }]`，field 是声明字段路径、code 是稳定约束代码，不包含原始非法值、解析消息或原始声明，且不写应用或来源

#### Scenario: 无目标也能注册
- **WHEN** 有效声明通过预览和确认但实例尚无部署目标
- **THEN** 返回已注册应用的安全摘要和 manifestDigest，不自动授权或触发部署

### Requirement: 仓库目标授权保持现有证明语义
授权 SHALL 要求当前部署写权限、仓库操作员范围和 active Target。重复同一仓库×目标授权 SHALL 恢复同一授权；只有目标成功构建并报告来源版本后才显示 verified。

#### Scenario: 目标未授权或已停用
- **WHEN** 部署使用缺少有效授权的仓库×目标组合，或授权时 Target 非 active
- **THEN** 分别返回 `MANAGED_REPOSITORY_GRANT_REQUIRED` 或 `TARGET_DISABLED`，不启动供应商部署

#### Scenario: 授权响应不泄露密钥
- **WHEN** 授权为 pending、registered 或 verified
- **THEN** 仅返回授权标识、仓库/目标标识、状态、版本和验证时间，不返回公钥正文、私钥、引用或 Provider 凭据

### Requirement: 可恢复的异步部署提交
触发 SHALL 要求小写 UUID commandId 和当前 manifestDigest，envName SHALL 使用与部署声明一致的小写字母、数字和连字符领域 slug，先完成权限、声明、目标、秘密就绪及拉取授权检查，再持久化独立尝试。MCP 对受管 Git 应用的新部署尝试 SHALL 要求 `expectedCommitSha`，校验当前绑定分支和该提交处声明的 digest，并将预期 SHA 纳入尝试和命令指纹。供应商接受或结果未知后 SHALL 返回 commandId、deploymentId 与当前状态，SHALL NOT 等待构建和健康检查结束。

#### Scenario: 构建进行中
- **WHEN** 供应商已接受部署且仍在 queued、building 或 verifying
- **THEN** 工具返回可查询的 deploymentId 和进行中状态，后台轮询继续更新同一记录

#### Scenario: 相同命令安全重读
- **WHEN** 同一用户以相同 commandId 和相同应用、环境、目标、manifestDigest 及适用的预期 SHA 重试
- **THEN** 返回原部署记录且不再次调用 ensure/deploy；不同参数复用 commandId 返回 `DEPLOYMENT_COMMAND_REUSED`

#### Scenario: 同一命令并发与中断恢复
- **WHEN** 同一用户并发提交相同 commandId，或分别从 submitting、已记录 supplier ref、queued、unknown 中断点恢复
- **THEN** 同参数最多发出一轮供应商 ensure/deploy 并返回同一部署记录；大写 UUID 变体在业务调用前被拒绝，不能形成第二个恢复键；异参数仍返回 `DEPLOYMENT_COMMAND_REUSED`

#### Scenario: 响应丢失或客户端取消
- **WHEN** 本地尝试已持久化或供应商已接受但 MCP 响应中断
- **THEN** 客户端可按 commandId 查回同一记录；缺少可唯一关联的供应商回执时返回未确认且不自动重发。已有命令按原指纹恢复，不要求当前分支、声明或配置仍是提交时版本

#### Scenario: 分支推进或供应商构建了其他提交
- **WHEN** 提交前分支头或其声明不符，或受理后供应商回报的实际完整 SHA 与预期不一致
- **THEN** 前者拒绝且不调用供应商。后者在关联到同一 Target、供应商应用和发布尝试后记录可核查的 SHA 不符结果。短或缺失 SHA、回执归属不明时返回未确认。两种情况都不能推进健康基线或作为集成和路由的审批来源

### Requirement: 部署与应用状态查询
部署查询 SHALL 支持有界列表过滤，以及按 deploymentId 或 commandId 精确读取。状态 SHALL 保留 attemptPhase、归一化运行状态、checkedAt、isStale、isDeploying、sourceRevision 和集成摘要，并投影适用的预期 SHA。应用状态 SHALL 区分最新尝试、最近健康尝试与已核实运行的发布。集成 SHALL 按环境聚合，只附着到实际存在的 `(envName,targetId)` 尝试组。

#### Scenario: 新部署失败而旧版仍可用
- **WHEN** 同一环境已有健康版本而最新尝试失败
- **THEN** 最新尝试显示 failed，最近健康记录单列。仅在新鲜运行时身份或等价供应商证据能关联当前 Target 和已核实构建的发布时，确认旧版或新版实际运行。旧路由保留、历史成功和应用级 running 均不单独确认运行版本

#### Scenario: 目标失联或轮询超时
- **WHEN** 供应商不可达或状态读取超时
- **THEN** 返回 stale 的最后已知状态或 unknown 及时间信息，不伪造 healthy，也不因查询自动重新部署

#### Scenario: 多 Target 的环境状态
- **WHEN** 应用在同一环境有多个 Target，或存在无部署记录的环境
- **THEN** 多个 Target 可共享环境级集成摘要；不生成 targetId 为空的组，不将一个 Target 的实际运行版本归到另一个 Target

### Requirement: 已有实例的启动停止和重启
运行控制 SHALL 精确指定 appId、envName、targetId，并只解析该组合已有 supplierAppId 的记录。无可用实例或存在活跃发布 SHALL 拒绝；Target 非 active 或不可达 SHALL 拒绝运行控制，状态读取仍可继续。

#### Scenario: 停止已部署实例
- **WHEN** 有权限用户对无活跃发布的既有实例调用停止
- **THEN** 只调用对应供应商实例的 stop，返回该 deploymentId 和已接受状态；新鲜投影确认前不宣称 stopped

#### Scenario: 启动和重启不变成重新部署
- **WHEN** 用户启动或重启既有实例
- **THEN** 使用供应商 start/restart 能力，不创建新部署版本、不改变声明、来源、域名或秘密

#### Scenario: 操作结果未确认
- **WHEN** 供应商可能已接受运行操作但响应丢失
- **THEN** 返回稳定未确认错误和可查询 deploymentId，不自动重试；后续状态以供应商投影为准

### Requirement: 集成闸和服务目录不被绕过
注册、授权、部署和运行控制 SHALL 复用现有集成闸、域名交付和服务目录规则。MCP 工具 SHALL NOT 批准集成、授予运行时服务 grants 或启用公开入口。应用状态 SHALL 只读投影本应用环境有权访问的 Portal 生效与候选路由、其来源发布、核验时间和安全状态。

#### Scenario: 新增域名仍待审批
- **WHEN** 新声明包含尚未批准的域名
- **THEN** 部署只交付允许的域名集合并返回 pending 集成摘要，MCP 不能通过运行控制使其生效

#### Scenario: 健康部署不等于平台授权
- **WHEN** 部署已健康但运行时声明或集成尚未批准
- **THEN** 状态可显示健康和待审批，服务目录权限与公开入口保持原状

#### Scenario: 路由发现、审批与已有入口并存
- **WHEN** 当前发布的声明尚待发现、发现失败、待审批或已生效
- **THEN** 状态区分这些结果并给出安全错误或路径。生效路径与候选路径分别关联可核实的应用和环境，已批准来源与同路径当前运行来源分别呈现。旧批准缺少来源时明确未知，非授权环境不出现路由或域名信息

### Requirement: 部署结果和错误的秘密脱敏
部署工具 SHALL 使用白名单。仅专用环境配置接口可返回经授权的 `kind=value` 有效值；其他响应和错误不含原始 YAML、环境值、credentialRef、driverConfig、私钥、token、内部秘密引用、完整供应商响应或失败日志正文。仅发起秘密登记的响应可交付该操作者的限时同源表单链接，既有 setup 回执保留其 opaque secretRef 约定。普通安全 URL SHALL 校验主机并删除 query 与 fragment。

#### Scenario: 目标和应用列表安全投影
- **WHEN** 客户端列出目标、应用或预览声明
- **THEN** 仅返回识别、能力、状态和安全声明摘要；环境条目仅含键、kind 和 required，不返回值或秘密引用

#### Scenario: 部署失败
- **WHEN** 部署存在失败摘要或供应商返回含敏感数据的错误
- **THEN** MCP 仅返回稳定失败代码、阶段和安全排错链接，不回显日志尾部、上游响应体或异常堆栈

#### Scenario: setup 回执不改变生命周期 DTO 边界
- **WHEN** 独立 setup 完成一次性登记，或客户端查询应用密钥登记状态
- **THEN** setup 仅在其独立回执返回约定的 opaque secretRef，生命周期工具不返回它；应用登记状态仅包含白名单状态和标识

#### Scenario: 仓库 handoff 不变成凭据传递
- **WHEN** 客户端通过仓库列表取得外部 Git 工具的 handoff
- **THEN** handoff 仅保留适用的 provider、instance、namespace、仓库、默认分支和 ID，无环境值、凭据或凭据化地址

### Requirement: 稳定部署错误分层
缺少 scope 和实时权限拒绝 SHALL 使用 MCP 权限错误；无效输入 SHALL 在业务调用前失败；业务状态与冲突 SHALL 返回 `isError:true` 和稳定 failureCode；未预期异常 SHALL 归一为 `MCP_INTERNAL_ERROR`。

#### Scenario: 无效工具输入
- **WHEN** 标识、分支、UUID commandId、manifestDigest、过滤条件或操作组合不符合 inputSchema
- **THEN** 返回 JSON-RPC InvalidParams 和稳定输入错误，不进入仓库、密钥或供应商服务

#### Scenario: 权限错误不伪装成内容错误
- **WHEN** 部署 scope 已通过但实时业务权限拒绝
- **THEN** 返回 `DEPLOYMENT_ACCESS_DENIED` 和 httpStatus 403，现有内容调用仍返回 `CONTENT_ACCESS_DENIED`

### Requirement: 部署 MCP 审计
每次部署 tools/call SHALL 记录 sub、client_id、grant_id、tool、requestId、status、failureCode、duration，以及白名单中的 repositoryId、targetId、appId、envName、deploymentId 和 commandId；SHALL NOT 记录参数或结果正文。

#### Scenario: 成功与拒绝均可追踪
- **WHEN** 注册、授权、触发、运行控制或查询成功，或因 scope、权限、连接、声明、冲突失败
- **THEN** OperationLog 记录对应工具、身份、受限标识和稳定结果，未验证身份字段为空

#### Scenario: 审计不包含秘密
- **WHEN** 输入或底层结果含声明、环境值、密钥材料、token 或供应商响应
- **THEN** 审计仅保存白名单元数据；审计写入失败按既有告警降级，不回滚或重放已完成的业务操作

### Requirement: 代码闭环与真实使用证据分离
当前代码完成 SHALL 以实现、针对性单元/集成测试、Core 生产源码类型检查（`tsconfig.build.json`）、生产构建和文档检查的实际通过结果为边界。完整 `tsconfig.json` 的已证实存量依赖问题 SHALL 单独列出，不得据此宣称全量 typecheck 通过。dev 部署、GitHub 私有仓宣传页和博客公开访问 SHALL 留到构建后的统一使用验收，不作为当前代码任务勾选条件。

#### Scenario: 本地代码闭环通过
- **WHEN** 实现、定向测试、生产源码类型检查、生产构建和文档检查均通过
- **THEN** 可确认当前代码完成，但证据只覆盖实际执行的本地契约，不宣称真实 GitHub、Coolify 或公开浏览已验收

#### Scenario: 后续统一使用验收
- **WHEN** 已构建候选进入后续 dev 使用环节
- **THEN** 再以真实 OAuth、GitHub Provider 和部署目标记录外部结果，宣传页不替换首页，博客公开访问单独核实

### Requirement: 首版不提供破坏性或任意代理能力
MCP SHALL NOT 注册秘密读取、凭据值输入、日志读取和任意供应商代理工具，也 SHALL NOT 注册建仓、push、创建 PR、push-to-deploy 或自动批准 Portal 路由的工具。连接与 Target 的首次接入、probe 和 enable 通过独立 setup 路径完成；已接入连接的 probe、停用、恢复、重新授权和归档，以及托管仓库与拉取授权的解绑与撤销，仅通过 `deploy_manage_repository_connection` 和 `deploy_manage_repository` 完成。部署生命周期工具 SHALL 保持原有语义，不吸收管理动作。

#### Scenario: 调用未开放能力

- **WHEN** 客户端尝试未注册的秘密读取、凭据值输入或任意供应商代理工具
- **THEN** 返回 `MCP_TOOL_NOT_FOUND` 或 schema 输入拒绝，且不转发到管理 API 或供应商

#### Scenario: 管理动作不进入生命周期工具

- **WHEN** 客户端通过 `deploy_*` 生命周期工具传入停用、解绑或撤销意图
- **THEN** schema 拒绝该输入，连接、仓库和授权保持不变

#### Scenario: 新 setup 能力保留既有生命周期

- **WHEN** 独立 setup 创建 READY 连接或 active Target
- **THEN** 可由获授权的应用生命周期工具复用；setup 不触发部署、不审批集成、不修改服务目录 grants

### Requirement: 只读 Deploy Key 的交付授权按仓库与 Target 验证
既有 deploy_grant_repository_target SHALL 在当前业务权限、显式仓库范围和 Target 边界校验后，通过 RepositoryGrantsService 生成、登记并读回严格匹配的只读 Deploy Key。registered SHALL 可用于首次部署；verified SHALL 只在对应 Target 成功构建验证后产生。供应商拒绝写入 SHALL 返回稳定错误并保留不可用 grant 状态；输出 SHALL 遵循既有秘密白名单。

#### Scenario: 只读凭据可接入但不能登记交付 Key
- **WHEN** READY 连接能够读取、发现或绑定仓库，但供应商拒绝某个仓库×Target 的显式 grant 写入
- **THEN** 返回稳定失败码，该 grant 不能用于部署；成功读取、列键或其他仓库的成功不产生写权限或跨仓库授权

### Requirement: setup 组合不掩盖既有完整交付缺口
首次注册、仓库与 Target 接入由各自受治理的路径提供。重复交付 SHALL 通过已注册应用的声明同步、专用非秘密配置和一次性秘密登记完成。部署仍 SHALL 核验当前 digest、配置及适用的确认提交。

#### Scenario: 同名应用仍按既有注册语义拒绝
- **WHEN** 调用方对已有名称再次使用注册工具
- **THEN** 返回 `APP_NAME_TAKEN`。既有应用使用 `deploy_sync_application` 更新声明，setup 不收养、不重命名应用

#### Scenario: 新 digest 需要后续同步工具
- **WHEN** 外部 push 产生新 digest，但该 digest 尚未同步到已注册应用
- **THEN** 部署拒绝使用未同步的 digest，Agent 可通过 `deploy_sync_application` 同步确认的提交

#### Scenario: 必需配置不由 setup 代管
- **WHEN** 应用环境缺少必填配置或秘密
- **THEN** 部署在供应商受理前拒绝，操作者通过专用应用配置工具或浏览器登记完成配置；setup 不确认应用环境已经就绪

### Requirement: 已注册应用按绑定来源同步部署声明
`deploy_sync_application` SHALL 用 `appId`、`expectedCommitSha` 和表示更新前快照的 `expectedManifestDigest`，同步原注册仓库与分支的 `mosaic.app.yaml`。调用 SHALL 校验写 scope、实时部署写权限、仓库操作范围，以及更新前后所有声明环境的部署权限。成功 SHALL 返回实际读取的完整 SHA 与新 digest，并保留原应用标识和来源。

#### Scenario: 同一应用同步新声明
- **WHEN** 绑定分支头是确认的 SHA，当前快照符合前置条件，且声明合法
- **THEN** 更新原 `appId` 的声明快照，保留仓库、分支、现有 Target 授权和适用的环境覆盖，且不触发部署

#### Scenario: 并发更新与原结果恢复
- **WHEN** 相同请求重试且当前已是同一目标快照，调用者仍获授权且仓库仍能核验该提交
- **THEN** 返回该快照、安全标识和 digest，且不重复写入；不同更新改变了当前快照时返回 `DEPLOY_CONFIGURATION_CHANGED`

#### Scenario: 来源或预览已变化
- **WHEN** 绑定分支头推进、声明名称或来源不匹配、仓库或应用任一环境的部署权限收回，或来源无法验证
- **THEN** 返回稳定错误且应用快照不变，不按同名注册，不变更来源，不使用客户端提交的原始 YAML

### Requirement: 已声明环境的非秘密配置
MCP SHALL 提供应用环境非秘密配置的专用读写工具，只处理当前声明中的 `kind=value`。读取 SHALL 使用 `platform:deploy:read` scope 和同名实时权限，更新 SHALL 使用 `platform:deploy:write` scope 和同名实时权限。两者均 SHALL 校验当前 `deploy:{env}:{app}` 权限及环境声明。

#### Scenario: 按键更新并回读有效值
- **WHEN** 操作者提交当前 `manifestDigest` 与配置版本，并更新允许覆盖的键
- **THEN** 原子合并提交的键、保留其他键，返回新配置版本；专用读工具返回有效值、值来源和版本，其他工具仍按原脱敏边界返回

#### Scenario: 并发或越权修改
- **WHEN** 声明或配置已变、键未声明、键属于秘密或引用、环境不存在或权限被收回
- **THEN** 请求失败且无部分修改；错误与审计只记允许公开的字段名、标识和状态。部署持久化时校验取用的同环境非秘密配置和直接登记密钥版本仍与准备时一致，随后提交已取用的快照

#### Scenario: 同步声明移除或修改已下发键
- **WHEN** 同步移除一个非秘密键、把键改成其他类型，或移除整个环境
- **THEN** 不再适用的覆盖值须清除，后续重新声明也不能自动复用。若已有 Coolify 实例将继续保留一个此次应移除的受管键，且当前路径不支持安全移除，则在操作供应商前明确拒绝该部署

### Requirement: 应用密钥的一次性浏览器登记
MCP SHALL 为 `kind=secret` 键提供发起和状态查询。发起要求部署写 scope 和实时部署写权限，查询要求对应读 scope 和实时读权限。两者均 SHALL 校验应用环境部署权限。登记 SHALL 绑定发起人、应用、环境、精确键名和声明快照，同一获授权的 Admin 会话在浏览器填写。应用秘密 SHALL 按不可变应用标识、环境和精确键名严格隔离并加密存储。

#### Scenario: 缺失密钥的发布前处理
- **WHEN** 应用环境缺少必填密钥
- **THEN** 部署拒绝并安全返回缺失键名；获授权操作者能获取限时登记表单 URL，提交成功后以非凭据回执标识查询状态，发布读取该环境的密钥

#### Scenario: 过期、越权、环境或声明变化
- **WHEN** 票据过期或重放、浏览器用户变化、权限收回、应用环境或秘密声明变化，或请求尝试改写绑定目标
- **THEN** 原登记不能再写入任何值；状态查询只向当下授权的发起人返回安全状态，MCP 参数、回执、日志、错误和浏览器回跳均不含秘密值或内部引用

#### Scenario: 表单提交与响应中断
- **WHEN** 秘密保存后客户端未收到提交响应，或同一票据被并发提交
- **THEN** 查询可证实已完成的唯一登记，票据消费、秘密写入和完成状态原子提交；重复提交无二次写入，失败或过期登记可用新票据继续

#### Scenario: 同一键的并发登记和替换
- **WHEN** 同一键的两个有效票据并发提交，或在表单提交前已有较新版本通过 Admin 写入
- **THEN** 仅前置值版本仍匹配的提交生效。其他提交返回冲突，不能覆盖后来保存的值。Admin 直接写入使用相同的领域权限检查和加密写入边界。无法明确归属的旧存储值须重新登记
