# client-auth-management-mcp Specification

## Purpose
让拥有授权的操作者通过既有 Mosaic MCP 完成 C 端认证来源配置、运行时探测和登录方式发布，使供应商配置与实际登录结果均可核对。

## Requirements

### Requirement: 通用认证配置操作
MCP SHALL 通过五个通用工具提供有限范围的配置回读、来源登记、主动探测、C 端 Realm 创建和登录方式绑定操作。来源登记 SHALL 通过 `providerKind` 选择已部署适配器，沿用其配置字段和校验。首版登记与真实供应商验收使用 hosted Supabase。配置回读 SHALL 返回已保存的状态及可用字段，外部探测由显式操作发起。

#### Scenario: 添加另一种适配器
- **WHEN** 控制面开放另一个已部署适配器
- **THEN** 调用方可通过同一套工具发现其公开字段，并根据该适配器的契约操作

#### Scenario: 回读配置
- **WHEN** 调用方回读指定来源或 Realm
- **THEN** 返回来源、目标绑定及最近检查状态，过程中不发起外部供应商探测

### Requirement: 登记和探测 Supabase 认证来源
MCP SHALL 支持用 hosted Supabase 项目标识和公共客户端 Key 登记或复用来源，并回读配置状态、固定平台回调和上游方式。探测 SHALL 分开呈现上游开关、已部署支持和已有的真实登录验证结果。

#### Scenario: 同一个项目重试接入
- **WHEN** 操作者重复提交相同来源和回调，或前一次请求超时
- **THEN** 返回已存在的稳定来源标识，保留其他来源和已有发布绑定；多条来源匹配时返回候选，要求显式选择

#### Scenario: 拒绝非公共凭据
- **WHEN** 调用方提供 service role、signing secret 或不合法的项目标识
- **THEN** 拒绝登记，响应和审计均不暴露 Key

### Requirement: 明确发布到 C 端 Realm
MCP SHALL 支持创建独立 C 端 Realm，并通过同一个绑定工具启用、暂停或停用后撤销指定 Realm 下该方式的会话。启用 SHALL 复用 Admin 的发布检查。供应商方式 SHALL 使用与当前来源配置匹配的有效检查结果。内置用户名密码方式 SHALL 通过已有 `connectionKey` 发布到已绑定的 C 端 Realm。所有操作 SHALL 支持状态回读和安全重试。

#### Scenario: 探测只返回证据
- **WHEN** Supabase Probe 发现 Google 已开启
- **THEN** 返回方式状态，现有 Realm 的发布配置保持不变

#### Scenario: 隔离发布和回退
- **WHEN** 操作者把 Google 发布到指定的 C 端测试 Realm，再暂停该绑定
- **THEN** 测试 Realm 的公开配置先出现后移除该方式，既有 Realm 绑定保持原状态

#### Scenario: 发布内置用户名密码
- **WHEN** 操作者用 `connectionKey: "username-password"` 启用某个 C 端 Realm 的现有绑定
- **THEN** 复用当前密码策略，不探测外部供应商。若启用停用的全局连接会同时开放另一个 Realm 的绑定，返回冲突

#### Scenario: 部分发布失败后继续
- **WHEN** 登录方式创建成功但绑定失败，操作者对同一来源、方式和 Realm 重试
- **THEN** 复用已创建的方式并完成绑定，结果只有一个对应方式和一个目标绑定

#### Scenario: 撤销请求重放
- **WHEN** 操作者重试同一次停用并撤销请求，或绑定已经被一次后续操作修改
- **THEN** 前者返回已有结果，后者返回冲突，后续状态保持有效

#### Scenario: 运行时不可执行或检查过期
- **WHEN** 上游关闭方式、驱动不可用，或缺少当前配置的有效检查结果
- **THEN** 返回失败原因或探测指引，目标 Realm 保持原发布状态

### Requirement: 真实验收聚焦 MCP 新路径
真实供应商验收 SHALL 验证通过 MCP 新发布的 Google 方式在指定的 Supabase 测试项目和隔离 Realm 下能完成一次真实登录。已有刷新、退出和暂停行为 SHALL 沿用已记录证据与相关自动化测试，实际修改对应行为时补测。

#### Scenario: 新绑定完成真实登录并回退
- **WHEN** 操作者通过 MCP 发布 Google 登录，并从显式使用测试 Realm 的入口完成认证
- **THEN** 官方 Auth SDK 读取到目标 Realm 的可信用户，暂停测试绑定后回读确认默认 Realm 配置与验收前一致
