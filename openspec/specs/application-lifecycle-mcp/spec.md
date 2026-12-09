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
触发 SHALL 要求小写 UUID commandId 和当前 manifestDigest，envName SHALL 使用与部署声明一致的小写字母、数字和连字符领域 slug，先完成权限、声明、目标、秘密就绪及拉取授权检查，再持久化独立尝试。供应商接受或结果未知后 SHALL 返回 commandId、deploymentId 与当前状态，SHALL NOT 等待构建和健康检查结束。

#### Scenario: 构建进行中
- **WHEN** 供应商已接受部署且仍在 queued、building 或 verifying
- **THEN** 工具返回可查询的 deploymentId 和进行中状态，后台轮询继续更新同一记录

#### Scenario: 相同命令安全重读
- **WHEN** 同一用户以相同 commandId 和相同应用、环境、目标及 manifestDigest 重试
- **THEN** 返回原部署记录且不再次调用 ensure/deploy；不同参数复用 commandId 返回 `DEPLOYMENT_COMMAND_REUSED`

#### Scenario: 同一命令并发与中断恢复
- **WHEN** 同一用户并发提交相同 commandId，或分别从 submitting、已记录 supplier ref、queued、unknown 中断点恢复
- **THEN** 同参数只调用供应商 ensure/deploy 一次并返回同一部署记录；大写 UUID 变体在业务调用前被拒绝，不能形成第二个恢复键；异参数仍返回 `DEPLOYMENT_COMMAND_REUSED`

#### Scenario: 响应丢失或客户端取消
- **WHEN** 本地尝试已持久化或供应商已接受但 MCP 响应中断
- **THEN** 客户端可按 commandId 查询真实状态，系统不自动重发；attemptPhase 可为 unknown，客户端不得把超时解释为未执行

### Requirement: 部署与应用状态查询
部署查询 SHALL 支持有界列表过滤，以及按 deploymentId 或 commandId 精确读取。状态 SHALL 保留 attemptPhase、归一化运行状态、checkedAt、isStale、isDeploying、sourceRevision 和集成摘要，SHALL NOT 把旧版 healthy 当作本次尝试成功。integration SHALL 按环境聚合，并只附着到实际存在的 `(envName,targetId)` 尝试组；多个目标可共享该环境级摘要，但 SHALL NOT 生成 targetId 为空的组。

#### Scenario: 新部署失败而旧版仍可用
- **WHEN** 同一环境已有健康版本而最新尝试失败
- **THEN** 最新尝试显示 failed，应用状态仍能区分最近健康版本及其运行投影

#### Scenario: 目标失联或轮询超时
- **WHEN** 供应商不可达或状态读取超时
- **THEN** 返回 stale 的最后已知状态或 unknown 及时间信息，不伪造 healthy，也不因查询自动重新部署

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
注册、授权、部署和运行控制 SHALL 复用现有集成闸、域名交付和服务目录规则。MCP 工具 SHALL NOT 批准集成、授予运行时服务 grants 或启用公开入口。

#### Scenario: 新增域名仍待审批
- **WHEN** 新声明包含尚未批准的域名
- **THEN** 部署只交付允许的域名集合并返回 pending 集成摘要，MCP 不能通过运行控制使其生效

#### Scenario: 健康部署不等于平台授权
- **WHEN** 部署已健康但运行时声明或集成尚未批准
- **THEN** 状态可显示健康和待审批，服务目录权限与公开入口保持原状

### Requirement: 部署结果和错误的秘密脱敏
所有部署工具 SHALL 使用字段白名单 DTO。响应与错误 SHALL NOT 返回原始 YAML、环境默认值或覆盖值、credentialRef、driverConfig、私钥、token、秘密引用值、完整供应商响应或失败日志正文。安全 URL SHALL 在主机白名单校验后删除 query 和 fragment，合法主机不得成为秘密透传通道。

#### Scenario: 目标和应用列表安全投影
- **WHEN** 客户端列出目标、应用或预览声明
- **THEN** 仅返回识别、能力、状态和安全声明摘要；环境条目仅含键、kind 和 required，不返回值或秘密引用

#### Scenario: 部署失败
- **WHEN** 部署存在失败摘要或供应商返回含敏感数据的错误
- **THEN** MCP 仅返回稳定失败代码、阶段和安全排错链接，不回显日志尾部、上游响应体或异常堆栈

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
MCP SHALL NOT 注册删除、解绑、撤销、Target/连接创建或轮换、集成审批、秘密写入、日志读取和任意 Coolify 方法工具，也 SHALL NOT 因调用部署工具建立 push-to-deploy 或新增代码 Provider。

#### Scenario: 调用未开放能力
- **WHEN** 客户端尝试未注册的删除、审批或任意供应商代理工具
- **THEN** 返回 `MCP_TOOL_NOT_FOUND`，不转发到管理 API 或 Coolify
