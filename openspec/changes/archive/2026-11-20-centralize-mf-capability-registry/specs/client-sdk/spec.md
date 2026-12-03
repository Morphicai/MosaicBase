# Spec Delta

## MODIFIED Requirements

### Requirement: SDK 抽包
平台业务 SDK SHALL 保持独立领域契约，通过 Shell 按能力 ID 和当前运行端从全局目录获得生效实现。HTTP 和存储依赖由宿主按契约提供，使用业务 SDK 不强制初始化 Auth。内部 workspace 包可组织源码、类型及构建，不对外另设运行实现或静默回退。能力实现 SHALL 不依赖 React/Next 页面或读取其他请求身份。

#### Scenario: 分离后的业务消费
- **WHEN** 应用分别请求业务与认证能力
- **THEN** Shell 按全局能力 ID 加载各自的生效 MF；非认证业务用注入的 HTTP 工作，Auth 按平台协议查询和交接，无需应用映射

#### Scenario: 多实例隔离
- **WHEN** 同一页面或服务端存在不同应用/请求客户端
- **THEN** 请求配置、身份与 storage 范围按实例隔离，模块不保存全局当前用户或决定业务登录跳转

#### Scenario: 依赖方向
- **WHEN** 检查产物与消费入口
- **THEN** 实现代码由 MF 交付，领域 SDK 消费宿主契约，不将另一份默认 Auth、HTTP 或存储实现暗中打包到业务入口
