## MODIFIED Requirements

### Requirement: SDK 抽包

C 端业务 SDK SHALL 以 `@mosaic-base/client-sdk` 提供 http、storage 与业务能力，使用显式 `createOptimusClient(options)` 接收 API 入口、appId 和可选 HTTP 客户端。认证能力 SHALL 归属独立 `@mosaic-base/auth-sdk`；业务包 SHALL 不保留旧 Auth 调用面或兼容委托，两包 SHALL 不依赖 React/Next/供应商 SDK。

#### Scenario: 分离后的业务消费
- **WHEN** optimus-next 的业务 SDK 调用和认证调用分别使用对应包
- **THEN** 非认证业务能力通过业务 HTTP 客户端工作，认证按平台 Auth API 查询和交接

#### Scenario: 多实例隔离
- **WHEN** 同一页面创建不同 appId 或 API 入口的业务客户端
- **THEN** 请求配置和存储前缀按实例隔离，不由业务包保存当前认证用户或决定登录跳转

#### Scenario: 依赖方向
- **WHEN** 检查两包的导出和依赖
- **THEN** Auth API 与状态订阅属于 auth-sdk，业务包保持 http/storage/business 导出且无旧 Auth 委托
