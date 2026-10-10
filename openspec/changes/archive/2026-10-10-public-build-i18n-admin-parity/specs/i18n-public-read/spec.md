## ADDED Requirements

### Requirement: SDK 缓存与 C 端示例

业务 SDK SHALL 提供 namespace/locale 隔离的有期限缓存、清缓存入口和响应校验。Portal SHALL 使用 SDK 展示少量后台词条并提供 API、键约定、缓存及回退的文档页。

#### Scenario: 文案更新
- **WHEN** 后台更新词条，SDK 缓存到期或清除
- **THEN** 下一次读取和对应 C 端位置显示新值

#### Scenario: 并发语言
- **WHEN** 同时读取中文和英文
- **THEN** 文案不串语言，失败时应用内置文案仍可使用
