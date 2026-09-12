## ADDED Requirements

### Requirement: 支付供应商注册表
系统 SHALL 提供一个按 `providerCode` 分发的支付供应商注册表
（`PaymentProviderRegistry`），每个供应商实现同一个 `IPaymentProvider` 接口
（`getProviderCode()` / `createPayment()` / `verifyCallback()` /
`queryStatus()`，`refund()` 可选）。注册表 SHALL 在模块初始化时注册所有已配置
的供应商，不依赖运行时的动态发现。

#### Scenario: 按渠道分发到正确的供应商实现
- **WHEN** 订单的 `payType` 为已注册的 `providerCode`
- **THEN** 注册表返回对应的 `IPaymentProvider` 实例，且调用其方法时不涉及
  其他已注册供应商的代码路径

#### Scenario: 未知渠道返回明确错误
- **WHEN** 订单的 `payType` 不在注册表已注册的 `providerCode` 集合中
- **THEN** 注册表 SHALL 抛出明确指出该渠道未注册的错误，不得静默回退到任意
  默认供应商

#### Scenario: 已注册但被禁用的供应商拒绝分发
- **WHEN** 目标供应商已注册但其 `isAvailable()` 返回 `false`
  （例如 Mock 供应商在非 `development` 环境）
- **THEN** 注册表 SHALL 拒绝分发并返回明确的"供应商不可用"错误，不得执行
  该供应商的 `createPayment`/`verifyCallback`

### Requirement: Mock 支付作为受契约约束的注册项
Mock 支付 SHALL 实现 `IPaymentProvider` 接口并注册进
`PaymentProviderRegistry`，不得存在任何绕过该接口、直接修改订单状态的特例
代码路径。

#### Scenario: Mock 支付经由注册表统一入口触发
- **WHEN** 调用方请求对一笔待支付订单执行 Mock 支付
- **THEN** 系统 SHALL 通过 `PaymentProviderRegistry` 取得 `mock` 供应商实例
  并调用其接口方法完成状态流转，而不是绕开注册表直接操作订单仓储

#### Scenario: Mock 支付在非开发环境不可用
- **WHEN** 当前运行环境的 `NODE_ENV` 不等于 `development`
- **THEN** `mock` 供应商的 `isAvailable()` SHALL 返回 `false`，注册表按
  "已注册但禁用"场景处理

### Requirement: 回调验签接受原始请求材料
`IPaymentProvider.verifyCallback()` 的入参 SHALL 为原始 HTTP 请求材料
（请求头键值对与未解析的请求体字节），不得要求调用方预先将其解析为某种
拍平的字段结构。

#### Scenario: 供应商各自决定如何解析原始材料
- **WHEN** 两个不同的供应商实现分别收到同一次 HTTP 回调的原始
  `rawHeaders`/`rawBody`
- **THEN** 每个供应商 SHALL 独立完成自己的解析与验签逻辑（例如一个基于
  HMAC 校验拍平字段，另一个基于请求头签名校验并解密请求体），互不依赖对方
  的解析方式

### Requirement: 主动查询支付状态的统一入口
`IPaymentProvider` SHALL 提供 `queryStatus()` 方法，用于在不依赖回调通知的
前提下主动向供应商核实一笔订单的真实支付状态。

#### Scenario: Mock 供应商的查询直接反映本地订单状态
- **WHEN** 调用 `mock` 供应商的 `queryStatus()` 并传入一个订单
- **THEN** 返回结果 SHALL 反映该订单在本地数据库中的当前 `status`，不产生
  与本地状态不一致的结果

### Requirement: 订单可指定支付渠道
下单接口 SHALL 允许调用方指定支付渠道；订单记录的渠道字段 SHALL 存储
`providerCode`（字符串），不得沿用先前从未被写入的裸整数字段语义。

#### Scenario: 显式指定已启用的渠道
- **WHEN** 创建订单时指定的渠道对应一个已注册且已启用的供应商
- **THEN** 订单成功创建，其渠道字段记录该 `providerCode`

#### Scenario: 未指定渠道且仅有一个已启用供应商
- **WHEN** 创建订单时未指定渠道，且注册表中只有一个供应商处于启用状态
- **THEN** 系统 SHALL 自动选用该唯一已启用的供应商，订单渠道字段记录其
  `providerCode`

#### Scenario: 未指定渠道且存在多个已启用供应商
- **WHEN** 创建订单时未指定渠道，且注册表中有多个供应商处于启用状态
- **THEN** 系统 SHALL 拒绝创建订单并返回明确要求调用方显式指定渠道的错误，
  不得静默选取任意一个供应商

#### Scenario: 指定了未注册或未启用的渠道
- **WHEN** 创建订单时指定的渠道不在已注册且启用的供应商集合中
- **THEN** 系统 SHALL 拒绝创建订单并返回明确指出该渠道不可用的错误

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
