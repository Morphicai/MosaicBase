## Purpose
为订单域提供统一、不可变、可对账的生命周期事件记录，并支持额外留痕目的地扩展、事务一致性和失败重试边界。

## Requirements

### Requirement: 订单系统负责事件留痕
订单系统 SHALL 由 `OrderEventService` 负责记录订单生命周期事件；记录责任不得
下放给 `IPaymentProvider` 实现，也不得隐藏在 `PaymentProviderRegistry` 的内部
分发逻辑中。每个 provider 可以只返回支付领域结果而完全不实现留痕，订单系统仍
SHALL 记录对应的订单创建、支付尝试、回调接收/验签结果、查询结果、重复通知、
确认收货等事件。留痕记录一旦写入 SHALL NOT 被更新或删除。

#### Scenario: provider 不记录时订单系统仍记录
- **WHEN** 一个支付 provider 只实现支付接口并且不调用任何 sink
- **THEN** `OrderService` 仍 SHALL 为该次订单生命周期操作写入订单事件记录

#### Scenario: 免费商品自动支付也留痕
- **WHEN** 创建一笔金额为零的订单，系统自动将其状态置为已支付
- **THEN** 系统 SHALL 写入一条留痕记录，即使这次状态变化完全没有调用任何
  `IPaymentProvider` 实现

#### Scenario: 确认收货也留痕
- **WHEN** 一笔已支付订单被标记为确认收货
- **THEN** 系统 SHALL 写入一条留痕记录，即使确认收货这个动作与支付供应商无关

#### Scenario: 经供应商调用成功的留痕
- **WHEN** 订单系统处理一次验签通过并成功更新订单状态的 `verifyCallback`
- **THEN** `OrderEventService` SHALL 写入一条标记为成功的记录，包含订单号、
  供应商代码、调用类型与状态变化前后的值；该记录不依赖 provider 自己调用任何
  sink

#### Scenario: 验签失败的调用同样留痕
- **WHEN** 订单系统收到一次因签名不匹配、时间戳过期或缺少必需字段而被拒绝的
  `verifyCallback`
- **THEN** `OrderEventService` SHALL 写入一条标记为失败的记录，且失败原因 SHALL
  可从该记录中读出，不得仅输出到临时日志而不落库

#### Scenario: 无法解析订单号的回调也留痕
- **WHEN** provider 在验签前无法从原始回调材料解析订单号
- **THEN** 订单系统 SHALL 仍然写入失败事件，允许 `orderNo` 为空但必须包含
  provider（如果请求已明确指定）、事件类型和失败原因

#### Scenario: 重复通知不被静默丢弃
- **WHEN** 同一笔已支付订单再次收到支付成功回调（幂等场景）
- **THEN** 订单系统 SHALL 为这次重复通知单独写入一条事件记录，不得因为订单
  状态未发生变化就跳过留痕

#### Scenario: 供应商实现与注册表本身不承担留痕职责
- **WHEN** 审查 `IPaymentProvider` 的实现代码与 `PaymentProviderRegistry` 的
  分发方法
- **THEN** 两者 SHALL NOT 包含任何写入订单事件的逻辑，留痕调用只 SHALL 出现
  在订单系统的生命周期服务中

#### Scenario: 订单状态与事实来源原子提交
- **WHEN** 订单状态发生本地变化
- **THEN** 状态变化与对应的数据库事件记录 SHALL 在同一数据库事务中提交；
  数据库事件写入失败时 SHALL 回滚状态变化并返回失败/可重试结果，不得产生
  没有事件记录的成功状态

#### Scenario: 留痕记录不可篡改
- **WHEN** 任意调用方尝试修改或删除已写入的留痕记录
- **THEN** 系统 SHALL 不提供任何更新或删除该记录的接口

### Requirement: 订单事件留痕目的地可插拔
`OrderEventService` 的写入目的地 SHALL 通过 `IOrderEventSink` 接口抽象，系统
SHALL 支持同时注册多个 sink；数据库 sink SHALL 作为强制、同步、不可禁用的基线，
其余 sink 均为可选的 best-effort。`PaymentProviderRegistry` 不负责分发或保存
订单事件。

#### Scenario: 新增一种留痕方式无需修改支付 provider
- **WHEN** 系统新注册了一个数据库之外的 `IOrderEventSink` 实现
- **THEN** `OrderEventService` 与已有支付 provider 实现 SHALL 不需要任何代码改动，
  该 sink 即可收到订单事件

#### Scenario: 可选 sink 失败不影响事实来源
- **WHEN** 某个可选 sink 在 `write()` 时抛出异常
- **THEN** 数据库 sink SHALL 仍然正常完成写入，该异常 SHALL 被捕获记录而不得
  向订单流程传播

#### Scenario: 可选 sink 失败不影响订单流程
- **WHEN** 某个非数据库 sink 的写入失败
- **THEN** 本次订单处理结果（订单状态流转、返回给调用方的结果）SHALL 不受影响；
  数据库事实来源仍然保持完整

#### Scenario: 数据库 sink 无法被禁用
- **WHEN** 系统以任意配置启动
- **THEN** 数据库 sink SHALL 始终在已注册 sink 集合中，不存在使其缺席的配置项

#### Scenario: 数据库 sink 失败阻止无留痕成功
- **WHEN** 强制数据库 sink 无法写入一条与状态变化对应的事件
- **THEN** 包含该状态变化的数据库事务 SHALL 回滚，调用方 SHALL 收到失败/可重试
  结果，而不是收到一个没有订单事件记录的成功结果
