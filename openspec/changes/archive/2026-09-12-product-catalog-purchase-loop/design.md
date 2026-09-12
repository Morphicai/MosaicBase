## Context

当前商品数据存在三份互相不一致的形态：order-service 的商品常量、optimus-ui 的遗留商品页面、以及商品履约 handler。后台页面调用不存在的 `/admin/game/products`，order-service 实际没有商品管理 API；商品 ID 与 handler ID 也不一致。当前订单虽然可以创建并通过 Mock 变为 `paid`，但价格没有数据库事实源，历史订单没有商品快照，履约没有独立记录和幂等状态。

本变更的目标是先建立一方场景可用的商品购买闭环，再为营销活动、预约奖励和二方服务履约提供稳定的扩展边界。支付 provider、订单事件和商品履约分别负责自己的事实，不能互相隐式修改状态。

## Goals / Non-Goals

**Goals:**

- 用 `op_biz_product` 作为商品信息、价格、上下架状态和履约配置的事实来源。
- 在 order-service 管理台提供商品查询、新建、编辑、上下架能力；历史商品不物理删除。
- 下单时只接受 active 商品，价格由服务端读取；保存商品快照。
- 提供统一的 `POST /biz/order/:orderNo/pay` 发起支付入口，调用已记录的 provider。
- 保留现有 Mock provider，并让它与未来真实 provider 经过同一支付入口。
- 让支付确认、订单事件和履约记录可追踪；同一订单最多成功履约一次。
- 通过 `IProductFulfillmentHandler` + `ProductFulfillmentRegistry` 支持后续新增一方履约实现。
- 为二方/三方保留“远程履约适配器/事件订阅”的边界，但本期只实现本地内置 handler。

**Non-Goals:**

- 本期不接入微信、支付宝、Stripe 或聚合支付真实渠道。
- 本期不实现退款、取消订单、库存扣减和优惠券结算。
- 本期不允许外部服务直接写 `op_biz_order` 或 `op_biz_product`。
- 本期不实现二方/三方远程履约运行时，只保证订单事件和 handler 接口可扩展。
- 不把客户端提交的金额、商品名称或履约配置作为可信输入。

## Decisions

### 1. 商品目录归 order-service，数据库是事实源

商品属于订单域，不放进 optimus-api 平台配置。`op_biz_product` 保存稳定的 `product_code`、名称、价格、货币、状态、版本、`fulfillment_key` 和受控 metadata。商品只能下架，不能物理删除；商品代码创建后不可修改。

选择数据库而不是代码常量，是因为运营需要维护价格和状态，且新商品不应通过发布代码才能售卖。代码常量只保留为迁移/seed 输入，不参与运行时售卖判定。

### 2. 商品价格由服务端决定，订单保存快照

客户端可以传商品代码和展示金额，但服务端只使用数据库中 active 商品的价格。创建订单时把商品代码、名称、价格、货币、版本和履约 key 写入 `product_snapshot`。后续商品改价、改名、下架都不能改变历史订单的含义。

### 3. 支付 provider 只产生支付结果，OrderService 驱动状态

`PaymentProviderRegistry` 只负责按 `providerCode` 调用 provider。`OrderService` 负责把 provider 结果映射为订单状态，并在同一事务中写订单事件。支付 provider 不修改订单，不写订单事件。

创建订单与发起支付分成两个动作：创建订单生成 `pending` 订单；`/pay` 调 provider 的 `createPayment` 并返回统一 `PaymentCredential`。Mock 仍可以通过专用 development endpoint 模拟成功，但它也必须经过同一个 provider registry 和订单状态/事件路径。

### 4. 履约按 fulfillment key 分发，不按商品代码硬编码

商品代码是运营和外部订单引用的稳定标识，履约实现通过 `fulfillment_key` 绑定。多个商品可以复用一个 handler，同一个商品也可以在未来按版本切换 handler。handler 只返回结果，不直接修改订单状态。

