## Purpose
为订单域提供可插拔、多渠道、可验证且不静默回退的支付供应商接口与注册分发能力，支持未来接入真实支付渠道和聚合支付。

## Requirements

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
