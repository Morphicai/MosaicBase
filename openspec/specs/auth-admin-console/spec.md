# auth-admin-console Specification

## Purpose
让系统管理员通过受保护的管理界面配置和验证 Auth0、Supabase 等身份源，同时始终保持
Provider 密钥写入后不可读取、不可回显的安全边界。

## Requirements

### Requirement: Auth 控制面拓扑可见

系统 SHALL 让系统管理员查看 Auth Realm、Connection、Realm binding、Provider Driver、
启用状态和 credential reference/version 的安全摘要。页面 SHALL 不返回或显示任何
credential payload、AppSecret、client secret、refresh token、session key 或平台 token。

#### Scenario: 查看 Auth0/Supabase 连接
- **WHEN** 系统管理员进入 Auth Console
- **THEN** 页面显示 Realm → Connection → Provider 的关系、配置状态和启停状态，但不显示密钥明文

### Requirement: 管理员可通过界面写入 Auth 配置

系统 SHALL 允许系统管理员通过插件接入界面创建 write-only credential、Connection、Realm 和 binding，并允许停用 Connection。插件 SHALL 引导管理员仅填写必要连接字段，公开与敏感配置分别保存；平台 SHALL 不直接要求填写供应商 Google 应用 Secret 或修改上游认证开关。首期缺项 SHALL 由插件提供供应商后台入口和固定回调说明。

#### Scenario: 创建 Supabase Connection
- **WHEN** 系统管理员在插件中填写项目地址及有效公共客户端 Key
- **THEN** 插件规范化连接范围并保存运行凭据，允许探测和选择方法，响应不含 credential payload，方法仍须验证后发布

### Requirement: 本地开发状态明确
控制台 SHALL 区分持久化数据库、原子状态缓存与实例限制。SQLite文件配合Redis SHALL 表达为受支持的单实例基础形态，SQLite内存或memory缓存 SHALL 仅表示开发条件；条件自检 SHALL 不冒充实际部署、云认证或容量验收。

#### Scenario: 本地 SQLite 开发
- **WHEN** 运行SQLite和memory缓存
- **THEN** 明确为单进程开发，生产基础条件未满足

#### Scenario: 持久化单实例
- **WHEN** 使用SQLite文件与Redis
- **THEN** 表示满足单实例基础条件及其限制，不提示必须更换外部数据库，也不声称已通过完整生产部署验收

### Requirement: 管理员配置内置凭据 Connection Policy

系统 SHALL 在 Auth Console 以 Provider-specific 表单展示 `username-password` Connection Policy，
让管理员配置允许的登录标识、注册开关、密码长度和可用验证/恢复能力。界面 SHALL 显示平台不可
调整的安全底线；不得接受自由 JSON、密码哈希参数、速率限制关闭开关或凭据明文。

#### Scenario: 管理员启用 email 与 username 登录
- **WHEN** 管理员在 Auth Console 为 `username-password` Connection 启用 email 和 username 标识并保存合法 Policy
- **THEN** Connection 更新后，绑定 Realm 的公开登录方式描述反映该表单规则，Secret 和哈希参数均不显示

#### Scenario: 管理员尝试不安全配置
- **WHEN** 管理员在控制台输入低于平台下限的密码长度或请求关闭反暴力破解保护
- **THEN** 界面给出明确校验错误且后端不保存该 Policy

### Requirement: 实例方式与发布状态可管理

管理台 SHALL 按实例展示方法目录、已部署支持情况、上游开关、本地开关、检查结果、Realm 发布及一条准确不可用原因；SHALL 支持刷新/检查/选择导入/独立启停和项目排序。敏感值 SHALL write-only。

#### Scenario: 两个 Google 同时发布
- **WHEN** 管理员分别开放 Auth0/Supabase 的准确 Google 路径
- **THEN** 后台保留两条可管理记录，公开配置/默认 UI 展示全部有效路径

#### Scenario: 上游未知
- **WHEN** 管理读取缺权限或过期
- **THEN** 显示 unknown/stale/观察范围，不将其显示为已关闭或已验证

#### Scenario: 编辑凭据
- **WHEN** 管理员读取或编辑实例凭据配置
- **THEN** 只能写入/轮换，不能读取既有明文

### Requirement: 统一认证来源配置流程

后台 SHALL 通过认证来源、项目登录两个主要入口完成配置。来源接入 SHALL 加载部署登记的供应商插件界面，按插件返回的必要字段和诊断动作引导；稳定技术 key 自动生成。首期 SHALL 不要求管理授权，也不提供上游 Google 应用编辑或自动创建 Key 的默认流程。登录方式 SHALL 复用来源配置并独立验证、启停和发布到多个项目；SHALL 提供可操作失败原因和检查记录。显示名称变化 SHALL NOT 改变 Runtime 指纹或账号归属。

#### Scenario: 来源保存后继续发布
- **WHEN** 管理员保存一个来源并选择稍后发布
- **THEN** 来源已保存且可以继续编辑，项目没有被自动发布

