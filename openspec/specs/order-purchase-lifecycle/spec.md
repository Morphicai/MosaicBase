# order-purchase-lifecycle Specification

## Purpose
TBD - created by archiving change product-catalog-purchase-loop. Update Purpose after archive.
## Requirements
### Requirement: 创建订单使用服务端商品和价格
系统 SHALL 根据 active product code 读取商品并计算订单金额，不得信任客户端提交的金额、名称或履约配置。

#### Scenario: 使用上架商品创建待支付订单
- **WHEN** 已认证 C 端用户提交 active product code 和合法商品参数
- **THEN** 系统 SHALL 创建 pending 订单，金额等于数据库商品价格，并保存商品快照

#### Scenario: 客户端篡改金额不改变订单价格
- **WHEN** 用户提交的 amount 与商品目录价格不一致
- **THEN** 系统 SHALL 使用商品目录价格创建订单，不得按客户端金额收款或保存

#### Scenario: 使用下架或不存在商品创建订单
- **WHEN** 用户提交 inactive 或不存在的 product code
- **THEN** 系统 SHALL 拒绝创建订单，不得写入可支付订单

### Requirement: 统一发起支付
系统 SHALL 提供按订单 `providerCode` 发起支付的统一入口，调用 `PaymentProviderRegistry` 并返回统一支付凭证；支付 provider 不得直接修改订单。

#### Scenario: 使用已启用 provider 发起支付
- **WHEN** 用户对自己的 pending 订单调用支付入口，且订单 provider 已启用
- **THEN** 系统 SHALL 调用对应 provider 的 `createPayment` 并返回其统一支付凭证

#### Scenario: 不能为他人的订单发起支付
- **WHEN** 用户使用自己的身份支付不属于自己的订单
- **THEN** 系统 SHALL 返回 404 或 403，provider 不得被调用

#### Scenario: 未启用 provider 不能发起支付
- **WHEN** 订单绑定的 provider 不存在或不可用
- **THEN** 系统 SHALL 返回明确错误并保持订单状态不变

### Requirement: 支付确认驱动订单状态
系统 SHALL 只在 provider 验证通过且订单金额、用户和 provider 与订单一致时将订单从 pending 变为 paid；状态变化与对应订单事件 SHALL 在同一事务提交。

#### Scenario: 有效支付回调确认订单
- **WHEN** provider 验签通过且回调金额、用户、渠道均匹配订单
- **THEN** 系统 SHALL 将订单变为 paid，保存渠道订单号并写入 payment_verified 事件

#### Scenario: 回调金额不匹配时拒绝支付
- **WHEN** provider 回调金额与订单快照金额不一致
- **THEN** 系统 SHALL 拒绝状态变化并写入失败事件

#### Scenario: 重复成功回调不重复处理
- **WHEN** 已 paid 订单再次收到同一支付成功回调
- **THEN** 系统 SHALL 保持订单状态不变，追加 payment_duplicate 事件且不得重复履约

### Requirement: 订单生命周期事件完整留痕
系统 SHALL 使用订单系统的 `OrderEventService` 记录订单创建、发起支付、支付确认、失败、重复通知和确认收货等生命周期事件，不得依赖 provider 自己留痕。

#### Scenario: 免费订单也记录事件
- **WHEN** 免费商品创建后直接进入 paid
- **THEN** 系统 SHALL 写入带状态前后值的订单事件

#### Scenario: 支付失败也记录事件
- **WHEN** 发起支付或支付回调因 provider 不可用、验签失败或参数不匹配而失败
- **THEN** 系统 SHALL 写入失败原因可读的订单事件
