## Context

`order-service` 目前只有一条改单状态的可信路径——`OrderService.mockPayment()`
直接操作 `orderRepository`，不经过任何签名校验，仅在 `NODE_ENV=development`
可用。真实回调入口 `payment-callback.service.ts` 是一个通用 HMAC-SHA256
验签器，按拍平字段（`orderNo/uid/amount/payTime/timestamp`）设计，`.env` 里
`PAYMENT_CALLBACK_SIGN_KEY` 从未配置，调用即 400 ——拆分前后一致，不是这次
改坏的。全仓库没有任何主动查询支付状态的能力；`DecryptService` 被注入但零
调用点；`OrderEntity.payType` 从建库起只被读取、从未被写入。

同一个模块内已有一个可复用的分发范式——`IProductHandler` /
`ProductHandlerService`：接口 + 各实现 `@Injectable` + `onModuleInit` 注册进
`Map<key, impl>` + 按 key 分发 + `getHandlers()`/`hasHandler()` 自省。本设计
沿用这个形状，不引入第三种风格。

外部依据：微信支付合作伙伴文档明确要求"商户系统不能仅依赖回调通知获取结果，
需结合查询接口使用"；2026 年的实践建议是"薄封装，把官方 SDK 留在边缘，只在
服务端映射进自己的支付域模型"，警惕过早搭建覆盖假想供应商的万能抽象。

## Goals / Non-Goals

**Goals:**
- 定义 `IPaymentProvider` 接口 + `PaymentProviderRegistry`，形状对齐
  `IProductHandler`/`ProductHandlerService`
- 把 `MockPaymentService` 改造成实现该接口的 `MockPaymentProvider`，注册进
  registry，删除绕过契约的特例分支
- `verifyCallback` 接受原始 `rawHeaders`+`rawBody`，不再假设拍平 DTO——这是
  唯一能同时装下微信 v3（AEAD 解密+平台证书）与支付宝（RSA2 排序串）验签
  材料的形态，即使本次不实现这两者
- 补齐 `queryStatus()` 接口位（Mock 实现直接读库返回当前状态），为后续真实
  供应商的主动对账留统一入口
- 让 `payType` 变成可写字段，`createOrderWithAuth` 能接受渠道选择，registry
  校验该渠道是否已注册且启用
- 清理零调用点死代码：`DecryptService`、
  `MockPaymentService.generateMockCallbackData()`/`simulatePaymentSuccess()`
- 订单域事件留痕：`OrderService` 负责产生订单生命周期事件，写入
  `op_biz_order_event`；事件目的地通过 `IOrderEventSink` 可插拔，但数据库
  sink 是订单系统的强制基线

**Non-Goals:**
- 不接入任何真实第三方网关（微信/支付宝/聚合支付商）——供应商选型是另一次
  变更，本次交付时 registry 里只有 `mock` 一个 provider
- 不做定时对账任务（`queryStatus` 有骨架，但主动轮询调度不在本次范围）
- 不做退款——`refund()` 在接口里是可选方法，无实现
- 不改变订单状态机（`pending/paid/confirmed` 三态不变）
- 不迁移密钥/资金结算配置
- 不实现数据库之外的任何留痕 sink（Webhook/消息队列/外部审计系统等）——
  本次只交付 sink 分发机制本身 + 一个强制的数据库 sink 实现

## Decisions

**1. Registry 而非单一活跃 provider（对照 `StorageFactory` 的另一种范式）**

`StorageFactory` 是"读一次 env，全程一个实例"，适合同一时刻只用一种后端的
场景。支付必须能让多种方式同时在线（用户结账时自己选），所以选
`ProductHandlerService` 那种"接口+Map+按 key 分发"的注册表范式，不是
`StorageFactory` 的单例工厂范式。两种范式项目里都有先例，这次选哪个是有
依据的判断，不是随意.

**2. `verifyCallback` 吃原始请求材料，不吃拍平 DTO**

现在的 `PaymentCallbackRawParams` 是为单一 HMAC 方案设计的。微信 v3 需要
header 里的平台签名+时间戳+nonce+原始 body（AEAD_AES_256_GCM 解密），支付宝
需要对排序后的参数串做 RSA2 验签——都不是"几个拍平字段"能表达的。接口签名
定为：

```ts
verifyCallback(rawHeaders: Record<string, string>, rawBody: Buffer): Promise<PaymentCallbackResult>
```

