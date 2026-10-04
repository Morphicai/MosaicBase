# client-sdk Specification

## Purpose

规定 C 端业务 SDK 的独立包、显式实例构造和数据集合访问契约，隔离页面框架与请求状态；认证由独立 Auth SDK 承担，业务接口仍服从平台授权。

## Requirements

### Requirement: SDK 抽包

C 端业务 SDK SHALL 以 `@optimus/client-sdk` 提供 http、storage 与业务能力，使用显式 `createOptimusClient(options)` 接收 API 入口、appId 和可选 HTTP 客户端。认证能力 SHALL 归属独立 `@optimus/auth-sdk`；业务包 SHALL 不保留旧 Auth 调用面或兼容委托，两包 SHALL 不依赖 React/Next/供应商 SDK。

#### Scenario: 分离后的业务消费
- **WHEN** optimus-next 的业务 SDK 调用和认证调用分别使用对应包
- **THEN** 非认证业务能力通过业务 HTTP 客户端工作，认证按平台 Auth API 查询和交接

#### Scenario: 多实例隔离
- **WHEN** 同一页面创建不同 appId 或 API 入口的业务客户端
- **THEN** 请求配置和存储前缀按实例隔离，不由业务包保存当前认证用户或决定登录跳转

#### Scenario: 依赖方向
- **WHEN** 检查两包的导出和依赖
- **THEN** Auth API 与状态订阅属于 auth-sdk，业务包保持 http/storage/business 导出且无旧 Auth 委托

### Requirement: 数据集合客户端封装

client-sdk SHALL 提供数据集合公开读写封装（list/get/create/update），
底层为 `/api/dictionary/:collection` 公开接口。

#### Scenario: 活动配置读取
- **WHEN** 子应用以集合名调用 list
- **THEN** 返回该 public_read 集合的全部行（按 sortOrder 排序）

#### Scenario: 写入受 schema 校验
- **WHEN** 向 public_write 集合提交不符合其 form schema 的行
- **THEN** 服务端返回 400 且指明字段，SDK 将错误透传
