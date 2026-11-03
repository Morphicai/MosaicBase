# Spec Delta

## Purpose

身份能力的消费以 Application（应用）为一等公民组织：供应商注册一次，登录方式作为可发布给应用的消费句柄，应用决定入口、会话签发与完成策略。内置 `client-app`（站点/Portal 面向终端用户）与 `admin-app`（管理后台面向运营人员）两个应用；新增应用 SHALL NOT 需要枚举扩展或代码分支，而是注册新应用并发布方式。

## ADDED Requirements

### Requirement: 应用注册与内置应用

系统 SHALL 以 Application 作为身份消费的一等公民：应用拥有独立的入口域语义、登录回跳地址、会话签发器与完成策略。系统 SHALL 内置 `client-app` 与 `admin-app` 两个应用——二者是内置的数据行而非两种应用类型，应用 SHALL NOT 持封闭类型枚举，行为差异 SHALL 只来自应用行持的能力引用。既有 client/admin 入口域数据的存量行为 SHALL 由内置应用承载，外部可观察行为不因此变更。创建应用 SHALL 由受授权的管理员执行并记录审计。

#### Scenario: 内置应用承载存量行为
- **WHEN** 存量数据迁移完成、两个内置应用就位
- **THEN** C 端入口登录与管理端登录的 smoke 验收通过（域名路由、会话签发、管理端预绑定登录行为与迁移前一致）

#### Scenario: 新增应用不依赖枚举扩展
- **WHEN** 管理员注册第三个应用（如合作伙伴控制台）并发布一个已有方式
- **THEN** 控制面读出该应用及其方式发布关系；经该应用入口的登录链（公开配置 → 发现 → 事务）路由冒烟通过，无需任何代码变更

### Requirement: 登录方式作为消费句柄

供应商来源（IdentitySource）SHALL 只承载注册信息：协议适配、端点、凭据引用与健康度，SHALL NOT 承载任何消费策略。登录方式（LoginMethod）SHALL 由来源派生或原生创建，承载全部应用面相策略：展示名、登录域名声明、强制 SSO 标记、会话策略与绑定策略。同一来源 SHALL 可派生多个登录方式；携带消费策略的方式 SHALL 按目标应用各自派生，各应用的策略互不影响（无策略的纯协议方式可发布给多个应用，冲突时按「各应用各自派生」判定）。消费策略的唯一权威存放点是登录方式；本变更不做向后兼容，来源层的同名旧字段 SHALL 在迁移中移除，读取侧不得保留合并回退。

#### Scenario: 同一来源服务两个应用
- **WHEN** 一个 Keycloak 来源派生两个登录方式，分别发布给 client-app（声明 corp.test 域名并强制 SSO）与 admin-app（配置管理员预绑定）
- **THEN** 两个应用各消费各自策略，凭据仅注册一次；C 端域名的路由与强制不影响管理端，反之亦然

#### Scenario: 策略归位后来源不再承载消费配置
- **WHEN** 管理员在来源层尝试写入登录域名或强制标记
- **THEN** 写入被拒绝，策略只能在登录方式层维护

### Requirement: 事务应用归属与统一链

统一认证链 SHALL 在每个事务上携带应用标识；会话签发与完成策略 SHALL 按事务所属应用行持的能力引用（`sessionIssuerRef`/`completionPolicyRef`）分流——内置 client-app 行引用 C 端会话签发与 JIT 策略，内置 admin-app 行引用管理端会话签发（含一次性票据/BFF 交接）与预绑定策略；实现 SHALL NOT 出现按 applicationKey 值分支的代码路径。管理端登录 SHALL 不再依赖平行子系统，而是统一链上 admin-app 的消费方式；管理端特有的预绑定、不自动注册与票据语义 SHALL 作为 admin-app 所引用的完成策略在统一链内执行。跨应用的事务、绑定与会话 SHALL 按 fail-closed 隔离：不属于本应用事务的方式 SHALL NOT 为其建立会话。

#### Scenario: 管理端事务走统一链
- **WHEN** 管理端发起 SSO 登录（begin → 企业 IdP → 回跳）
- **THEN** 统一链完成认证事务，命中 admin-app 预绑定时签发管理会话并完成票据交接；未命中时拒绝且不自动注册

#### Scenario: C 端方式不能建立管理会话
- **WHEN** 一个仅发布给 client-app 的方式的回跳事务被改写为 admin-app 会话请求
- **THEN** 系统 fail-closed 拒绝，不建立任何会话

#### Scenario: 第三应用复用内置策略零代码
- **WHEN** 管理员注册合作伙伴控制台应用并引用与 admin-app 相同的完成策略（预绑定 + 票据交接）
- **THEN** 该应用入口的登录链执行预绑定判定与票据交接，全程无代码变更、无枚举扩展、无按 applicationKey 值的分支

### Requirement: 应用级域名路由与强制 SSO

登录域名路由（identifier-first 发现）与租户级强制 SSO SHALL 作用于发布给 client-app 的登录方式：按方式声明的域名路由，按方式的 enforced 标记执行入口层与服务端双层强制。同一域名在同一应用内启用中的方式之间 SHALL 唯一；不同应用声明同一域名 SHALL 互不冲突。

#### Scenario: 应用内唯一、应用间隔离
- **WHEN** client-app 的某方式声明 corp.test，admin-app 的某方式也声明 corp.test
- **THEN** 两个应用各自的路由与强制判定独立生效，互不占位、互不影响

#### Scenario: 服务端强制按方式归属执行
- **WHEN** 账号的已验证邮箱命中 admin-app 方式声明的 enforced 域名，该账号经 client-app 任意方式登录
- **THEN** 判定 SHALL 不生效——enforced 语义按应用隔离，admin-app 的强制不约束 C 端账号，反之亦然
