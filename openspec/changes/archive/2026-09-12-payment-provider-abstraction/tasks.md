## 1. 接口与注册表（新文件，不改动现有代码）

- [x] 1.1 新增 `interfaces/payment-provider.interface.ts`：`IPaymentProvider`
      （`getProviderCode()` / `isAvailable()` / `createPayment()` /
      `verifyCallback(rawHeaders, rawBody)` / `queryStatus()`，`refund?()` 可选）
      + `PaymentCredential`/`PaymentCallbackResult`/`PaymentQueryResult` 类型
- [x] 1.2 新增 `services/payment-provider-registry.service.ts`，形状对齐
      `ProductHandlerService`：`onModuleInit` 注册、`Map<providerCode, provider>`
      分发、`getProviders()`/`hasProvider(code)`/`getEnabledProviders()`
- [x] 1.3 确认接口与注册表独立编译通过；注册表具备明确的 provider 选择与
      不可用/重复渠道错误

## 2. Mock 收编为注册项

- [x] 2.1 `MockPaymentService` 改写为 `MockPaymentProvider implements
      IPaymentProvider`：`isAvailable()` 复用现有 `NODE_ENV=development` 判断；
      `verifyCallback` 内部解析 `rawBody` 后复用现有 HMAC 校验逻辑；
      `queryStatus` 直接读本地订单状态
- [x] 2.2 删除 `generateMockCallbackData()` / `simulatePaymentSuccess()`
      （全仓库确认零调用点）
- [x] 2.3 `OrderModule` 注册 `MockPaymentProvider` 进
      `PaymentProviderRegistry`

## 3. 订单域事件留痕

- [x] 3.1 新增 migration：`op_biz_order_event` 表——`order_no`（无法解析的回调允许为空）/
      `provider_code`（可空）/ `event_type` / `status_before`（可空）/
      `status_after`（可空）/ `success` / `reason`（失败原因，可空）/
      `payload`（json，可空）/ `create_date`；不建 `update_date`，不提供更新/
      删除方法
- [x] 3.2 新增 `interfaces/order-event-sink.interface.ts`：
      `IOrderEventSink`（`getSinkCode()` / `write(event, context?)`）
- [x] 3.3 新增 `DatabaseOrderEventSink implements IOrderEventSink`，写入
      `op_biz_order_event`；标记为强制 sink，不受任何开关配置影响
- [x] 3.4 新增 `OrderEventService`：持有强制数据库 sink 与可选 sink，只暴露
      追加记录方法；数据库 sink 同步写入并返回失败，阻止包含状态变化的事务
      提交；可选 sink 各自隔离、失败只告警不向订单流程传播
- [x] 3.5 `PaymentProviderRegistry` 不负责留痕。由 `OrderService` 在创建订单、
      支付回调/mock 支付、确认收货等生命周期点显式调用 `OrderEventService`，
      provider 实现不得依赖或直接调用 sink
- [x] 3.6 确认事件 `payload` 由订单系统按白名单生成，不包含供应商密钥、原始
      签名材料或不必要的个人信息；provider 原始响应不得直接落库
- [x] 3.7 确认订单状态变化与对应数据库事件在同一事务提交；数据库 sink 写入
      失败时回滚状态变化并返回可重试错误，不得把未留痕状态报告为成功

## 4. 改造 OrderService 走 registry

- [x] 4.1 `OrderService` 构造函数移除对 `PaymentCallbackService`/
      `DecryptService` 的直接依赖，改为依赖 `PaymentProviderRegistry` 与
      `OrderEventService`
- [x] 4.2 `handlePaymentCallback()` 改为：按订单 `payType` 从 registry 取
      provider → 调其 `verifyCallback(rawHeaders, rawBody)` → 由 `OrderService`
      记录接收/验签/状态流转结果，沿用现有的订单状态流转与
      `processOrderByProduct()` 逻辑（不变）
- [x] 4.3 `mockPayment()` 改为：从 registry 取 `mock` provider → 调用同一套
      provider/订单事件路径，删除直接操作 `orderRepository` 的特例分支
- [x] 4.4 `order.controller.ts` 的 `paymentCallback()` 改为透传原始
      `req.headers` 与原始 body（需确认 Nest 的 body parser 配置是否保留
      原始 body buffer，若未保留需为该路由单独配置）
