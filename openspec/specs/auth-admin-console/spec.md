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

系统 SHALL 允许系统管理员通过界面创建 write-only credential、Connection、Realm 和 binding，
并允许停用 Connection。界面 SHALL 引导管理员仅填写 Driver 对应的公开配置，敏感配置 SHALL
单独提交到 credential 写入动作。

#### Scenario: 创建 Supabase Connection
- **WHEN** 系统管理员填写固定 issuer、JWKS URL、audience，并选择已写入的 credential reference
- **THEN** 系统创建 `supabase-jwks` Connection 并允许其绑定到选定 Realm，响应不含 credential payload

### Requirement: 本地开发状态明确

系统 SHALL 在 Auth Console 明确区分本地开发与生产基础设施需求：本地 SQLite + 内存原子缓存
可以用于单进程业务验证；生产 Auth 状态 SHALL 要求共享的原子缓存与受支持的持久化数据库。

#### Scenario: 本地 SQLite 开发
- **WHEN** 未配置外部数据库且运行在非生产环境
- **THEN** 控制台将当前环境标识为 SQLite/Memory 开发模式，并提示该模式不可用于多实例部署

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

后台 SHALL 通过认证来源、项目登录两个主要入口完成配置。来源创建 SHALL 按供应商显示必要字段，运行和可选管理凭据分别保存，稳定技术 key 自动生成。登录方式 SHALL 复用来源配置并独立验证、启停和发布到多个项目；SHALL 提供可操作的中文失败原因和检查记录。显示名称变化 SHALL NOT 改变 Runtime 指纹或账号归属。

#### Scenario: 来源保存后继续发布
- **WHEN** 管理员保存一个来源并选择稍后发布
- **THEN** 来源已保存且可以继续编辑，项目没有被自动发布

#### Scenario: 复用登录方式
- **WHEN** 管理员把已验证方式发布到第二个项目
- **THEN** 使用同一 Connection 和共用凭据，不要求重新导入或重复填写 Secret

#### Scenario: 修改展示名称
- **WHEN** 管理员修改来源或项目登录按钮名称
- **THEN** 稳定 key、身份映射和已验证 Runtime 指纹保持原有意义
