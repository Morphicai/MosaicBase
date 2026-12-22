## ADDED Requirements

### Requirement: 模拟订单只执行样例履约

模拟订单 SHALL 通过已注册的样例处理器生成测试回执。回执 SHALL 标识 Mosaic 订单号及模拟模式。模拟订单不得触发真实业务发货或权益发放。具体商品权益及其消耗和回收由应用维护。

#### Scenario: 一次性样例商品付款后完成履约

- **WHEN** 样例商品的模拟付款已确认，且订单快照绑定了可用的测试处理器
- **THEN** 处理器 SHALL 产生一条测试履约回执，管理员可按同一个 Mosaic 订单号查询，且没有真实权益变更

## MODIFIED Requirements

### Requirement: 履约 handler 可注册和分发

订单服务 SHALL 按商品快照中的 `fulfillmentKey` 将已支付订单分发给指定处理器。注册新处理器 SHALL 无需修改购买及付款流程。

#### Scenario: 商品分发到对应 handler

- **WHEN** 已支付订单的 `fulfillmentKey` 对应已注册的处理器
- **THEN** 系统 SHALL 调用该处理器并记录交付结果

#### Scenario: 未注册 handler 的订单不能成功履约

- **WHEN** 已支付订单快照指定的处理器已经不可用
- **THEN** 系统 SHALL 记录履约失败及原因，保留订单的付款状态

#### Scenario: 新增 handler 不修改订单流程

- **WHEN** 系统注册新的处理器并用其 `fulfillmentKey` 上架商品
- **THEN** 系统 SHALL 可按既有购买流程分发到该处理器

### Requirement: 履约记录可追踪且幂等

系统 SHALL 为每个订单维护唯一履约记录，记录 pending、processing、succeeded 或 failed 状态、尝试次数、错误和时间。订单服务 SHALL 将待履约记录与首次支付成功同事务提交，并在提交后才执行处理器。同一订单不得成功履约两次。

#### Scenario: 支付成功后创建履约记录

- **WHEN** 订单首次确认 paid
- **THEN** 系统 SHALL 在已支付结果提交时持久化对应的履约记录，提交后开始处理

#### Scenario: 重复回调不重复履约

- **WHEN** 同一订单重复收到成功支付结果，或对已履约订单重复执行处理
- **THEN** 系统 SHALL 保留原履约记录和回执，不得新增或重复执行成功履约，重复付款仍按订单事件规则留痕

#### Scenario: 履约失败可重试

- **WHEN** handler 返回失败或抛出异常
- **THEN** 系统 SHALL 将履约记录标记为 failed，保存可读错误，并允许授权操作员对原记录重试

#### Scenario: 付款提交后进程中断

- **WHEN** 订单已支付，但进程在样例履约完成前中断
- **THEN** 重启后 SHALL 能按原订单恢复或授权重试，且测试回执和履约成功状态同时保存
