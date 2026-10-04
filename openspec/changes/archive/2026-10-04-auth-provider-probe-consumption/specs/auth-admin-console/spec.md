# Spec Delta

## MODIFIED Requirements

### Requirement: 管理员可通过界面写入 Auth 配置

系统 SHALL 允许系统管理员通过插件接入界面创建 write-only credential、Connection、Realm 和 binding，并允许停用 Connection。插件 SHALL 引导管理员仅填写必要连接字段，公开与敏感配置分别保存；平台 SHALL 不直接要求填写供应商 Google 应用 Secret 或修改上游认证开关。首期缺项 SHALL 由插件提供供应商后台入口和固定回调说明。

#### Scenario: 创建 Supabase Connection
- **WHEN** 系统管理员在插件中填写项目地址及有效公共客户端 Key
- **THEN** 插件规范化连接范围并保存运行凭据，允许探测和选择方法，响应不含 credential payload，方法仍须验证后发布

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

## ADDED Requirements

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
