# admin-embed-protocol Specification

## Purpose
定义管理基座加载子应用的协议。iframe/Wujie/native 只是承载方式，安全边界是 Admin Plane 和
目标服务的认证/权限 Guard。

## Requirements

### Requirement: 管理入口使用 Gateway Admin Plane

服务目录中的 scoped embed 入口 SHALL 生成 `/admin/{scope}/*` Gateway 地址，不得向浏览器返回
业务服务内部 `baseUrl`。管理页面、相对静态资源和 API SHALL 使用同一 Admin Plane；目标服务
本地静态资源挂载和 API 路由前缀 SHALL 与服务目录的 `gatewayTargets.admin.basePath` 一致。

#### Scenario: 入口加载
- **WHEN** 用户持有入口权限并打开 order 管理菜单
- **THEN** 容器 SHALL 加载 `/admin/order/`，Gateway 转发到 order target，HTML 引用的静态资源 SHALL 继续经 Gateway 可达

#### Scenario: 无入口权限
- **WHEN** 用户不持有入口权限码
- **THEN** 菜单隐藏，直达入口仍由目标服务返回 403

#### Scenario: 根路径 API 服务的 embed
- **WHEN** partner-service 的本地 API 位于根路径而静态文件位于构建产物的 admin 目录
- **THEN** `/admin/partner/` 和 `/admin/partner/dashboard` SHALL 均可用，不得要求 API 额外增加 `/admin` 本地前缀

### Requirement: 握手协议

基座与子应用 SHALL 使用版本 1 的 ready → handshake 协议。宿主 SHALL 在监听安装后发送 host-ready，使已加载的子应用可以重发 ready。身份、用户、权限、语言与主题 SHALL 只发送给登记 iframe window；双方 SHALL 校验 source 和 origin。第二/第三方子窗口的 opaque origin SHALL 仅在登记窗口匹配时被接受。

#### Scenario: origin 不匹配
- **WHEN** 收到非登记 origin 的消息
- **THEN** 消息被丢弃，不下发任何 token

#### Scenario: 握手时序竞争
- **WHEN** 子应用 ready 早于宿主监听器安装
- **THEN** host-ready 触发重发并完成握手

#### Scenario: 上下文变化
- **WHEN** 宿主切换语言或主题
- **THEN** 子应用 SDK 的上下文和订阅者收到最新值

#### Scenario: 到期前续期
- **WHEN** 子应用已连接且短期身份即将到期
- **THEN** 宿主重新检查主会话与入口权限，并只向该窗口下发新身份

### Requirement: 子应用侧 SDK

`@mosaic-base/admin-embed` SHALL 提供有超时的 init、requestToken、onTokenRefresh、getContext 和 onContextChange。SDK SHALL 拒绝非父窗口消息；身份刷新失败 SHALL 及时拒绝等待者。直接打开子应用 SHALL 超时降级且不得获得管理身份。仓库内服务交付的 UMD 资产 SHALL 同步自同一 SDK 源文件。

#### Scenario: 伪造父窗口
- **WHEN** 同源 sibling window 伪造握手或身份消息
- **THEN** SDK 忽略该消息

#### Scenario: 直接打开降级
- **WHEN** 子应用不在管理基座 iframe 中
- **THEN** init 超时拒绝且不获得主会话或嵌入身份

### Requirement: 新后台服务目录嵌入

新后台 SHALL 从目录生成授权菜单，加载同源 Gateway 管理入口并完成身份、语言和主题握手。宿主 SHALL 独立检查直达权限，不向子应用下发主会话 Cookie。

#### Scenario: 真实子应用
- **WHEN** 用户有入口及业务权限并点击目录菜单
- **THEN** 加载真实管理页并通过目标后端鉴权

#### Scenario: 无权限直达
- **WHEN** 用户直接访问未授权 serviceKey
- **THEN** 显示 403，不签发嵌入身份

#### Scenario: 伪造消息
- **WHEN** 消息 origin/source 与登记 iframe 不符
- **THEN** 忽略消息，不下发任何身份

### Requirement: 服务限定身份与第三方隔离

基座 SHALL 只向子应用下发短期服务限定身份，不下发主会话。平台管理 API 与其他服务 SHALL 拒绝该身份。第二/第三方代码 SHALL 隔离于父页面的 Cookie 与 DOM。代理 SHALL 不向子服务转发基座 Cookie，且身份失效或目录停用后拒绝请求。

#### Scenario: 重放到平台或其他服务
- **WHEN** 子应用身份被用于平台管理员 API 或不同服务
- **THEN** 请求被拒绝

#### Scenario: 第三方父页面访问
- **WHEN** 第三方 iframe 尝试读取父页面 DOM 或 Cookie
- **THEN** 浏览器隔离阻止访问

#### Scenario: 服务停用
- **WHEN** 服务停用后仍使用未到期身份
- **THEN** 自省和管理代理拒绝访问

### Requirement: 嵌入加载与身份故障有界可恢复
宿主 SHALL 对初始身份、HTML加载及刷新提供有界等待和可见错误，失败后允许重新校验身份并重试。身份不可用时 SHALL 不显示已成功送达的连接状态。宿主 SHALL 拒绝不符合登记Gateway入口的身份响应，不把内部URL或主会话传给子应用。

#### Scenario: 初始请求中断
- **WHEN** 初始身份或HTML读取失败
- **THEN** 显示错误而非永久连接中，重试成功后完成真实SDK握手与后端访问

#### Scenario: 续期失败
- **WHEN** 已连接子应用续期被拒绝
- **THEN** 显示身份故障并通知子应用SDK，重试仍经过当前权限与服务状态检查
