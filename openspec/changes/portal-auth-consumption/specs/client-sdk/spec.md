# Spec Delta

## MODIFIED Requirements

### Requirement: SDK 抽包

C 端 SDK（http/session/storage/business/auth）SHALL 以 @optimus/client-sdk workspace 包形式存在，
optimus-next 通过 re-export 薄壳消费。SDK SHALL 通过显式 createOptimusClient(options) 构造实例，
接收 API 入口和 app/Realm 标识，且 SHALL NOT 在 import 时读取 window、创建全局单例或强制跳转路由。

核心 SDK SHALL 不依赖 React、Next 或任一 Provider SDK。可选 bridge SHALL 接收调用方已经创建的
Provider client；SDK 不得持久化平台 token、外部 token、AppSecret、微信 session_key 或密码。
SDK SHALL 提供 Realm method discovery、credential transaction、native registration 和 Auth session
refresh 的显式 API；宿主应用决定页面、交互和跳转。

#### Scenario: 抽包无损回归
- **WHEN** optimus-next 切换为消费 @optimus/client-sdk 后执行构建与登录、刷新、首页流程
- **THEN** 全部行为与切换前一致，构建通过

#### Scenario: 无框架耦合
- **WHEN** 检查 client-sdk 包的依赖与 import
- **THEN** 不含 next/react 特定模块，可被任意 web 项目引用

#### Scenario: 多实例隔离
- **WHEN** 同一页面创建两个不同 appId 或 API 入口的 client 实例
- **THEN** 请求配置、认证状态和路由副作用互不共享

#### Scenario: 未认证状态
- **WHEN** SDK 发现平台 session 无效
- **THEN** SDK 返回状态或事件，由调用应用决定登录页面与跳转方式

#### Scenario: 公开认证方式发现
- **WHEN** 宿主调用 SDK 的 Realm method discovery
- **THEN** SDK 返回 Auth API 提供的安全 descriptor，不返回 Provider secret 或 token