Mock 的实现可以自己选择怎么解析这两个参数（比如直接把 `rawBody` JSON.parse
再复用现有的 HMAC 校验逻辑），但接口本身必须能装下更严格的供应商。

**3. Mock 收编为 registry 里的第一个真实实现，不是"以后再替换的占位符"**

`mockPayment()` 现在直接改库，绕开 `PaymentCallbackService` 整条链路——这是
一条特例分支，不是"provider 的一种"。改造后 `MockPaymentProvider` 和未来的
`WechatProvider`/`AlipayProvider` 走同一条 `PaymentProviderRegistry.dispatch()`
路径，`NODE_ENV=development` 门禁下沉到 provider 自己的
`isAvailable()`——这条判断逻辑本来就在 `MockPaymentService` 里，原样保留。

**4. `payType` 语义从裸 `int` 改为 `providerCode` 字符串**

现状是 `int` 类型、从未写入。改成存字符串（如 `"mock"`）而非枚举数字，原因
和权限码同一个判断——枚举数字要求提前穷举所有供应商，字符串让 registry 自己
决定"合法值集合"是什么，新增供应商时不用改这一列的定义。

**5. `DecryptService` 直接删除，不是"标记为过时"**

零调用点，且这次改造要精简 `OrderService` 的构造函数依赖。留着一个从没被
调用过的解密能力不会帮到任何真实场景——它假设的是"客户端加密参数传上来"，
而现有的下单流程完全没有走这条路。真要恢复类似能力，等有真实供应商要求这种
参数形态时再加，不是现在保留一个猜测性的接口。

**6. 订单系统负责留痕，而不是支付 provider**

支付 provider 是外部渠道的适配器，只负责创建支付凭证、验签、查询支付状态并
返回规范化结果。它不负责写订单事件，也不能决定哪些订单事件需要留痕。

`OrderService` 才是订单生命周期的事实来源。它必须在自己的业务边界上记录：

- 创建订单：包括免费商品直接进入 `paid` 与普通商品进入 `pending`
- 发起支付/收到回调/主动查询：包括 provider 不返回结果、验签失败、订单不存在、
  重复通知等失败或异常尝试
- 本地状态变化：例如 `pending -> paid`、`paid -> confirmed`
- 未来新增的人工改单或退款等订单状态变化

因此即使 provider 实现完全不写日志，订单系统仍然会记录一次调用及其结果。`PaymentProviderRegistry`
只负责按 `providerCode` 选择并调用 provider，不承担留痕副作用。

**6.1 留痕目的地可插拔——`OrderEventService` 是订单系统内部的 sink 分发器**

定义 `IOrderEventSink`（`getSinkCode()` / `write(event)`），由
`OrderEventService.record()` 负责把订单事件发送给已注册的 sink。provider 不持有
sink，也不依赖 sink；新增一个留痕目的地不需要修改 provider 或订单业务逻辑。

两类 sink 的可靠性规则不同：

- **数据库 sink 是强制、同步、不可禁用的事实来源**：它用于对账和追责，不能因为
  provider 没有留痕能力或配置被关闭而消失
- **本地状态变化与数据库事件在同一事务中提交**：数据库事件写失败时回滚状态变化，
  向调用方返回失败/可重试结果，不允许出现“订单已变为 `paid` 但事件表没有记录”
- **其他 sink 是 best-effort**：每个可选 sink 独立捕获异常；它失败不影响数据库
  sink、订单状态或支付流程，只记录告警并等待补偿

对于 provider 已经在系统外产生副作用、但本地事件事务提交失败的情况，订单不能被
伪造为成功；后续由 `queryStatus()` 或对账流程收敛为已知状态。

表为 `op_biz_order_event`，只允许追加写入，不提供 update/delete。字段至少包括：
`orderNo`（无法在验签前解析时允许为空）/ `eventType`（`order_created` / `payment_requested` /
`payment_callback_received` / `payment_verified` / `payment_rejected` /
`payment_duplicate` / `order_confirmed` 等）/ `providerCode`（可空）/
`statusBefore` / `statusAfter`（状态变化时填写）/ `success` / `reason` /
`payload` / `createDate`。`payload` 由订单系统按白名单生成，不保存 provider 私钥、
原始签名材料或不必要的个人信息。

**7. `refund()` 设为接口里的可选方法**

