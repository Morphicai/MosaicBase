# auth-provider-extension Specification

## Purpose
让受信代码和开发者独立服务扩展身份验证，约束部署期代码加载、远程凭据证明与平台身份准入，同时保持认证中心对密钥、账号归属和业务会话签发权的控制。

## Requirements

### Requirement: 部署期 npm Driver

系统 SHALL 只在构建或部署期加载明确 allowlist 的 npm Provider Driver，并要求其通过 Provider contract suite。系统 SHALL NOT 按数据库配置下载、热加载或执行任意 npm 包。

#### Scenario: 未允许 npm 包
- **WHEN** Connection 引用未在当前部署 allowlist 的 Driver
- **THEN** 系统拒绝启动该 Connection 且不执行该包代码

### Requirement: Remote Provider

系统 SHALL 允许注册独立 Provider 微服务。标准 OIDC 服务 SHALL 以固定信任配置接入；必要 Remote 凭据服务 SHALL 具有当前有效服务身份及 identity:assert grant，用户证明 SHALL 由供应商独立非对称密钥签名并绑定本次平台上下文。普通 service token 或 manifest 自声明 SHALL NOT 充当用户证明或额外身份准入。供应商 SHALL NOT 签平台 JWT 或读取其它 Connection Secret。

#### Scenario: 无 grant 的远程服务
- **WHEN** 未持有 identity:assert 的 Remote 凭据服务返回身份
- **THEN** 拒绝结果且不建立平台 Session

#### Scenario: 仅服务身份
- **WHEN** Remote 返回有效服务 token 但缺失匹配本次上下文的独立用户证明
- **THEN** 平台拒绝结果

#### Scenario: 标准第三方 IdP
- **WHEN** 管理员配置受信 OIDC issuer/client 和固定回调
- **THEN** 供应商通过标准授权码协议接入，无需复制平台数据库或私有 ticket 流程

### Requirement: 受信适配器证明能力
已部署 Driver SHALL 核验其额外身份与联系方式证明，平台 SHALL 验证通用范围及时间并拒绝未声明来源。账号安全状态能力 SHALL 只读取已配对供应商的当前账号状态。

#### Scenario: 新增方式
- **WHEN** 适配器返回合法本次联系方式证明
- **THEN** 平台按同一准入规则接受，无供应商品牌分支

### Requirement: 插件提供统一供应商检查结果

系统 SHALL 通过当前实例的部署插件获取安全供应商范围、连接状态、逐方法状态/交互/能力、缺项和引导动作，并返回检查时间、配置版本和覆盖范围。插件 SHALL 表达其证据限制；平台 SHALL 依据实际部署能力、本地策略、试登录记录与发布关系形成最终可用性，不接受插件直接声明平台发布或身份归属。

#### Scenario: 新供应商只提供公开探测
- **WHEN** 已登记插件能通过公开接口检查一个已配置供应商
- **THEN** 无管理授权也能返回检查结果，平台无需增加供应商专用判断或表单

#### Scenario: 供应商部分方法可执行
- **WHEN** 供应商 Google 已开启但 Microsoft 没有已部署执行能力
- **THEN** 分别返回方法和检查结果，Google 与 Microsoft 不被统一标为已就绪，未部署方法不能发布

#### Scenario: 插件返回不安全或越权结果
- **WHEN** 检查结果包含凭据原文、任意平台发布状态或其它实例的范围
- **THEN** 平台拒绝该结果，不修改其它来源、身份或业务会话

### Requirement: 供应商知识由插件封装

插件 SHALL 负责连接字段校验/规范化、项目或应用信息获取、供应商诊断、控制台地址和方法运行配置构造。平台 SHALL 只允许登记插件生成的固定范围方法，维护权限、凭据隔离、身份源不可替换、认证事务及结果安全；客户端 SHALL NOT 指定 Driver、issuer、任意探测 URL 或别的实例凭据来扩大权限。

