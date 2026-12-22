## ADDED Requirements

### Requirement: 支付查询以付款记录为单位

系统 SHALL 提供以供应商和付款 ID 为边界的统一查询入口，用于核查单笔付款。查询、直接支付和已验证的通知 SHALL 使用相同的付款状态和绑定语义。渠道结果由订单服务核实后入账，查单读取持久化的订单和付款事实。

#### Scenario: 查询一张订单的不同付款尝试

- **WHEN** 同一订单第一笔付款已失败、随后付款成功，系统分别按两个付款 ID 核查
- **THEN** 查询 SHALL 分别返回失败和成功，各结果保留自身的付款 ID 和订单绑定

#### Scenario: 统一结果可以从不同来源取得

- **WHEN** 订单服务从直接支付、受支持的已验证通知或付款查询取得同一付款结果
- **THEN** 系统 SHALL 使用同一契约核对金额、币种和引用，并遵循统一的付款确认规则

## MODIFIED Requirements

### Requirement: 支付供应商注册表

系统 SHALL 在模块初始化时注册已配置的供应商，并按 `providerCode` 分发。供应商 SHALL 使用独立契约的付款对象与结果发起付款和查询，渠道通知按供应商能力接入。供应商只负责渠道结果，订单状态及入账由订单服务负责。

#### Scenario: 按渠道分发到正确的供应商实现

- **WHEN** 订单的 `providerCode` 对应已注册的供应商
- **THEN** 注册表 SHALL 仅调用对应供应商，并传递付款 ID、应用、订单号、应付金额和币种

#### Scenario: 未知渠道返回明确错误

- **WHEN** 订单的 `providerCode` 不在已注册的渠道集合中
- **THEN** 注册表 SHALL 返回未知渠道错误，不得回退到默认供应商

#### Scenario: 已注册但被禁用的供应商拒绝分发

- **WHEN** 目标供应商已注册但不可用
- **THEN** 注册表 SHALL 拒绝分发，不得调用该供应商发起付款或查询

### Requirement: Mock 支付作为受契约约束的注册项

Mock SHALL 经注册表调用，并向统一支付确认路径返回付款结果。Mock 对同一个付款 ID SHALL 可重放相同的终态结果，模拟场景由服务端测试配置控制。Mock SHALL 在开发或隔离验收环境显式启用，正式环境始终不可用。

#### Scenario: Mock 支付经由注册表统一入口触发

- **WHEN** 买家确认自己的一笔待支付订单，且 Mock 已显式启用
- **THEN** 系统 SHALL 通过注册表发起 Mock 付款，并由统一确认逻辑核对其结果、入账和记录审计事件

#### Scenario: Mock 支付在非开发环境不可用

- **WHEN** 服务处于正式环境，或未启用 Mock 的环境
- **THEN** 注册表 SHALL 将 Mock 视为禁用，买家的付款请求不得将订单置为 paid

#### Scenario: 结果未知后重放模拟付款

- **WHEN** 同一个模拟付款已执行但确认响应丢失，订单服务用原付款 ID 重试
- **THEN** Mock SHALL 返回同一终态结果，统一确认逻辑 SHALL 至多入账一次

#### Scenario: 买家试图指定模拟结果

- **WHEN** 买家试图通过订单、付款请求字段或请求头选定 Mock 的成功或失败场景
- **THEN** 服务 SHALL 拒绝该输入或忽略非契约字段，Mock 结果 SHALL 仍由受控测试配置决定

### Requirement: 订单可指定支付渠道

下单接口 SHALL 允许在启用渠道中指定 provider，订单 SHALL 保存字符串 `providerCode`。可用供应商 SHALL 由服务端环境及应用配置约束。首期配置只支持 Mock，渠道选择不能扩大可用范围。

#### Scenario: 显式指定已启用的渠道

- **WHEN** 创建订单时指定的渠道已注册并对目标应用启用
- **THEN** 订单 SHALL 记录该 `providerCode`

#### Scenario: 未指定渠道且仅有一个已启用供应商

- **WHEN** 未指定渠道且当前应用只有一个已启用供应商
- **THEN** 系统 SHALL 选用该唯一供应商并记录其 `providerCode`

#### Scenario: 未指定渠道且存在多个已启用供应商

- **WHEN** 未指定渠道且当前应用有多个可用供应商
- **THEN** 系统 SHALL 要求明确选取渠道，不得静默选用任意供应商

#### Scenario: 指定了未注册或未启用的渠道

- **WHEN** 指定的渠道未注册或未对当前应用和环境启用
- **THEN** 系统 SHALL 拒绝发起该渠道的付款，且不得切换到其他供应商

## REMOVED Requirements

### Requirement: 回调验签接受原始请求材料

**Reason**: 首期由 Mock 直接提供付款结果，订单服务无渠道 Webhook 入口。

**Migration**: 真实渠道适配器接入时定义验签输入，验签后的结果使用独立付款契约。

### Requirement: 主动查询支付状态的统一入口

**Reason**: 首版以独立付款记录区分同一订单下的多次付款，供应商的结果对应其中一笔付款。

**Migration**: 使用本规范的「支付查询以付款记录为单位」。
