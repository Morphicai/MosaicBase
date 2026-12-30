# shell-sdk-composition Specification

## Purpose
定义 Shell 按能力 ID 组合 SDK 的入口和生命周期，以及 Node 宿主向 Browser 交接同一注册表修订的规则。发布和回退由全局注册表处理，业务请求继续由各自上下文和授权约束。

## Requirements

### Requirement: Shell提供稳定MF运行入口
Shell SHALL 提供独立 MF 运行入口及最小宿主。启动适配器 SHALL 从统一目录找到保留的运行时能力；业务通过稳定能力 ID 取得生效 SDK。新增或发布能力不要求创建应用映射、增加 Shell 运行时命名导出或重建 Shell。

#### Scenario: 新增SDK
- **WHEN** 授权操作者启用一个已验证的扩展能力，消费者显式请求它
- **THEN** 消费者采用新快照后可按独立能力 ID 加载，无需后台逐应用接线

### Requirement: 基础上下文与初始化明确
Shell SHALL 按宿主的显式调用和适配器配置建立 HTTP、存储及应用上下文；目录中存在的未使用能力不得被自动初始化。读取启动目录不依赖待加载的 HTTP SDK。应用身份、登录域、存储分区和用户凭据留在宿主或请求内。

#### Scenario: 替换基础http
- **WHEN** 可信平台发行启用了相容的 `platform.http`，宿主启动并请求依赖 HTTP 的 SDK
- **THEN** 启动读取不依赖该 HTTP SDK；随后成功提供该发布对应的 HTTP 实例和宿主上下文

#### Scenario: 无Auth组合
- **WHEN** 应用只消费公开内容能力和所需基础模块，目录也包含 Auth
- **THEN** 内容可用，而宿主没有自动初始化 Auth 或发起会话续期

### Requirement: 基础storage与请求范围隔离
storage SHALL 正确保留0/false/空串、TTL和限定范围清理并反馈失败；公共偏好与用户缓存显式区分，用户缓存增加用户分区。SSR不假定可读browser存储。用户SDK SHALL 按请求创建，凭据不进入模块全局单例。

#### Scenario: 双应用与用户
- **WHEN** 两个应用/用户消费同一MF实现
- **THEN** 请求身份不串用，清理某应用存储不影响另一个应用

### Requirement: SSR传递本次公开配置
SSR SHALL 向浏览器传递与本次 Node 选择同一全局修订的安全 Browser 投影或其不可变引用及首屏状态，不序列化 Node 地址、密钥、原始头或用户 Cookie。同一文档的水合、稍后按需启动的 Auth 或语言交互 SHALL 使用这个修订，不采用当前更晚的全局发布。

#### Scenario: 水合启动
- **WHEN** 服务端已用一个快照完成 SSR，管理员随后启用新发布
- **THEN** 该页面首次水合及随后打开的登录弹窗仍使用 SSR 同批公开投影；更新按宿主刷新或重启规则生效

### Requirement: 框架接入隐藏重复加载步骤
React宿主适配 SHALL 允许入口预加载页面所需能力并统一展示等待、错误和显式重试；就绪子组件 SHALL 通过同步Hook取得同一Shell实例。适配器/类型可正常import，领域SDK实现仍经MF交付；未预加载的能力 SHALL 明确报错。

#### Scenario: 组件消费与失败
- **WHEN** 页面入口预加载词条SDK成功或失败
- **THEN** 成功后组件无需重复管理MF加载；失败时展示错误且可显式重试，不暗中使用本地实现

#### Scenario: 类型与新增能力
- **WHEN** 开发者正常导入接入工具和契约，并为业务新能力增加类型声明
- **THEN** 能力名称/方法可被类型检查，组件无需手写MF地址；新增类型不要求Shell增加领域命名导出或运行时兼容校验

### Requirement: 保存与宿主生效时机明确
纯 Browser 应用在新文档启动或显式重启时取得当前公开快照。Node SHALL 在宿主启动或首次初始化时取得并固定一个快照，按请求建立用户 SDK，不混入新修订。SSR 客户端持续使用同批公开投影；整页双端升级在重启 Node 宿主后通过新文档采用。

#### Scenario: 已运行Node宿主遇到配置保存
- **WHEN** 维护者启用或回退某个发行版本而 Node 宿主继续运行
- **THEN** 后续 SSR 和同页首次水合仍使用宿主原有快照；重启才采用当前全局快照，后台不报告热更新

### Requirement: Shell 统一页面导航

Shell SHALL 在 Browser 和 Node 提供可通过 MF 加载的 platform.navigation 能力，暴露异步 href、hrefs 和 go。全站逻辑路径默认跨应用解析，local 路径相对于当前应用入口。默认链接组件 SHALL 使用同一能力输出真实 href。平台 SHALL 支持批量解析与请求内去重，禁止通过全局点击拦截改写普通链接。

#### Scenario: 首页与当前应用

- **WHEN** Shop 挂载在 store.example.com/mall
- **THEN** 全站 / 指向部署主站，local / 指向当前商店根，local /orders 指向该挂载下的订单。缺少可靠上下文或目标被截获时不生成 local 地址。

#### Scenario: 第三方与服务端使用

- **WHEN** 外部应用通过 Shell 取得导航 SDK，或服务端批量生成链接
- **THEN** 结果与 Core 同源并按输入顺序返回。不可达项为 null，浏览器 go 仅对可达目标执行导航。Node 不执行跳转。请求失败不得把逻辑路径直接当作当前域 href。

#### Scenario: 普通页面与协议边界

- **WHEN** 使用已解析菜单、普通外链、认证、支付回调或写请求
- **THEN** 保留原协议语义，不将这些地址送入公开链接解析器。