已确认代码库现有的三个订单状态（`pending/paid/confirmed`）里没有“已退款”，
`OrderStatus` 枚举不变。`refund?()` 存在于接口是为了让未来的 provider 能实现它，
但本次不新增退款状态机、不新增退款接口，调用方目前不会调用它。

## Risks / Trade-offs

- **[风险] `payType` 列类型变更需要 migration，且现有数据全部为 `NULL`。**
  → 迁移是纯粹的类型收紧（`int -> varchar`），无存量非空数据需要转换；
  migration 只需改列定义，不需要数据回填脚本

- **[风险] 删除 `mockPayment()` 直接改库的路径，可能与现有
  `payment-callback.service.spec.ts` 的假设冲突。**
  → 现有 4 个测试用例（有效签名/无效签名/过期时间戳/缺字段）测的是
  `PaymentCallbackService.processCallback()` 本身，这次会重写为
  `MockPaymentProvider.verifyCallback()`，测试同步迁移，覆盖的场景不变

- **[风险] 接口一旦定型，第一个真实供应商接入时如果发现签名遗漏了某个必需
  参数（比如需要访问原始 TCP 连接信息），要改接口是 BREAKING。**
  → 这是刻意接受的风险，不是疏漏：选 `rawHeaders+rawBody` 这个足够底层的形态，
  是为了把返工概率降到最低，但不追求“绝对不会返工”

- **[Trade-off] Registry 现在只有一个 provider（mock），可插拔能力不能用第二个
  真实供应商验证。**
  → 用仅测试可见的 `FakeSecondProvider` 证明多 provider 分发与错误隔离，不把
  假实现混入生产代码

- **[风险] 订单事件 `payload` 如果不加限制，未来某个 provider 可能把不必要的
  敏感数据或原始签名材料写进事实来源。**
  → payload 由订单系统按白名单生成，provider 原始响应不得直接落库；具体真实
  provider 接入时仍需逐字段复核

- **[决策] 数据库事件写入失败不能被当作普通可选 sink 失败。**
  → 数据库 sink 是强制事实来源；包含状态变化的本地事务必须与事件记录一起提交，
  写入失败则回滚并返回可重试错误。可选 sink 才是 best-effort，不影响订单流程。
  provider 已在外部产生副作用但本地事务失败时，订单保持待核对/可重试状态，
  后续用主动查询或对账收敛。

- **[Trade-off] Sink 分发本身只有一个真实实现（数据库）。**
  → 用一个测试专用的失败 sink 验证可选 sink 不影响数据库事实来源；另用数据库
  sink 失败测试验证状态变化不会无留痕提交。

## Migration Plan

1. 新增 `IPaymentProvider` 接口与 `PaymentProviderRegistry`（新文件，不改动
   现有代码，先证明可编译）
2. `MockPaymentService` 重写为 `MockPaymentProvider implements IPaymentProvider`；
   删除 `generateMockCallbackData()`/`simulatePaymentSuccess()`
3. 新增 `op_biz_order_event` migration、`IOrderEventSink`、数据库 sink 与
   `OrderEventService`（只提供追加写入），不把留痕接入 provider registry 的
   内部分发
4. `OrderService` 改为依赖 `PaymentProviderRegistry` 与 `OrderEventService`，在
   创建订单、支付回调/mock 支付、确认收货等生命周期点记录事件；状态变化与
   数据库事件在同一事务内提交
5. `order.entity.ts` 的 `payType` 列类型 migration（`int -> varchar(50)`）
6. `create-order.dto.ts` 新增可选渠道字段；未指定时选 registry 里唯一已启用的
   provider，多于一个已启用 provider 且未指定时报错而非静默兜底
7. 迁移并扩展测试：4 个存量用例迁到 `MockPaymentProvider`，新增 registry 分发、
   订单域事件写入、未知 provider、多 provider、数据库事务失败场景
8. 删除 `decrypt.service.ts`

## Open Questions

- 未指定渠道时的默认行为——“唯一已启用 provider 自动选中” vs “必须显式传
  provider”。倾向前者（开发环境零配置可跑），生产环境等真实接入第二个 provider
  时再重新评估是否需要强制显式选择
- `queryStatus()` 的调用时机（下单页轮询时顺带触发 / 只在对账任务里用）不在
  本次范围内定，留给“接入第一个真实 provider”那次变更决定
- 真实 provider 产生外部副作用但本地事件事务失败时的补偿策略（立即重试、进入
  待核对队列或人工对账）留给真实供应商接入变更；本次先保证本地不伪造成功
