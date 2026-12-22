# Mosaic 内置 Commerce 设计

> 2026-12-16 · 本地 Mock 手动与自动支付均已验收。后续供应商按独立服务和动态 MF 能力重新设计。 [供应商服务与 MF 接入](COMMERCE_PROVIDER_MF_DESIGN.md) · [Mock 验收清单](../../openspec/changes/archive/2026-12-16-strengthen-commerce-provider-foundation/tasks.md)

当前业务基线以商品、下单、支付连接、履约和退款主规范为准。旧订单模型和回调验收作为前期拆分档案保留。统一购买流程已支持 Mock 手动、自动支付及异步核对。 [商品目录](../../openspec/specs/order-product-catalog/spec.md) · [购买流程](../../openspec/specs/order-purchase-lifecycle/spec.md) · [供应商注册](../../openspec/specs/payment-provider-registry/spec.md) · [履约](../../openspec/specs/order-fulfillment/spec.md) · [原单退款](../../openspec/specs/order-refunds/spec.md) · [拆分收尾记录](../../openspec/changes/archive/2026-12-16-extract-order-service/tasks.md#收尾记录)

Commerce 是 Mosaic 随平台交付的订单能力，运行在可独立构建镜像的 `order-service` 中。启用 Commerce 的环境可通过同一份 Mosaic 部署启动订单服务，买家、管理员和业务后端共用现有认证与 Gateway 入口。代码上先提取一个可复用的 Commerce 契约包，商品、订单、支付确认和履约接入由订单服务中的模块实现。

下单顺序沿用 Morphix 已有的积分包流程。先保存本地订单，再用订单号发起支付，最后根据已绑定的交易和支付结果确认付款。旧版独立 Paddle 服务的实践记录保存在历史变更中。 [独立 Paddle 原型记录](../../openspec/changes/archive/2026-12-16-add-commerce-paddle-payments/verification.md)

## 包、模块和部署边界

| 层 | 职责与依赖 |
| --- | --- |
| **`@mosaic-base/commerce-contract` 包** | 定义商品、订单快照、金额、支付请求与结果，以及业务核单数据。供应商适配器通过包里的接口接收值对象，使用稳定 ID 关联一次付款。包可单独构建。 |
| **`order-service` 服务** | 商品模块维护可售目录，订单模块读取商品并保存快照，支付模块保存付款记录并调用供应商，履约模块读取已支付订单并管理已启用处理器的交付记录。服务负责数据库、事务、迁移、服务鉴权和 HTTP API，依赖契约包。 |
| **Mosaic Core、Gateway 和 Admin** | Core 提供服务登记、身份和授权。Gateway 将已登记的 Commerce 路由转发到订单服务。Admin 通过有权限的 API 管理商品和查单，买家通过同一公网入口购买并查询所属订单。 |
| **业务应用** | 通过授权的服务端查单接口读取自己应用的订单及支付结果，按订单号幂等交付。Morphix 决定每个商品对应的 Token、实际发放和后续扣减。 |

```mermaid
flowchart LR
    B["买家 / Mosaic Admin / 业务后端"] --> G["Mosaic Gateway：身份、权限和路由"]
    G --> O
    subgraph S["order-service · 独立镜像"]
        O["订单 API 与订单模块"] --> C["商品目录"]
        O --> P["支付记录与付款确认"]
        P --> M["Mock 支付适配器"]
        P -->|已提交的已支付订单| F["履约接入"]
    end
    S --> D[("订单服务数据与迁移")]
    S --> K["commerce-contract · 独立包"]
```

Commerce 从空订单库初始化数据模型，业务入口统一使用 `commerce/v1`。复用 `packages/order-service` 的服务入口、manifest、鉴权和 Dockerfile。模拟购买可绑定测试处理器取得样例回执，也可由测试业务服务按游标验收交付。 [订单服务入口](../../packages/order-service/src/app.module.ts) · [镜像构建入口](../../packages/order-service/Dockerfile)

平台运维通过 Compose 叠加文件直接发布内置订单镜像。启用后由部署配置提供服务地址、Core 派生身份及 `/data` 持久卷，服务目录负责接入 Gateway。Commerce Admin 管理商品、渠道和商户连接。订单服务拥有自己的存储和迁移，Core 和业务应用通过 API 访问订单数据。下一阶段在本地 Compose 中增加独立 Mock 供应商，沿用 Commerce 的 Public、Admin 和 Internal 路由，按需为供应商收银台批准独立入口。 [Commerce Compose](../../docker-compose.commerce.yml) · [MF 方案的部署与路由](COMMERCE_PROVIDER_MF_DESIGN.md#部署与-gateway-路由)

## 核心模型

| 概念 | 职责 |
| --- | --- |
| **商品** | Mosaic 保存商品名称、购买类型、上下架状态和履约配置。一个商品可以绑定多个支付渠道。每条渠道选择本地金额和币种，或引用原供应商定价。 |
| **报价** | 表示买家确认的一次购买条件，保存买家、渠道绑定版本、费用明细、金额、币种和有效期。目录展示价格可为预估。 |
| **订单** | 买家购买一个商品时生成 Mosaic 订单号。保存所属应用、买家、商品快照、应付金额、币种和付款状态。商品改价后，已创建订单继续使用下单时的价格。 |
| **支付供应商与连接** | 适配器把供应商操作、查询和通知归一化。连接确定应用、商户、环境和启用状态。外部交易关联本地付款记录，由订单服务核实归属和资金事实。 |
| **订阅与账期** | 订阅记录长期关系和原连接。首购与每期续费各自对应一张订单。供应商决定排期并执行续费，Mosaic 查证该期交易及实际支付。 |
| **退款与履约** | 退款关联原单、原付款和渠道结果。订单服务为已确认付款和首次确认批准的退款分别提供可续读的记录，业务方依据记录决定权益发放或扣回。 |

一张订单可关联多条支付记录。每条记录保存本地支付 ID、订单号、供应商、金额、币种和状态，供应商交易引用按渠道实际需要保存。同一订单同一时间复用一条结果待确认的支付记录。确认失败后，买家可以在原单发起一次新的支付。

首期新购买流程使用 `待支付`、`已支付`。支付记录区分 `待确认`、`成功`、`失败`，供查单时说明最近一次付款结果。金额用货币最小单位保存。履约记录在付款提交后独立更新，付款确认和履约结果分别查询。

## 从商品到支付结果

```mermaid
flowchart TD
    A["管理员创建并上架商品"] --> B["买家看到商品和价格"]
    B --> C["买家选择渠道并确认服务端报价"]
    C --> D["按确认报价幂等创建订单并保存快照"]
    D --> E["买家看到待支付订单和应付金额"]
    E --> F["买家确认模拟付款"]
    F --> G["订单服务建立或复用本地支付记录"]
    G --> H["内置 Mock 返回付款结果"]
    H --> I{"付款结果与原单匹配且成功？"}
    I -->|成功| J["同一事务确认付款并将订单标记为已支付"]
    I -->|付款失败或待确认| K["订单保持待支付，记录付款结果"]
    I -->|结果不匹配| M["保留原状态，记录核对失败"]
    J --> L["买家与后台按 Mosaic 订单号查询"]
    J --> N["按待履约记录调用测试处理器"]
    J --> Q["业务后端可核实本应用的已支付订单"]
    N --> R["按订单号记录测试履约结果"]
    K --> L
    M --> L
```

- **下单**由服务端从会话确定应用和买家。订单服务核实已确认报价仍属于该买家、商品和渠道，再保存快照。相同买家用相同购买请求 ID 和报价重试时返回原单，复用请求 ID 提交不同报价会被拒绝。
- **付款**由订单服务调用 Mock。买家提交的是订单号，金额和状态由服务端确定。Mock 只在开发和隔离测试环境启用，结果明确标为模拟支付。订单查询读取持久化结果，页面刷新后可查同一笔订单。
- **确认**核对应用、订单、支付记录、供应商、金额与币种。付款成功和订单已支付写入同一事务，同时为已配置的处理器登记待履约记录。重复结果返回现有状态。结果不匹配时保留原状态并记录核对失败。

业务后端通过服务身份和应用授权，用同一订单号核实买家、商品快照、金额、币种、付款状态和支付模式。测试履约处理器只写演示回执。接入真实渠道后，Morphix 在自己的权益系统里按 Mosaic 订单号做幂等发放。履约重试使用相同订单号，履约失败后付款状态仍为已支付。首期用进程内处理器验收履约接口，真实业务可以按需将自己的处理器部署在应用后端。

## 伪代码

`getOrCreate` 表示数据库事务内按给定键获取或插入。订单使用应用、买家和购买请求 ID 作为唯一键，付款确认时锁定订单及关联的支付记录。

```text
createOrder(session, quoteId, requestId):
    buyer = requireBuyer(session)
    return transaction:
        key = (buyer.appId, buyer.id, requestId)
        order = orders.getOrCreate(key, create = () =>
            quote = quotes.requireCurrentForBuyer(buyer, quoteId)
            Order(buyer, snapshot(quote.product, quote), status = 待支付)
        )
        require order.quoteId == quoteId
        return order

pay(session, orderId):
    buyer = requireBuyer(session)
    requireMockEnabledInTestEnvironment()
    (order, payment) = transaction:
        order = orders.lockOwned(buyer, orderId)
        if order.status == 已支付:
            return (order, null)
        payment = payments.pendingFor(order.id)
                  or payments.create(order, provider = Mock)
        return (order, payment)

    if payment is null:
        return order

    provider = providers.requireEnabled(payment.provider)
    request = PaymentRequest(payment.id, order.id, order.amount, order.currency)
    result = provider.pay(request)
    return confirmPayment(payment.id, result)

confirmPayment(paymentId, result):
    return transaction:
        (order, payment) = lockOrderAndPayment(paymentId)
        if result conflicts with order, payment, or their final result:
            events.recordPaymentRejected(order.id, payment.id)
            return conflict
        if payment already has a final result:
            return order
        payment.saveResult(result)
        if result.status == 成功:
            order.markPaid(payment.id)
            events.recordPaymentVerified(order.id, payment.id)
            fulfillment.createPendingIfConfigured(order.id, order.productSnapshot)
        return order

runFulfillment(orderId):
    task = fulfillment.requirePendingOrRetryable(orderId)
    order = orders.requirePaid(task.orderId)
    handler = handlers.require(task.handlerKey)
    request = FulfillmentRequest(order.id, order.appId, order.buyerId, order.productSnapshot)
    fulfillment.runIdempotently(order.id, () => handler.deliver(request))
```

Mock 对同一个支付 ID 返回可重放的结果。如果调用中断，订单服务保留待确认的支付记录，重试时继续使用同一个支付 ID。订单级锁保证已支付订单直接返回已有结果，并限制同一订单至多有一笔待确认的付款。`createPendingIfConfigured` 在同一数据库事务里保存按订单号唯一的待履约记录。`runFulfillment` 在事务提交后执行。测试处理器将唯一回执和履约成功状态一并提交，进程中断后可以按原订单号重试。

## 固定月付订阅

首购确认同时绑定 Mosaic 订阅、供应商订阅和首个已付账期。之后每笔经核实的供应商续费交易对应自己的 Mosaic 订单，失败和成功尝试保存在同一张续费单下。后台按需同步供应商账期、排期和付款结果。已付区间来自当期核实的付款，买家可以查看订阅并申请供应商确认的期末停续。业务后端可按订单号和账期号核对履约。 [订单服务入口与核单](../../packages/order-service/README.md#fixed-period-subscriptions) · [阶段二规范和验收](../../openspec/changes/archive/2026-12-16-add-commerce-mock-subscriptions/tasks.md)

## 原单退款与业务交接

管理员从已付款的 Mock 原单提交退款金额、原因和稳定的请求 ID。订单服务按原付款币种核验可退余额，Mock 同步返回批准。买家、Admin 和业务后端可以查询同一笔退款。业务分别按游标读取已确认付款的履约记录和已批准退款，并按原订单核对。退款保存为独立记录，原付款和原履约历史仍可查。 [当前付款与退款接口](../../packages/order-service/README.md#business-delivery-and-refunds)

退款通过订单指定的供应商能力提交。Mock 支持同步批准和模拟延迟审批。申请结果未知时保留占用，运营可按原单补查。续费由受控夹具模拟并按需同步。 [供应商接入规范](../../openspec/specs/commerce-provider-integration/spec.md)

## 当前能力与后续路线

| 阶段 | 完成条件 |
| --- | --- |
| **一 · 一次性商品** | 契约包可单独构建，订单服务可独立构建镜像并随 Mosaic 启用。后台上架一个商品。买家看到价格、建单并完成模拟支付。买家与后台用同一订单号查询付款，业务后端可核实本应用订单。重试购买请求复用原单，重复付款只确认一次，模拟失败后可用原订单重试。样例处理器按订单号写一条测试履约回执。 |
| **二 · 订阅商品** | 增加周期价格、订阅和账期。首购复用阶段一的下单和支付确认，首期付款后创建订阅。用 Mock 验证一次续费、失败重试和取消续费，按订阅及账期关联续费订单。 |
| **三 · 多渠道与本地退款** | 同一商品验证两种渠道定价及订单快照。通过本地 Mock 跑通 Admin 原单退款、三端核单与业务退款游标。 |
| **已验收 · Mock 业务闭环** | 用 Mock 验证多渠道报价、同步与异步结账、原交易核单、签名通知、订阅账期和退款审批。用现有 C 端、Admin 与 Internal 验收同一订单的付款、交付和退款，并覆盖重复、超时、冲突及重启恢复。 |
| **下一步 · Mock 供应商服务与 MF** | 用现有 Mock 验证独立服务、后台登记、分端 MF 动态消费和存量交易查证。继续使用同一套店铺、Admin 与 Internal 验收付款、退款和交付。 |
| **后续 · 按供应商逐个接入** | 动态接入通过后，真实供应商先适配一次性购买和原单退款，再增加固定月付等能力。Paddle 目录、报价和独立收退款探针已有技术记录，完整 Mosaic 原单闭环仍待接入。 |

### 适配器现状

Mock 已实现供应商契约，由订单服务随 Paddle 目录适配器一起注册。订单按原连接分发报价、付款、查询、退款和订阅操作。Mock 的手动与自动模式均已通过本地验收，资金确认、订单状态、退款额度和履约交接由同一套订单服务逻辑处理。 [Mock 适配器](../../packages/order-service/src/business/commerce/mock-payment.provider.ts) · [服务装配](../../packages/order-service/src/business/commerce/commerce.module.ts) · [验收记录](../../openspec/changes/archive/2026-12-16-strengthen-commerce-provider-foundation/tasks.md#验收证据)

目前 Mock 源码仍在订单服务包内。付款恢复、收银台动作交付、交易商户标识和通知入口中仍有 Mock 专用判断，店铺也直接识别 Mock 支付动作。这些是独立供应商服务接入时需要收敛的边界。 [付款服务](../../packages/order-service/src/business/commerce/commerce-payment.service.ts) · [通知入口](../../packages/order-service/src/business/commerce/commerce-notifications.ts) · [店铺客户端](../../packages/order-service/public/storefront/storefront.js)

### 下一步计划

先以 Mock 为第一个独立供应商服务，验证批准发行后由订单服务和店铺动态取得统一能力。供应商服务维护渠道数据，订单服务维持同一套交易核对、退款和履约规则。应用集成、MF 激活、消费授权和商品绑定分别验证。 [供应商服务与 MF 设计](COMMERCE_PROVIDER_MF_DESIGN.md) · [现有供应商契约](../../openspec/specs/commerce-provider-integration/spec.md)