- [x] 4.5 删除 `services/decrypt.service.ts` 及其在 `order.module.ts` 中的注册
- [x] 4.6 `createOrderWithAuth()` 的免费商品自动支付分支与
      `confirmReceipt()` 状态流转后各自补上 `OrderEventService.record()`
      调用（这两处从不经过 `PaymentProviderRegistry`，是本次纠正的核心）

## 5. payType 语义变更

- [x] 5.1 编写 migration：`op_biz_order.pay_type` 列类型
      `int → varchar(50)`（确认 dev 库该列现状全部为 `NULL`，无需数据回填）
- [x] 5.2 `create-order.dto.ts` 新增可选 `provider`/`channel` 字段
- [x] 5.3 `createOrderWithAuth()` 实现渠道选择逻辑：显式指定 → 校验已注册且
      启用；未指定 + 仅一个已启用 provider → 自动选用；未指定 + 多个已启用
      → 拒绝并报错；指定但未注册/未启用 → 拒绝并报错
- [x] 5.4 `admin-order.service.ts`/`order-payment-status.service.ts` 中
      `payType` 的读取路径确认类型变更后仍然一致（原样透传，无需改逻辑）

## 6. 测试

- [x] 6.1 迁移 `payment-callback.service.spec.ts` 的 4 个存量用例到
      `MockPaymentProvider.verifyCallback()`（有效签名/无效签名/过期时间戳/
      缺字段），确认场景覆盖不变
- [x] 6.2 `PaymentProviderRegistry` 单测：按 `providerCode` 分发正确、未知
      渠道报错、已注册但禁用的 provider 拒绝分发
- [x] 6.3 反向验证——写一个仅用于测试的假 `FakeSecondProvider`（不进生产
      代码），证明 registry 能同时挂两个 provider 并各自独立分发，之后删除
      该测试夹具，避免混入生产依赖
- [x] 6.4 `createOrderWithAuth` 渠道选择的四种场景（显式指定/仅一个启用/
      多个启用未指定/指定了不可用渠道）各写一条断言
- [x] 6.5 反向验证：故意让 `verifyCallback` 恢复接受拍平 DTO 而非
      `rawHeaders/rawBody`，确认类型检查能拦住这种回退（TS 编译期失败即可，
      不需要运行时断言）
- [x] 6.6 订单事件反向验证——成功、验签失败、重复通知、免费订单创建、确认
      收货五种场景各触发一次，并补充无订单号的无效回调，确认 `op_biz_order_event` 各留下一条对应记录且
      失败原因/状态前后值可读；再确认 `OrderEventService` 没有暴露任何更新/
      删除方法（读代码即可，不用运行时断言）
- [x] 6.7 留痕 sink 隔离反向验证——注册一个仅测试可见的
      `FakeFailingEventSink`（`write()` 恒抛错），触发一次订单事件后确认：
      (a) 数据库 sink 仍然正常写入了记录，(b) 订单处理结果不受影响；之后
      删除该测试夹具
- [x] 6.8 数据库 sink 失败反向验证——让强制数据库 sink 写入失败，确认包含
      状态变化的事务不提交、调用方收到可重试错误，不能出现只有订单状态变化
      而没有订单事件的结果

## 7. 真实环境验收

- [x] 7.1 起 `order-service`，走完整下单 → mock 支付 → 订单状态变为 `paid`
      → 管理端查询到该订单的 `payType=mock` 的真实链路（复用此前订单闭环
      验证用过的合成账号方式），并核对该链路在 `op_biz_order_event` 里
      产生了对应的留痕记录
- [x] 7.2 确认非 `development` 环境下 mock 供应商 `isAvailable()` 为
      `false`，走 mock 支付路径应被 registry 拒绝而非静默放行，且订单系统记录
      这次拒绝事件
- [x] 7.3 受本变更影响的 order-service、optimus-api、permission 与相关服务
      测试全部通过，且权限检查/基线不受影响；根仓库 `pnpm test` 仍被既有的
      `optimus-next` Jest 未配置 TypeScript transform 阻塞，该失败与本变更无关，
      已单独记录，不通过修改无关包掩盖

## 8. 收尾

- [x] 8.1 更新 `TASKS.md`/`ROADMAP.md` 记录本次交付范围与明确排除的部分
      （未接入真实供应商）
- [x] 8.2 `openspec archive` 归档本变更，规格分别并入
      `openspec/specs/payment-provider-registry/` 与
      `openspec/specs/order-event-tracing/`