#### Scenario: 导入已发现方法
- **WHEN** 管理员选择当前供应商的一个方法
- **THEN** 服务端通过插件生成该方法的固定运行配置，同一实例同一方法重复操作复用原路径

#### Scenario: 更换已使用身份来源
- **WHEN** 配置修改将已有路径的身份命名空间解释为另一 issuer 或运行应用
- **THEN** 平台拒绝静默替换，要求新来源及既定关联流程

### Requirement: 插件接入界面独立于管理 API

系统 SHALL 允许只提供连接、检查和外部配置引导的插件登记其接入界面。界面 SHALL 通过平台提供的当前实例接口保存本地连接信息和请求检查；管理授权与上游写入 SHALL NOT 成为本阶段接入前提。未支持管理 API 的插件 SHALL 仍可消费供应商已有认证能力。

#### Scenario: 来源缺少回调配置
- **WHEN** 插件无法确认平台回调已获供应商允许
- **THEN** 显示固定回调与供应商后台入口，并通过真实登录检验；不自动修改上游或宣称回调已验证

#### Scenario: 界面声明配置完成
- **WHEN** 插件组件通知父应用配置可能已变化
- **THEN** 父应用重新读取服务端检查结果，组件通知不能替代配置检查或登录证据

### Requirement: 首期主动检查不执行管理操作

首期连接保存、目录读取、检查和登录 SHALL 不依赖管理 OAuth、PAT/M2M 或管理 API。默认部署 SHALL 不注册旧管理入口及周期管理请求。后续管理增强 SHALL 单独声明能力；项目运行密钥、检查摘要与用户证明 SHALL 继续使用各自安全边界。

#### Scenario: 没有管理凭据
- **WHEN** 当前实例只有足够的运行连接配置
- **THEN** 仍能检查、试登录和按平台规则发布，响应不要求补充管理授权

#### Scenario: 主流程检查流量
- **WHEN** 管理员保存来源、读取方法或重新检查
- **THEN** 不发起供应商 Management API 读取、上游配置 PATCH 或 API Key 创建

### Requirement: 适配器返回通用 FormSchema

Provider Extension SHALL 为输入型认证提供安全 FormSchema，并为 Challenge 方式提供 Challenge Schema。适配器可以声明供应商专用字段，但 SHALL 使用不透明字段 ID、通用 JSON 类型和本地 renderer key；不得要求平台核心增加供应商名称分支。

#### Scenario: 新供应商增加自定义字段
- **WHEN** 新适配器返回 tenant、captcha 或 deviceApproval 字段
- **THEN** 平台可以安全公开 schema，默认 UI 通过通用 renderer 或本地扩展渲染

### Requirement: 适配器负责字段和身份证明

适配器 SHALL 负责将 values 映射到供应商 API、执行最终字段校验、处理供应商错误并返回统一 VerifiedExternalIdentity。适配器 SHALL NOT 返回供应商 access token、refresh token、密码或平台 Session。

#### Scenario: 供应商密码认证
- **WHEN** Supabase 适配器收到 email/password values
- **THEN** 适配器调用 Supabase Auth 并仅返回经过 issuer、subject、audience、过期时间验证的身份

### Requirement: 动态供应商方式目录
已部署适配器 SHALL 能在明确声明的 Driver 与交互模式范围内消费供应商动态方式目录，无需平台维护第三方品牌枚举。目录 SHALL 提供稳定唯一标识及显示元数据；动态声明 SHALL NOT 授权任意 Driver 或改变已配对的身份源。

#### Scenario: 新增常用社交方式
- **WHEN** 受信供应商开放符合声明协议的新方式
- **THEN** 管理员可发现、导入、发布，SDK 可按 connectionKey 精确选择

#### Scenario: 不在部署范围的协议
- **WHEN** 目录包含未声明的模式或重复非法标识
- **THEN** 拒绝该目录，不创建可执行路径

