## Purpose
为订单域提供统一、不可变、可对账的生命周期事件记录，并支持额外留痕目的地扩展、事务一致性和失败重试边界。

## Requirements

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

### Requirement: 订单服务记录首版生命周期事件

订单服务 SHALL 持久记录订单创建、付款发起、付款确认或拒绝、重复结果与履约结果。付款事件 SHALL 关联订单和付款记录，记录可核查的状态变化或失败原因。状态变化与对应的强制审计记录 SHALL 同事务提交。审计记录 SHALL 为追加写入，供应商与已接入交付的业务服务通过受控结果驱动订单服务记录事实。

#### Scenario: 模拟付款确认成功

- **WHEN** 订单服务接收并确认一次匹配的供应商付款结果
- **THEN** SHALL 写入关联订单和付款 ID 的成功事件，并与付款和订单状态一起提交。启用了业务交付的订单同时写入唯一的交接记录

#### Scenario: 付款拒绝或收到重复结果

- **WHEN** 订单服务拒绝一个绑定不符的结果，或收到一笔已确认付款的相同成功结果
- **THEN** SHALL 追加对应的失败或重复事件，付款和订单状态保持原样

#### Scenario: 强制审计写入失败

- **WHEN** 事务内无法写入状态变化对应的审计事件
- **THEN** 系统 SHALL 回滚该次状态变化，并允许从原订单和付款记录重试

#### Scenario: 查询审计记录

- **WHEN** 授权运营人员核查订单及其付款和履约过程
- **THEN** 系统 SHALL 返回可追踪的事件及关联标识，排除凭据和原始渠道载荷，且不提供修改或删除事件的操作
