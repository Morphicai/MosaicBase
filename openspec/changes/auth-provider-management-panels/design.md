# Design

## Context

动机见 proposal.md。当前基线为 main 的 `63325a0`：Supabase OAuth、原 Integration 重连、管理凭据加密与刷新、项目范围固定、方法目录和 Realm 发布均可复用。API 的管理适配器仍位于 onboarding，后台 `AuthConsole` 通过 `onSaved` 重新读取来源和项目；已有 iframe 管理通道不是 React 组件注册机制。

本设计采用已讨论的最小结构：统一容器 + 可选 Provider React 组件 + 现有 Management Adapter 的设置读写能力。第一批提供 Supabase 组件，用真实使用经验决定后续公共表单的提取范围。

项目未上线，不增加旧接口兼容层，不为历史测试数据回填。没有本次必要的新表；实现如果发现确需结构字段，只能用统一 TypeORM 迁移，并补充明确的结构设计。

## Goals / Non-Goals

**Goals:**

- 在当前认证来源详情中通过已授权 API 管理 Google 和登录回调。
- Provider 可以登记自定义 React 管理组件，父应用提供固定 Integration 上下文和调用接口。
- 所有界面和 CLI 共用服务端的范围、权限、校验与读取验证。
- 明确区分读取配置成功、上游设置匹配、真实登录成功与项目发布。

**Non-Goals:**

- 本轮不实现远程 JS 加载、独立部署的微前端、模块联邦、插件市场或事件总线。
- 不建设通用表单生成引擎或为每种配置新增持久化审批 Plan。
- 不新增 Microsoft/Apple/手机号的 Runtime Driver；目录能展示不代表能执行。
- 不自动创建 Google Cloud OAuth 应用，不修改 SMTP、账号关联、邮箱自动确认或供应商用户数据。
- 不在本次实现 Auth0/Better Auth 的上游写入；它们继续保留现有授权与认证能力。
- 第一批第三方管理只实现 Google；其他方式通过供应商后台入口处理，不承诺覆盖 Supabase 全部认证方式。

## Decisions

### 1. 后台位置与责任

顶部继续使用「认证来源 / 项目登录 / 高级设置」。来源详情增加「上游设置」，容器继续管理来源切换、授权状态、平台开关、试登录、项目发布和操作记录。Provider 组件管理其自己的表单和供应商特有交互。

```mermaid
flowchart LR
    H[认证后台父应用] --> C[Provider React 管理组件]
    C --> A[固定 Integration 的平台 API]
    A --> M[Management Adapter]
    S[Credential Store] --> M
    M --> P[供应商 API]
    A -->|脱敏状态和验证结果| H
```

平台写一套统一外壳，第一批 Supabase 表单由我们编写。对比“每个供应商独立实现整套后台”，此方案复用授权、错误处理与发布；对比“先写完整 schema 表单引擎”，它直接覆盖当前操作且允许复杂自定义交互。

### 2. 扩展描述与部署期加载

Provider Manifest 增加可选 `adminPanelKey`、设置操作描述（operationKey、标题、所需管理 Scope）和供应商后台入口描述。代码声明只描述部署能力，当前可操作性由服务端根据授权与实际 API 结果返回。是否支持本地管理某种方式，与是否部署其登录 Runtime 是不同状态。

前端以 `providerKind + adminPanelKey` 注册组件或静态 lazy loader，与后台一起构建部署；后端描述不提供任意 script URL。注册重复键、供应商不匹配应失败。面板未注册或某种方式未实现管理操作时，容器保留只读目录、明确原因和供应商后台入口，不显示可保存的完整编辑表单。

React 类型与组件仅存在于 admin 入口；平台 SDK 和环境无关的 Provider Contract 不引入 React/DOM。第一批文件保持在现有 API onboarding 与 UI auth-console 的 Provider 子目录，不做大规模包迁移；第三方包可以分别暴露 server/admin 入口并经部署登记。

直接加载的 React 组件属于可信扩展，同一个 JS 上下文不具备安全沙箱。独立服务、独立页面的授权与隔离加载协议留待有具体使用需求时设计。

### 2.1 常用方式直接管理，其余引导到供应商后台

