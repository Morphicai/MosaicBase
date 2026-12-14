# Spec Delta

## ADDED Requirements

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

## MODIFIED Requirements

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

### Requirement: 首版不提供破坏性或任意代理能力
MCP SHALL NOT 注册删除、解绑、撤销、轮换、reauthorize、集成审批、秘密明文输入、日志读取和任意供应商代理工具。连接与 Target 接入、probe 和 enable 仅通过已有的独立 setup 路径完成。部署工具 SHALL NOT 建仓、push、创建 PR、开启 push-to-deploy 或自动批准 Portal 路由。

#### Scenario: 调用未开放能力
- **WHEN** 客户端尝试未注册的删除、审批、秘密明文输入或任意供应商代理工具
- **THEN** 返回 `MCP_TOOL_NOT_FOUND` 或 schema 输入拒绝，且不转发到管理 API 或供应商

#### Scenario: 新 setup 能力保留既有生命周期
- **WHEN** 独立 setup 创建 READY 连接或 active Target
- **THEN** 可由获授权的应用生命周期工具复用；setup 不触发部署、不审批集成、不修改服务目录 grants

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