#### Scenario: 复用登录方式
- **WHEN** 管理员把已验证方式发布到第二个项目
- **THEN** 使用同一 Connection 和共用凭据，不要求重新导入或重复填写 Secret

#### Scenario: 修改展示名称
- **WHEN** 管理员修改来源或项目登录按钮名称
- **THEN** 稳定 key、身份映射和已验证 Runtime 指纹保持原有意义

#### Scenario: 外部供应商配置
- **WHEN** 管理员点击插件提供的供应商后台入口
- **THEN** 打开当前实例的受控官方地址，不携带 Token/Secret；返回后需重新检查，导航不改变认证就绪或发布状态

### Requirement: 供应商来源删除入口

后台 SHALL 在供应商来源详情提供带确认的删除入口，说明本地删除范围；成功后刷新列表并选择剩余来源，依赖或权限导致失败时 SHALL 展示实际原因。系统 SHALL NOT 自动猜测并删除管理员现有重复来源。

#### Scenario: 管理员确认删除
- **WHEN** 管理员确认删除当前未使用来源
- **THEN** 调用受保护的来源删除接口，成功后列表移除准确来源

#### Scenario: 删除被依赖阻止
- **WHEN** 服务端拒绝删除已有关联用户的来源
- **THEN** 后台保留来源并展示明确的依赖原因

### Requirement: 统一容器只消费插件安全结果

父应用 SHALL 通过固定供应商范围的接口加载安全检查结果和插件组件，并管理通用权限、忙状态和错误边界。插件组件通知 SHALL 仅触发服务端重读，不能直接改变试登录、身份或发布。父应用 SHALL 隔离来源切换后迟到响应，处理未保存输入；缺组件时 SHALL 显示安全摘要与外部引导，不破坏整个后台。

#### Scenario: 新插件登记
- **WHEN** 受信第三方登记检查能力和自定义组件
- **THEN** 同一容器可以接入并刷新状态，平台无需增加供应商专用页面分支

#### Scenario: 切换来源与迟到结果
- **WHEN** 原来源请求在管理员切换后返回
- **THEN** 原响应不覆盖新来源，不保存其它实例的连接或就绪状态

#### Scenario: 缺组件或组件异常
- **WHEN** 插件界面未登记或运行失败
- **THEN** 展示可解释状态和安全处理入口，其它来源和平台管控仍可使用

### Requirement: Auth UI 根据 FormSchema 渲染并支持覆盖

默认 Auth UI SHALL 根据适配器 FormSchema 渲染字段、错误、加载和 Challenge 状态。Auth UI SHALL 支持字段 renderer、布局 slot、主题和完整自定义 UI；自定义 renderer SHALL 在部署代码中注册，不得从 schema 加载远程组件。

#### Scenario: 默认邮箱密码表单
- **WHEN** SDK 返回 Supabase email/password FormSchema
- **THEN** Auth UI 显示邮箱和密码字段并按 schema 提交 values

#### Scenario: 自定义 OTP renderer
- **WHEN** 应用注册 OTPField renderer
- **THEN** Auth UI 使用应用 renderer 展示 OTP，同时保持 SDK 的 transaction 和 Session 流程不变

#### Scenario: 完整自定义 UI
- **WHEN** 应用不使用默认 Auth UI
- **THEN** 应用可以直接使用 SDK 的 schema、begin、complete 和 challenge subscription 完成认证

### Requirement: 新后台认证来源与项目发布

管理后台 SHALL 提供来源接入/配置/检查、方式导入、项目创建及绑定、展示顺序和回跳配置。凭据 SHALL 只写不回显，控制面 SHALL 保持超级管理员边界。

#### Scenario: 来源发布
- **WHEN** 超级管理员接入可运行来源并将方式发布到项目
- **THEN** 匿名项目配置出现该方式，C 端完成实际登录

#### Scenario: 普通用户拒绝
- **WHEN** 非超级管理员直达页面或控制 API
- **THEN** 返回权限拒绝，不暴露凭据或配置

### Requirement: 认证生命周期和高级治理

后台 SHALL 支持暂停/吊销、归档/恢复、身份目录及关联策略、争议审查和运行就绪查看。

#### Scenario: 停用来源
- **WHEN** 管理员停用来源并选择吊销
- **THEN** 新登录被拒且已有会话失效

#### Scenario: 归档恢复
- **WHEN** 管理员恢复已归档连接
- **THEN** 恢复为暂停，须明确启用后才能重新使用

### Requirement: 高级管理写流程可恢复
关联策略、争议审查与供应商设置 SHALL 真正保存并可重新读取。失败/超时 SHALL 保留输入并允许重试，忙时 SHALL 阻止重复写入和输入变化；供应商版本冲突 SHALL 不覆盖较新的配置。

#### Scenario: 关联策略校验
- **WHEN** 保存非法关联来源或JSON
- **THEN** 明确失败且旧策略不变，合法修改可保存回读

#### Scenario: 供应商设置冲突
- **WHEN** 管理员基于旧revision保存
- **THEN** 拒绝覆盖；重读当前设置后可再次保存