第一批提供 `runtime.prepare` 自动准备共享运行凭据、`google.configure` 与公共回调补齐。其他方式展示可识别的目录状态和“前往供应商后台配置”，不因上游提供更多方式就增加本地管理表单。后续按实际需求追加单个 operation 与组件，不将 GitHub/Microsoft/Apple 等纳入本轮写入和真实登录验收。

Supabase 项目入口由已登记的官方控制台地址模板和 Integration 的固定 Project Ref 构造，目标是所选项目的认证 Providers 页面；不接受任意浏览器传入 URL，不携带管理 Token、Secret 或其它自动登录材料。新窗口使用安全 opener/referrer 策略。该入口属于外部导航，不是远程 JS/iframe 微应用加载。

供应商后台使用其自身账号登录；平台管理 OAuth 不等于供应商控制台登录。管理员配置后返回点击现有“同步状态”，由服务端重新读取目录和观测时间。打开外部页面或点击“已配置”不能当作上游开启证据，更不能当作试登录成功。

UI 按状态提供准确动作：已实现且有权限的方式提供本地配置；缺权限提供重新授权；未实现管理的方式提供外部入口；未部署 Runtime 的方式仍标明平台暂不能登录/发布。未知目录项不推断为关闭，也不把“未实现管理”显示成“供应商不支持”。

### 3. 父应用上下文与通知

组件 props 包含安全 Integration 摘要、脱敏设置视图、操作可用状态、主题/语言，以及由父应用固定 Integration 的 API client。设置视图包含观察时间与 revision；已有 Secret 只返回配置存在性，不返回明文。表单中用户新输入的 Secret 仅作为受保护写入输入，提交/卸载后清空，不存浏览器持久缓存。

普通 props/回调即可：

- `onDirtyChange(boolean)`：来源切换时处理未保存修改。
- `onOperationChange(result)`：通知保存、验证与失败状态。
- `requestReauthorization()`：委托父应用启动现有授权/重连流程。
- `onSettingsChanged({ integrationKey, operationId })`：提示父应用重读来源、目录与相关项目状态。

通知只用于失效刷新，不能直接赋予“已启用/已验证/已发布”。API 仍重新检查管理员身份、操作权限、Integration 范围和对应上游授权。来源切换时卸载旧组件/取消读取，迟到响应不污染新来源；错误边界只影响当前面板。

### 4. 服务端设置契约和接口

扩展现有 `ProviderManagementAdapter` 的可选设置能力，复用同一 Registry、Credential Service 和管理 Token 刷新路径；不另建一套授权服务。

能力对应：`readSettings`、`validateSettingsChange`、`updateSettings`；可选 `prepareRuntimeCredential` 返回仅在服务端传给 Credential Store 的运行凭据。校验输出安全差异；更新后再读取设置，验证可观测字段。具体输入由已登记 operation 校验，拒绝未知字段、跨项目标识、任意 URL 和客户端提供的 Token/credentialRef。

目标 API：

| 接口 | 用途 |
| --- | --- |
| GET `/api/auth/onboarding/integrations/:key/management/settings` | 读取安全配置、revision、操作权限与原因 |
| POST `.../management/preview` | 校验 operationKey/input，读取当前状态并返回固定目标与脱敏差异；不写上游 |
| POST `.../management/update` | 重新校验操作与 expectedRevision，写入允许字段，再读取验证并返回 operationId/结果 |

普通修改不落地额外审批 Plan。预览与保存接口可直接通过现有 CLI 通用 HTTP 调用组合，界面保存确认不是新的管理员审批流程；后端不能依赖调用者先运行过预览才能保证安全。

read/preview/update 必须明确目标 Integration/项目范围。平台权限、扩展声明的操作、实际管理授权均需满足；公开 Manifest 的写能力声明不能替代授权。401、403、scope 不足和无法确定的失败归一为可解释状态，不再为设置管理复制旧变更中的管理生命周期。共享错误分类的实现与验收回写 `auth-provider-extension-protocol` 的相关任务，未完成的供应商主动 revoke 保持原任务，不用本变更假装已完成。

### 5. Supabase 第一批操作

