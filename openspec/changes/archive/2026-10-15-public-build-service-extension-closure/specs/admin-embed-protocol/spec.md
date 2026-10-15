# Spec Delta

## ADDED Requirements

### Requirement: 嵌入加载与身份故障有界可恢复
宿主 SHALL 对初始身份、HTML加载及刷新提供有界等待和可见错误，失败后允许重新校验身份并重试。身份不可用时 SHALL 不显示已成功送达的连接状态。宿主 SHALL 拒绝不符合登记Gateway入口的身份响应，不把内部URL或主会话传给子应用。

#### Scenario: 初始请求中断
- **WHEN** 初始身份或HTML读取失败
- **THEN** 显示错误而非永久连接中，重试成功后完成真实SDK握手与后端访问

#### Scenario: 续期失败
- **WHEN** 已连接子应用续期被拒绝
- **THEN** 显示身份故障并通知子应用SDK，重试仍经过当前权限与服务状态检查