### Requirement: 插件拥有管理描述的本地化
插件 SHALL 可声明字段、帮助和方式名称的界面语言描述；平台 SHALL 按当前界面语言通用选择，缺失时采用插件默认描述。内置插件与自有Better Auth管理字段 SHALL 提供中英；管理员填写的来源/按钮业务名称 SHALL 不自动翻译。

#### Scenario: 切换界面语言
- **WHEN** 管理员在中文和英文切换插件配置界面
- **THEN** 已声明本地化的字段/帮助/方式名称随界面变化，字段键和值及运行身份不改变

### Requirement: 受控 Node MF Provider 注册
平台 SHALL 允许部署明确选择的 Node MF 模块提供现有 Provider 契约，通过部署允许范围、导出校验及同一 contract suite 后进入当前认证注册流程。运行 Connection 的输入和数据库字段 SHALL 不触发任意代码下载执行。

#### Scenario: 部署自定义 Provider
- **WHEN** 受控 MF 模块提供符合契约且被选定的 Driver
- **THEN** 该 Driver 能被现有来源/方式流程引用并执行，不要求在 Core 增加供应商品牌分支

#### Scenario: 配置未部署 Driver
- **WHEN** Connection 引用未装配或未允许的 Driver
- **THEN** 对应认证路径不可用，不依据该配置加载任意模块

### Requirement: MF Provider 保持认证准入
MF Provider SHALL 只提供经验证的本次认证结果，继续经过平台事务、账号归属和 Session 流程。加载方式 SHALL 不改变稳定用户标识、既有证明/过期/重放拒绝及来源停用规则；Provider 扩展 SHALL 不被声明为整个 Auth 实现替换。

#### Scenario: 完成真实平台会话
- **WHEN** 用户通过 MF Provider 完成合法认证事务
- **THEN** 平台建立可由当前 AuthSDK 验证及退出的 Session，业务使用平台用户标识

#### Scenario: 无效或敏感认证输出
- **WHEN** Provider 返回过期/重复证明或凭据原文等非法输出
- **THEN** 拒绝身份与会话建立，日志和浏览器响应不泄露敏感输出

#### Scenario: 来源停用
- **WHEN** 管理员停用该认证来源
- **THEN** 新登录被拒绝，既有会话仍按当前显式撤销和账号安全规则处理

### Requirement: Adapter 注册契约与来源目录形态
供应商实现 SHALL 以单一 adapter 契约注册进入平台：manifest（providerKind/driverKey/contractVersion、sourcePublicFields/runtimeSecretFields/manualPublicFields/provisioningCredentialFields、capabilities、runtimeMethods、可选 i18n 与 identityEvidenceCapability）+ 行为方法 validateManual/normalizeManual（normalizeSource 可选）/inspect/checkRuntime/describeMethod/describePublicMethod。契约由独立包 `@mosaic-base/auth-provider-contract` 承载，注册即出现在控制面来源目录（catalog）端点。

#### Scenario: 新供应商注册即上架
- **WHEN** 平台开发者注册一个满足契约的 adapter（含运行时 Driver）
- **THEN** 来源目录端点返回其 manifest，管理界面无需代码变更即可创建来源、执行检查并派生登录方式

#### Scenario: 目录不泄露凭据形状之外的信息
- **WHEN** 管理界面读取来源目录
- **THEN** 应答只含字段声明（类型/必填/占位/帮助/本地化）、能力与方式声明，不含任何已存凭据值或供应商内部端点细节

### Requirement: 管理界面动态渲染与注册完整性
管理界面 SHALL 只按 manifest 的字段声明动态渲染表单，不得为单一供应商硬编码字段。缺 inspect/checkRuntime/describeMethod/describePublicMethod 任一项的 adapter SHALL 被拒绝注册，不进入来源目录。

#### Scenario: 契约不完整的 adapter
- **WHEN** 注册的 adapter 缺少运行时检查或方式描述能力
- **THEN** 平台在注册期拒绝并指出缺失能力，不进入来源目录
