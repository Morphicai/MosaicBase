# Spec Delta

## MODIFIED Requirements

### Requirement: SDK 抽包

C 端业务 SDK SHALL 继续以 `@optimus/client-sdk` workspace 包提供 http、storage 与业务能力。
认证能力 SHALL 归属独立的 `@optimus/auth-sdk`。仓库内调用方 SHALL 直接迁入新包，
`@optimus/client-sdk` SHALL 删除旧 Auth 调用面；`@optimus/auth-sdk` SHALL NOT 依赖
`@optimus/client-sdk`、React、Next、React Native 或任何 Provider SDK。

#### Scenario: 抽包无损回归
- **WHEN** optimus-next 的业务 SDK 调用保持原样，Auth 调用方直接迁至新包
- **THEN** 非认证业务能力正常，Auth 调用按平台现行 API 工作，构建和相关回归通过

#### Scenario: 无框架耦合
- **WHEN** 检查 client-sdk 包的依赖与 import
- **THEN** 不含 next/react 特定模块，可被任意 web 项目引用

#### Scenario: 多实例隔离
- **WHEN** 同一页面创建两个不同 appId 或 API 入口的 client 实例
- **THEN** 请求配置、认证状态和路由副作用互不共享

#### Scenario: 未认证状态
- **WHEN** Auth SDK 发现平台 session 无效
- **THEN** Auth SDK 返回状态或事件，由调用应用决定登录页面与跳转方式

#### Scenario: 依赖方向
- **WHEN** 检查两个 SDK 包的 workspace 依赖与源码 import
- **THEN** 两包之间没有兼容委托依赖，auth-sdk 不依赖 client-sdk 的业务模块