- `google.configure`：开启/关闭 Google、修改 Client ID、明确替换 Secret。空 Secret 表示保留，第一批不提供删除 Secret 操作。
- `redirects.ensure-platform-callback`：将当前 Integration 已固定的业务回调加入允许列表，保留已有条目；不接受浏览器指定任意回调或自由修改 Site URL。
- `runtime.prepare`：服务端先读取已有 Publishable Key，不存在时创建 publishable 类型并加密保存到原来源。输入必须为空对象，不能传项目或 Key；preview 不读写 API Keys，只预览本地凭据是否将配置。已有 Key 使用 Secrets Read，按需创建额外需要 Secrets Write；实际 403 返回所缺 Scope 并引导原来源重新授权。重复请求复用已有 Key，原运行凭据已配置时不创建或轮换。
- Auth Config 读取使用 Auth Read，写入使用 Auth Write。运行 Key 读取/创建与 Auth Write 是不同权限。Token 未提供权限清单时标为 unknown，由实际 API 判定。

Supabase API 只 PATCH 本次允许字段。Google Client ID/Secret 仍属于 Google OAuth 应用；Google 那边必须允许 Supabase 的 `/auth/v1/callback`，Supabase 则允许平台的 `/api/auth/callback`。不把管理 OAuth callback 当作用户登录 callback。

读取供应商 Auth Config 时白名单提取字段；原响应可能含 SMTP/Social Secret，不能入日志、界面、快照或操作记录。配置存在性和非敏感字段的读取匹配不证明 Google Secret 有效；有效性仍由真实试登录验证。

### 6. 写入、并发、失败与状态刷新

容器调用服务端预览，显示项目、差异、影响范围及 Secret“替换”标记；管理员保存后执行 update。保存前重读并校验 expectedRevision，变化时返回 conflict 要求刷新，拒绝覆盖已观察到的新配置。

供应商 API 没有条件更新保证时，读取检查与写入之间仍存在并发窗口；只写变更字段并保存后读回能减少误覆盖，但不宣称强原子更新。超时或响应丢失返回结果待确认，组件通过重读确认实际状态，不盲目重放操作或自动回滚供应商配置。

验证成功后刷新方法目录，保留 Connection 本地开关和 Realm 发布选择。影响登录执行/信任的设置变化要使旧试登录证据失效；上游 Google Secret 不在本地运行凭据中，必须把相应上游方法配置 revision 纳入既有 readiness 判断，不能只按平台 Publishable Key 版本判定。回调列表追加不影响其它 Google 字段时，仅验证回调及重新发现，不虚构整条登录成功。

运行凭据准备通过既有 Credential Store 加密并纳入来源凭据版本，原 Google 草稿复用，检查变为配置通过／待试登录。只记录白名单差异、目标、actor、operationId、时间和结果。读取/预览不建立业务用户和 Session，不自动导入或发布 Connection。

## Risks / Trade-offs

- [管理权限不等于当前 Token 可写] → 以权限元数据与实际 API 拒绝结果判定，unknown 不冒充可写；接入现有重新授权入口。
- [供应商项目级修改影响多应用] → 保存前标明项目范围及可知的受影响路径；保留未选字段和已有回调。
- [Secret 无法从读回证明有效] → 只验证存在性，真实登录是独立验收门槛。
- [UI 通知伪造或丢失] → 通知触发服务端重读，页面进入/刷新恢复状态，不靠事件保存最终结果。
- [不同界面绕过验证] → CLI、默认容器和自定义组件都受同一后端 operation 校验、权限与 scope 约束。
- [模块数量膨胀] → 使用现有包及简单前端注册表，第二个真实 Provider 管理面板接入后再提取公共表单。

## Migration Plan

1. 对齐契约与共享授权错误分类，确认现有实际授权基线；不重新注册 OAuth App。
2. 实现 Supabase read/preview/update 与安全 API，再做组件注册和容器接入。
3. 运行可观察行为测试、CLI 当前 dev 验收与浏览器验收，更新架构和技术记录。
4. 本轮不重置 Setup、用户、来源或会话；必要测试资源仅在明确范围内创建与清理。外部写入验收保存实际白名单前后差异。
5. 回退代码时仅停用新的设置操作/面板；供应商已写配置不会随代码自动回滚。需要恢复时基于当前配置和已记录差异明确执行，不覆盖他人在此后的修改。
