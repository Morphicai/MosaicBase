## Why

`order-service` 现在只有一条能让订单变成"已支付"的可信路径——Mock 支付
（直接改库，绕过任何签名校验，仅 `NODE_ENV=development` 可用）。真实支付回调
`/biz/order/payment-callback` 的验签密钥从未配置过，调用即 400。这不是拆分
引入的回归——8 个业务文件与拆分前逐字节一致，这个缺口从建这个模块起就存在。

真正接入哪家支付方（微信/支付宝/聚合支付商/自定义）尚未选型，且涉及真实资金，
不能在没有明确供应商决策前就写死某一家的适配代码。但当前代码结构本身就是
障碍：`MockPaymentService` 是一条不遵循任何契约的特例分支（`mockPayment()`
直接改库，不经过 `PaymentCallbackService`），`PaymentCallbackRawParams` 是
按单一 HMAC 方案设计的拍平结构，装不下微信 v3（AEAD 解密+平台证书验签）或
支付宝（RSA2）这类需要原始 header+body 的验签材料；且全仓库没有任何主动查询
支付状态的能力——只能被动等回调，而微信支付官方文档明确要求"不能仅依赖回调
通知获取结果，需结合查询接口使用"。

本变更把"支付方式"提炼成一个供多方实现的接口 + 注册表（同构于本模块内已有的
`IProductHandler`/`ProductHandlerService` 分发范式），让 Mock 成为该接口下的
第一个真实注册项，补上目前完全缺失的主动查询能力，并让下单接口具备"选择支付
渠道"的入口（`payType` 字段现状只读不写，从未被真正使用）。真实第三方网关的
接入是另一次变更，供应商选型未定不阻塞这次的骨架搭建。

同时补上留痕能力：现在 `order` 表只有"当前状态"，每次回调直接覆盖旧字段，
一笔订单收到过几次通知、有没有验签失败的尝试、mock 支付触发过几次、有没有
免费直接放行、有没有确认收货，全部无据可查——`verifySignature()` 失败时只
写了一行 `logger.warn`，进程重启就没了，查不了也搜不出来。对账和纠纷排查
都要靠这份历史，不能靠猜。留痕的职责归属也必须放对：它要覆盖订单的全部
生命周期事件，而不能只挂在"是否调用过支付供应商"这一个偶然条件上。

## What Changes

- 新增 `IPaymentProvider` 接口：`getProviderCode()` / `createPayment()` /
  `verifyCallback(rawHeaders, rawBody)` / `queryStatus()`；`refund()` 可选
- 新增 `PaymentProviderRegistry`：按 `providerCode` 分发，注册/查询/校验启用
  状态，结构对齐 `ProductHandlerService`（`onModuleInit` 注册、`Map` 分发、
  `getHandlers()`/`hasHandler()` 同类自省方法）
- **BREAKING**：`MockPaymentService` 改造为实现 `IPaymentProvider` 的
  `MockPaymentProvider`，注册进 registry；`mockPayment()` 直接改库的特例路径
  移除，统一走 `PaymentProviderRegistry` 分发
- `PaymentCallbackService` 的签名校验能力下沉为 Mock/未来供应商各自的
  `verifyCallback()` 实现；`verifyCallback` 的输入形态从拍平 DTO 改为原始
  `rawHeaders` + `rawBody`，为后续真实网关的验签材料留出位置
- `OrderEntity.payType` 从当前从未写入的裸 `int` 改为存储 `providerCode`
  字符串；`CreateOrderWithAuthDto` 新增可选渠道字段，未指定时落到默认/唯一
  已启用的 provider
- 新增 `queryStatus()` 骨架（Mock 实现返回库内当前状态；为真实供应商的主动
  对账留出统一入口，本次不实现定时对账任务）
- 删除全仓库零调用点的死代码：`DecryptService`（构造函数注入但从未调用）、
  `MockPaymentService.generateMockCallbackData()`/`simulatePaymentSuccess()`
- 新增订单事件留痕：`op_biz_order_event` 表（追加写、不可改不可删），记录
  订单生命周期里每一次状态变化——不只是经过支付供应商的调用（`createPayment`/
  `verifyCallback`/`queryStatus`，包括验签失败、重复通知这类"失败/异常"事件），
  也包括从不触碰支付供应商的状态变化（免费商品下单即视为已支付、确认收货）。
  写入点在 `OrderService` 自己的四个状态变化点，而不是挂在
  `PaymentProviderRegistry` 的分发层——`OrderService` 有两条真实存在的路径
  （免费商品自动支付、确认收货）完全不经过任何支付供应商调用，留痕若只挂在
  支付抽象层会让这两类真实发生的订单事件完全没有记录

## Capabilities

### New Capabilities
- `payment-provider-registry`: 支付供应商的可插拔注册与分发机制——接口契约、
  registry 分发、Mock 作为第一个注册项、渠道选择入口、主动查询骨架
- `order-event-tracing`: 订单生命周期事件留痕——`OrderService` 在自己的每个
  状态变化点主动记录，覆盖经过支付供应商与不经过支付供应商的全部路径；留痕
  目的地本身可插拔（数据库 sink 强制、其余 sink 尽力而为、互相隔离）

### Modified Capabilities
（无——`order-service` 运行时行为尚未有对应的现行 spec，仍在
`extract-order-service` 变更中；本变更范围完全落在新能力内）

## Impact

- `packages/order-service/src/business/order/` 内的支付相关文件：
  `services/mock-payment.service.ts`（重写为 provider 实现）、
  `services/payment-callback.service.ts`（拆分为接口契约 + provider 各自实现）、
  `services/decrypt.service.ts`（删除）、`order.service.ts`（改为经 registry
  调用支付供应商，并在自己的四个状态变化点主动调用 `OrderEventService`
  写入留痕，不再直接依赖 `PaymentCallbackService`/`DecryptService`）、
  `order.module.ts`（provider 注册、registry 接入、`OrderEventService`/sink
  注册）
- `entities/order.entity.ts`：`payType` 列语义变更（int → providerCode 字符串），
  需要 migration
- `dto/create-order.dto.ts`：新增可选渠道字段
- 不涉及任何真实第三方网关接入、密钥申请或资金结算——供应商选型是另一次变更
