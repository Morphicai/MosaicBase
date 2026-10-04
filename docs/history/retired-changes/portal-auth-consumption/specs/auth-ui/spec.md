# Spec Delta

## ADDED Requirements

### Requirement: Auth UI 只依赖 Auth SDK

系统 SHALL 提供 React `@optimus/auth-ui`，依赖 `@optimus/auth-sdk` 并以 React 为 peer
dependency。它 SHALL 提供 `AuthProvider`、`AuthPanel` 和 `useAuth`；调用方可传入 SDK
实例，或用 API 入口与 Realm 标识让 UI 创建实例。项目只安装 Auth UI 即可使用快速接入；
需要完全自定义时可直接使用 Auth SDK。Auth UI SHALL NOT 依赖 Next 或后台 Provider Driver。

#### Scenario: 仅安装 Auth UI
- **WHEN** C 端 React 项目配置 `apiBaseUrl` 和 `realmKey` 并挂载 `AuthPanel`
- **THEN** UI 通过 Auth SDK 获取真实公开配置并展示可用的登录方式，无需项目复制请求代码

### Requirement: 登录 UI 由公开配置驱动

Auth UI SHALL 只展示 Realm 公开配置中已启用且就绪的方式。首批展示 Google 按钮与
内置密码表单，并按公开 Policy 决定 identifier 字段和是否开放注册。配置失败、无可用方式、
登录失败和会话失效 SHALL 有可恢复状态。邮箱验证码入口 SHALL 仅在真实邮件发送与验证能力
接入并被公开配置声明时展示。

#### Scenario: Google Connection 被停用
- **WHEN** 管理员停用或解绑 Google Connection 后用户重新打开登录界面
- **THEN** Google 按钮消失；旧页面仍尝试 begin 时后台拒绝请求

#### Scenario: 密码 Policy 收紧
- **WHEN** 当前 Realm 的密码方式只允许邮箱标识且关闭注册
- **THEN** Auth UI 只展示邮箱和密码字段，不展示注册入口

### Requirement: SSR 初始快照与宿主导航

Auth UI SHALL 接受由服务端验证得到的 `initialState` 和公开 `initialConfig`，保证
服务端 HTML 与 hydration 首次渲染一致；浏览器接管后通过 SDK 订阅和重新核实状态。
受保护数据的授权 SHALL 由服务端 API／页面自行验证。登录完成后的业务路由跳转由宿主决定。

#### Scenario: 已登录用户首屏
- **WHEN** 服务端传入有效用户快照且浏览器加载登录状态组件
- **THEN** 首份 HTML 与 hydration 首次渲染均显示相同用户状态，之后的后台核实可更新它
