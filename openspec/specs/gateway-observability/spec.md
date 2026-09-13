## Purpose
定义 Gateway、目标服务和跨服务调用的 requestId、traceparent、错误响应和日志边界。

## Requirements

### Requirement: 请求具备统一关联标识

Gateway SHALL 为每个请求生成或校验 `requestId`，并传递 W3C `traceparent` 或等价的 trace context。跨 Gateway、目标服务和服务间调用的日志 SHALL 能通过关联标识串联。

#### Scenario: 跨服务请求可追踪
- **WHEN** C 端请求经过 Gateway 调用 marketing-service，marketing-service 再调用 points-service
- **THEN** 三段访问日志 SHALL 能通过同一 request/trace 关联到一次业务请求

### Requirement: 错误响应统一且不泄露内部信息

Gateway 和业务服务 SHALL 返回统一错误结构，至少包含错误码、可读消息和 requestId。对外响应 SHALL NOT 暴露 token、密码、数据库地址、堆栈或内部服务凭据。

#### Scenario: 上游失败
- **WHEN** 目标服务超时或返回 5xx
- **THEN** Gateway SHALL 返回统一错误结构和 requestId，内部日志保留可诊断信息

### Requirement: 访问日志与业务审计分离

系统 SHALL 区分 Gateway access log、安全审计、业务事件和 metrics。Gateway access log 记录路由、身份类型、状态和耗时；订单、积分、奖励等业务事实由所属服务写入业务事件或账务流水。

#### Scenario: 积分发放可追踪
- **WHEN** marketing-service 请求 points-service 发放奖励
- **THEN** 系统 SHALL 能追踪调用方、rewardCode、beneficiary、businessId、幂等键、requestId 和最终结果

### Requirement: 敏感信息不进入默认日志

认证 token、密码、完整请求体和敏感用户字段 SHALL 默认脱敏或不记录。日志保留策略和采样策略 SHALL 不影响核心安全审计和业务账务事实。

#### Scenario: 请求失败日志
- **WHEN** 一个带有认证信息的请求失败
- **THEN** 日志 SHALL 保留 requestId、scope、状态和错误分类，但不得输出认证 token 或完整敏感请求体
