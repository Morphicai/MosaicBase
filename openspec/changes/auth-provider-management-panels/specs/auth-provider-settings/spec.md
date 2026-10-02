# Spec Delta

## Purpose

让授权管理员在固定的供应商实例与项目范围内读取和修改上游认证设置，并通过配置差异、服务端权限与范围校验、写入后读取验证和脱敏操作记录确认实际结果，供管理界面和自动化调用共同使用。

## ADDED Requirements

### Requirement: 固定范围的供应商设置管理

系统 SHALL 仅对已登记的供应商设置操作提供读取、修改预览和保存能力。执行 SHALL 验证管理员当前权限、原实例的固定项目/租户范围和管理授权；客户端 SHALL NOT 指定其他项目、任意供应商 URL、管理 Token 或凭据引用来扩大范围。

#### Scenario: 管理员读取配置
- **WHEN** 已授权管理员读取当前供应商来源的设置
- **THEN** 返回固定目标、观察时间、配置 revision、脱敏设置和操作可用状态

#### Scenario: 越权输入
- **WHEN** 调用者无写权限、使用未声明操作或传入其他项目/未知字段
- **THEN** 拒绝请求，且不写入供应商配置

#### Scenario: 上游授权不足
- **WHEN** 管理授权失效或供应商拒绝所需读取/写入权限
- **THEN** 返回需要重新授权、权限不足或未知等安全状态，保留此前配置摘要，不以空目录表示关闭

### Requirement: 可预览的配置更新

系统 SHALL 在预览中只展示目标和安全配置差异，预览 SHALL NOT 写入供应商。保存 SHALL 独立重新校验全部输入、目标、权限与 expectedRevision，且仅更新所选字段；预览不要求新的持久化审批流程。

#### Scenario: 预览配置
- **WHEN** 管理员预览 Google 开关或凭据修改
- **THEN** 展示固定项目和待修改字段，Secret 仅表示将替换，上游配置不变

#### Scenario: 其他管理员已修改配置
- **WHEN** 保存时已观察到的配置 revision 与提交版本不一致
- **THEN** 拒绝覆盖，返回配置冲突并要求刷新当前差异

#### Scenario: 自动化保存
- **WHEN** 授权自动化调用者直接提交合法操作和当前 revision
- **THEN** 仍执行同一服务端权限、scope 和输入校验，不依赖管理界面执行过预览

### Requirement: Supabase Google 与平台回调管理

系统 SHALL 支持在已授权 Supabase 项目上管理 Google 开关、Client ID 和明确的 Secret 替换，及补齐来源已有固定平台业务回调。空 Secret SHALL 表示保留；补齐回调 SHALL 保留原允许列表，且不能修改其他认证或 Site URL 设置。

#### Scenario: 配置 Google
- **WHEN** 管理员保存合法 Google 配置且授权具有相应写权限
- **THEN** 只更新 Google 的选定字段，其他认证设置保持原值

#### Scenario: 补齐平台回调
- **WHEN** 管理员请求补齐当前来源固定的业务回调
- **THEN** 只在缺失时追加该回调，保留已有回调，不添加管理 OAuth callback 或其他任意地址

### Requirement: 配置秘密与结果脱敏

系统 SHALL 只返回已知安全设置与 Secret 配置存在性。已有 Secret、供应商原始认证配置和 Token SHALL NOT 出现在设置响应、差异、操作记录、错误或日志中。新输入 Secret 仅用于受保护的写入，不持久保存在浏览器。

#### Scenario: 供应商返回大量密钥
- **WHEN** 读取结果包含 Google、SMTP 或其他供应商 Secret
- **THEN** 页面和记录只保留白名单字段与配置存在性，不返回原始配置

#### Scenario: 写入后读取
- **WHEN** 保存包含新的 Google Secret
- **THEN** 验证结果最多确认配置存在性，不能把其显示为已通过真实登录

### Requirement: 写入验证与不确定结果

系统 SHALL 在保存后读取配置验证可观察字段，并返回可关联的操作标识与结果。超时或响应丢失 SHALL 允许结果待确认，通过重新读取检查当前状态；SHALL NOT 将其直接当作明确失败并盲目重放或自动回滚。

#### Scenario: 保存并验证
- **WHEN** 供应商写入成功且读回字段与预期匹配
- **THEN** 返回验证后的安全结果和操作标识，记录操作者、范围、差异与时间

#### Scenario: 写入响应超时
- **WHEN** 写入可能已发生但无法得到确定响应
- **THEN** 显示结果待确认，重新读取实际状态，不声称具备恰好一次或强原子写入保证

### Requirement: 可自动准备的 Supabase 运行凭据

系统 SHALL 提供固定 Integration 的 `runtime.prepare` 设置操作，输入仅允许空对象。预览 SHALL NOT 写入上游；执行 SHALL 调用 Management Adapter 自动准备运行凭据，并通过平台 Credential Store 加密保存。设置响应 SHALL 仅包含 `runtimeCredentialConfigured` 布尔状态，不返回 Key。准备完成 SHALL 触发父应用重读来源与目录，并保留原草稿、项目绑定与真实试登录门槛。

#### Scenario: 缺运行 Key 的 Google 草稿
- **WHEN** 已授权 Supabase 来源的 Google 已接入但缺共享运行凭据
- **THEN** 后台引导到自动准备入口，保存后沿用原草稿，配置通过但登录仍待验证，不能自动发布

#### Scenario: Secrets Write 不足
- **WHEN** 已有 Key 读取成功但创建权限不足
- **THEN** 显示自动创建所需 Secrets Write 并提供原来源重新授权，不误报缺 Secrets Read，也不要求默认手动创建或复制 Key
