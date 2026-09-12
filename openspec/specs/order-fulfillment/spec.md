# order-fulfillment Specification

## Purpose
TBD - created by archiving change product-catalog-purchase-loop. Update Purpose after archive.
## Requirements
### Requirement: 履约 handler 可注册和分发
系统 SHALL 提供 `IProductFulfillmentHandler` 与 `ProductFulfillmentRegistry`，按商品快照中的 `fulfillment_key` 分发履约，不得按 product code 在 OrderService 中写死分支。

#### Scenario: 商品分发到对应 handler
- **WHEN** paid 订单的 fulfillment key 已注册
- **THEN** 系统 SHALL 调用对应 handler，且不执行其他 handler

#### Scenario: 未注册 handler 的订单不能成功履约
- **WHEN** paid 订单的 fulfillment key 没有注册 handler
- **THEN** 系统 SHALL 将履约标记为 failed 并记录明确原因，不得报告履约成功

#### Scenario: 新增 handler 不修改订单流程
- **WHEN** 系统注册新的履约 handler
- **THEN** 订单主流程 SHALL 无需增加 product code 分支即可使用它

### Requirement: 履约记录可追踪且幂等
系统 SHALL 为每个订单维护唯一履约记录，记录 pending、processing、succeeded 或 failed 状态、尝试次数、错误和时间；同一订单不得成功履约两次。

#### Scenario: 支付成功后创建履约记录
- **WHEN** 订单首次确认 paid
- **THEN** 系统 SHALL 创建对应的履约记录并开始处理

#### Scenario: 重复回调不重复履约
- **WHEN** 同一订单重复收到成功支付回调
- **THEN** 系统 SHALL 只追加订单事件，不得新增或重复执行成功履约

#### Scenario: 履约失败可重试
- **WHEN** handler 返回失败或抛出异常
- **THEN** 系统 SHALL 将履约记录标记为 failed，保存可读错误，并允许受控重试

### Requirement: 履约结果进入订单事实链
系统 SHALL 将履约成功或失败写入不可变订单事件；履约失败不得把已经核实的 paid 订单改回 pending。

#### Scenario: 履约成功可被管理端追踪
- **WHEN** handler 成功处理订单
- **THEN** 系统 SHALL 将履约记录标记为 succeeded，并写入履约成功事件

#### Scenario: 履约失败保留已支付状态
- **WHEN** handler 处理失败
- **THEN** 订单 SHALL 保持 paid，履约记录为 failed，并写入失败事件供后续处理
