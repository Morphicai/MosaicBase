# Spec Delta

## ADDED Requirements

### Requirement: 唯一方法 ID 与项目暴露

平台 SHALL 使用稳定唯一 `connectionKey` 表示可执行登录路径；上游 methodKey SHALL 只在供应商实例范围内唯一。SDK SHALL 可仅传 connectionKey 发起已发布的 redirect，不强制 Google 等名称枚举。按类型或排序选择 SHALL 保留为可选能力，明确 ID 不可用 SHALL NOT 转移到另一供应商。Realm 发布 SHALL 同时控制公开配置/API/SDK 暴露与服务端登录准入，不是凭据复制或账号创建。

#### Scenario: 同名多供应商
- **WHEN** 一个 Realm 发布两条同名方式
- **THEN** 两条 Connection 的 ID 不同且调用方可以准确选择，类型只是描述

#### Scenario: 未发布或暂停
- **WHEN** 调用方知道一条未发布或暂停路径的 ID
- **THEN** SDK 清单不暴露该路径，直接 API begin 也拒绝它，不转移凭据

#### Scenario: 新的类型
- **WHEN** 已发布方式的类型是适配器声明的新字符串
- **THEN** SDK 按 ID 发起交互，不要求 SDK 增加该字符串枚举

### Requirement: 项目管理列表与公开配置保持一致

项目登录管理表 SHALL 展示 summary 返回的全部标准可见 Connection，保留已发布、未发布和暂停的路径，不按登录方式名称枚举过滤。每条路径 SHALL 显示唯一 connectionKey、当前项目发布状态和配置检查。适配器能力目录已经表达供应商方式事实，后台不要求管理员试登录。有效按钮预览 SHALL 读取所选 Realm 的 public-config，不复制认证准入规则；失败 SHALL 显示错误。公开方法 SHALL 按 displayOrder、connectionKey 稳定排序。

#### Scenario: 适配器能力目录返回新方式
- **WHEN** Apple、Microsoft 或任意适配器类型由能力目录返回，且路径配置检查通过
- **THEN** 项目表显示对应 ID、适配器名称和图标 key，方式可以发布，不需要管理员试登录

#### Scenario: 刷新与取消发布
- **WHEN** 从来源发布后切换到项目表、刷新页面，或从项目表取消发布
- **THEN** 项目状态按服务端重读，API/SDK/后台预览/C 端同步暴露或移除，未发布路径仍保留在管理表中

#### Scenario: 项目范围与同序号
- **WHEN** 管理员切换项目或多条方式使用相同展示序号
- **THEN** 预览只呈现所选 Realm 的公开方法，忽略旧项目未完成响应；同序号按 connectionKey 排列，与默认 UI 一致

### Requirement: 操作按频率收拢并避免重复发布

认证来源方式表 SHALL 使用平台 summary Binding 显示已发布项目数量和名称；已发布方式主操作 SHALL 为“管理发布”。检查及启停/结束会话 SHALL 收拢在权限受控的次级菜单，危险操作 SHALL 明确影响范围并要求确认。接入向导 SHALL 不重复呈现方式表或要求试登录才能进入发布；上游状态不再单独重复展示。

#### Scenario: 已发布方式管理
- **WHEN** 方式已发布到一个或多个项目
- **THEN** 来源表显示已发布数量及名称，优先打开已发布项目；该项目显示已发布状态，名称及顺序未变时不允许重复提交，修改展示不重新创建/启用 Binding

#### Scenario: 暂停且已发布
- **WHEN** 来源或路径已暂停但其 Binding 仍启用
- **THEN** 发布关系继续可见，管理及取消发布仍可操作；取消只暂停对应项目的新登录并保留已有会话

#### Scenario: 次级操作与权限
- **WHEN** 管理员打开更多操作或只读用户尝试操作
- **THEN** 暂停与停用并结束会话使用不同策略，结束会话先确认范围；缺少写权限时菜单不允许执行

### Requirement: 适配器返回标准展示身份

适配器公开方法 SHALL 返回 `slug`、`name`、`icon`。slug SHALL 使用跨供应商标准值表达登录身份，允许扩展值但不得包含供应商实例名；icon SHALL 是本地注册表 key，不得是远程 URL。平台 SHALL 原样安全公开这些字段，项目 Binding 的展示名称可以覆盖 name，但不得修改 slug 的身份含义。

#### Scenario: 同一第三方跨供应商
- **WHEN** Auth0 Google 和 Supabase Google 都返回 Google 能力
- **THEN** 两条路径的 slug 都是 `google`，icon 都可解析为 Google 图标，connectionKey 仍保持不同


## ADDED Requirements

### Requirement: 平台使用通用交互调度认证

平台和 SDK SHALL 通过稳定 `connectionKey` 选择登录路径，并依据公开 `interaction` 调度流程。核心协议 SHALL 支持 `redirect`、`credential-request`、`challenge` 三类交互，不得根据供应商或 Driver 名称分支。公开响应 SHALL 不包含内部 Driver 标识、供应商 token 或密码。

#### Scenario: 精确选择跳转方式
- **WHEN** SDK 以已发布 Connection ID 调用 begin
- **THEN** 返回 redirect 授权地址，平台使用该 Connection 的内部适配器执行，不切换到其它路径

#### Scenario: 未实现的供应商方式
- **WHEN** 供应商能力目录存在方式但适配器没有执行描述
- **THEN** 管理台可以展示不可执行状态，但发布和公开 API/SDK 均拒绝该方式

#### Scenario: 交互类型保持通用
- **WHEN** 适配器返回 credential-request 或 challenge
- **THEN** SDK/UI 根据交互描述渲染输入/挑战流程，不要求增加供应商专用类型分支