`ProductFulfillmentRegistry` 采用现有 `ProductHandlerService` 的接口+Map+初始化注册模式。生产内置 handler 先修正为与三个 seed 商品一致的映射；没有 handler 的商品不能上架，避免支付成功后静默找不到履约实现。

### 5. 履约记录独立于订单事件

`op_biz_order_event` 记录不可变的生命周期事实；`op_biz_order_fulfillment` 记录当前履约尝试状态，允许对失败履约重试。履约表按 `order_no` 唯一，状态为 `pending/processing/succeeded/failed`，成功时间、尝试次数和最后错误可查询。

这两个表职责不同：事件表回答“发生过什么”，履约表回答“现在处理到哪里”。重复支付回调只能追加 `payment_duplicate` 事件，不能再次成功履约。

### 6. 事务与外部副作用

订单状态变化与对应数据库事件在同一事务中提交。支付确认成功后，履约在订单已落库为 `paid` 的前提下执行；履约失败不能回滚已经核实的支付，而是写入 failed 履约记录和失败事件，后续可重试。内置 handler 当前是本地演示实现；未来二方/三方远程履约必须使用幂等 order key，并通过事件/受控适配器调用，不能拿数据库写权限。

### 7. 后台菜单和权限

商品管理属于 order-service 的 embed 管理台内部模块。其接口使用 `order-service:product:read/write`；订单查询继续使用 `order-service:order:read`。同一个应用顶层入口必须支持多个可见权限的 OR 语义，因此服务目录保留原有 `permCode`，新增平台裁决字段 `permCodes`；订单或商品权限任一命中即可看到应用入口，进入 iframe 后再由应用内部决定默认页面。这样商品管理员不需要获得订单数据权限。

商品页是否在平台侧边栏显示由服务目录/menu 配置决定，不新增平台静态菜单事实源。

### 8. 二方/三方扩展边界

后续二方服务可以实现远程履约适配器，接收订单域发布的规范化事件；三方服务不直接获得订单库凭据，必须由平台部署的受控 adapter 注入服务身份并执行最小能力调用。本期只交付本地 registry、不可变订单事件和履约记录，不假装已经完成外部扩展安全运行时。

## Risks / Trade-offs

- **商品旧数据与当前常量不一致** → 首次 migration 用稳定 product code 建立 seed，并在启动/验收时检查每个 active 商品都有可用 fulfillment handler。
- **商品下架与并发下单竞争** → 创建订单事务内重新读取 active 商品并保存快照；下架只影响之后的新订单。
- **支付确认后履约失败** → 订单保持 `paid`，履约记录进入 `failed`，通过重试入口重新执行；不能把已收款订单伪装成未支付。
- **远程履约重复调用** → 以 order number 作为幂等键，远程扩展必须返回可追踪结果；本期不实现远程 adapter。
- **遗留 optimus-ui 商品页误导运营** → 不再使用它作为商品事实源，商品管理入口迁移到 order-service embed；旧页面保留清理记录，避免两个后台同时维护商品。

## Migration Plan

1. 创建 `op_biz_product`、`op_biz_order_fulfillment` 表，并为 `op_biz_order` 增加商品快照字段。
2. 把当前三个演示商品迁移为 seed，建立 product code 到 fulfillment key 的明确映射。
3. 接入 order-service 商品目录 API 和后台管理页；先验证读、建、编辑、上下架。
4. 改造下单读取数据库商品、保存服务端价格和快照；增加统一发起支付 endpoint。
5. 修正内置履约 handler 注册和履约记录幂等逻辑。
6. 运行真实开发环境闭环：商品上架 → 创建订单 → 发起 Mock 支付 → 支付成功 → 履约成功 → 管理端追踪事件/履约状态。
7. 运行负向验证：下架商品不可下单、篡改客户端金额不影响订单金额、重复回调不重复履约、无 handler 商品不可上架、履约失败可重试。
8. 完成后再为二方/三方营销活动设计远程履约和事件订阅变更。

## Open Questions

无。本期选择先完成一方内置商品和本地履约闭环，真实支付渠道及二方/三方运行时另行立项。
