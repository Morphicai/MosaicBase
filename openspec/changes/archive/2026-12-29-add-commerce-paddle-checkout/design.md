# Design

> Paddle 作为静态适配器随订单服务发布。首期在共享 Dev 验证一次性 Sandbox 收款、订单入账与 Admin 原单退款。 [现行设计讨论](../../../../docs/public-build/COMMERCE_PROVIDER_MF_DESIGN.md)

阶段三已用本地 Gateway 和独立订单镜像验收 Mock 支付与退款，并用报价夹具验证供应商定价。本设计保留给后续 Paddle 接入，Mock 已完成异步核单和退款的本地验收。恢复 Paddle 实施时，依照已验收的契约和业务入口复核本设计，再接通一次性收款及原单退款。 [供应商底座设计](../2026-12-16-strengthen-commerce-provider-foundation/design.md) · [阶段三验收与后续任务](tasks.md)

## Context

阶段二的商品快照同时保存商品与固定价，付款按 `providerCode` 分发。订单服务已经拥有商品、付款、订阅账期、幂等确认和 Gateway 下的三种身份入口。阶段三把可售渠道及报价从目录固定价中拆出，复用本地确认事务。 [现有订单服务](../../../../packages/order-service/README.md) · [阶段二设计](../2026-12-16-add-commerce-mock-subscriptions/design.md)

Paddle 适配器复用 Mock 已验收的结账、通知、查证及退款底座。首期通过 `redirect` 进入受控店铺原单页，适配器保留商户 API、交易和退款证据的映射。 [Paddle 适配器](../../../../packages/order-service/src/business/commerce/paddle-payment.provider.ts) · [买家付款服务](../../../../packages/order-service/src/business/commerce/commerce-payment.service.ts) · [退款服务](../../../../packages/order-service/src/business/commerce/commerce-refunds.service.ts)

## Goals / Non-Goals

**Goals**

- 运营明确维护 Mosaic 商品、渠道绑定及应用范围。订单保存买家确认的渠道报价，供应商提供该笔交易的资金事实。
- 真实首购、按期核单、退款和人工补查共享订单与账期事实。客户端和通知入口只提供各自有权提供的输入。

**Non-Goals**

- 微信真实接入、组合商品、试用、订阅升降级、跨渠道迁移、对商户打款和手续费的会计台账，以及业务权益的发放或扣回属于后续变更。阶段三覆盖单商品、数量一、一次性与固定月付。首期通过已支持的商品价、币种及税费完成收款，优惠码、新增信用余额抵扣及购物车加购随后扩展。

## Decisions

### 模块与依赖

```mermaid
flowchart LR
    Buyer["买家与统一 SDK"] --> Gateway["Mosaic Gateway"]
    Ops["Mosaic Admin"] --> Gateway
    Business["业务服务"] --> Gateway
    Paddle["Paddle Billing"] -->|"签名通知"| Gateway
    Gateway --> Edge["订单服务 API 和通知入口"]
    Edge --> Catalog["商品、渠道绑定与报价"]
    Edge --> Flow["下单与结账"]
    Edge --> Inbox["通知接收和补查"]
    Edge --> Refund["退款"]
    Catalog --> Adapter["供应商适配器"]
    Flow --> Adapter
    Refund --> Adapter
    Inbox --> Adapter
    Adapter -->|"服务端 API"| Paddle
    Flow --> Verify["资金核对与订单确认"]
    Inbox --> Verify
    Verify --> Periods["订阅与账期"]
    Verify --> Store["订单服务数据库与交付记录"]
    Refund --> Store
    Catalog --> Store
    Edge -->|"按游标读取交付记录"| Store
    Buyer -->|"受控结账动作"| Checkout["Paddle 收银台"]
```

- `commerce-contract` 提供不依赖框架、数据库及 Paddle SDK 的契约。Paddle 适配器独立构建，分别提供服务端入口和浏览器入口。服务端适配器读取商户目录、出具报价、执行渠道操作、校验通知及归一化证据。浏览器入口处理受控的 Paddle.js 结账。统一 SDK 识别已安装的结账动作。
- 订单服务拥有目录、购买意图、连接选择、资金核对、账期和退款申请。Paddle 与 Mock 在同一订单服务中装配。用已有的 Gateway 目标暴露店铺、订单和专用通知路由。运行时 Admin 在已装配能力内管理连接与绑定。
- 订单服务在付款确认事务内保存交付记录。业务通过 Internal 入口读取分配给自己的记录，负责 Token 等权益。在隔离环境，测试处理器或测试业务服务生成带付款模式标识的样例回执。 [履约规范](specs/order-fulfillment/spec.md)

### 商品和渠道绑定

| 对象 | 保存的事实 |
| --- | --- |
| Mosaic 商品 | 应用、商品代码、展示信息、购买类型和周期、上架状态、履约方式。 |
| 供应商连接 | 应用范围、适配器、商户账号、环境、支持能力、销售或停购状态、受信结账来源和凭据引用。连接 ID 代表同一个商户及环境。 |
| 渠道绑定 | 商品、连接、定价来源、外部商品与 Price 引用或本地金额和币种、版本、启停和审核记录。首期每个商品在同一个连接只有一条生效配置。 |
| 报价及订单 | 买家、商品及渠道绑定版本、定价来源、适用周期、报价有效期、费用明细、应付金额和币种。确认后的订单快照独立于目录。 |
| 收款证据和状态 | 原连接、外部交易、稳定付款尝试 ID、供应商状态、实收金额及时间、证据来源。订单另存本地核对结果。 |
| 订阅与退款 | 订阅保存原连接、外部订阅、已同意条款和账期。退款保存原交易、申请标识、供应商退款 ID、申请金额和已确认的渠道结果。 |
| 履约交接 | 复用每单唯一的履约记录，使用订单与账期作为核单依据。业务负责的记录携带已确认快照中的交付服务及可续读顺序。 |

Paddle 目录由商家在 Paddle 维护。Admin 从目标账号选择现有 Product 和 Price，读回账号范围、价格归属、状态及周期供运营核对，再保存带版本的绑定。Mock 绑定采用 Mosaic 录入的价格。连接声明支持的定价来源，Admin 根据该能力展示可用配置，服务端启用时重复校验。供应商定价仅保存外部引用，读回的金额在管理界面为只读。本地定价保存运营维护的金额与币种。配置停购后，订单服务仍按原连接服务存量交易。 [Paddle 商品与价格](https://developer.paddle.com/build/products/create-products-prices/)

### 供应商目录与运行时报价

| 读操作 | 使用场景 | 读取依据 |
| --- | --- | --- |
| 列出商品及其价格 | Admin 选品、翻页、查看同一外部商品的不同 Price | 已授权的商户连接、环境及该连接范围内的分页参数。 [Paddle 商品列表](https://developer.paddle.com/api-reference/products/list-products/) · [Paddle 价格列表](https://developer.paddle.com/api-reference/prices/list-prices/) |
| 读取商品和价格详情 | 验证新绑定、重启用或按需核对已绑定款项 | 按原连接与外部标识读取，核对 Price 归属、状态、基础金额、币种、购买类型及周期。 [Paddle 商品详情](https://developer.paddle.com/api-reference/products/get-product/) · [Paddle 价格详情](https://developer.paddle.com/api-reference/prices/get-price/) |
| 获取买家报价 | C 端购买指定 Mosaic 商品及渠道前显示应付金额 | 服务端以有效的绑定和买家账单信息取得报价，包含适用税费、最终金额与币种。 [Paddle 交易预览](https://developer.paddle.com/api-reference/transactions/preview-transaction-create/) |

目录读取是可选的只读能力，Paddle 在目录定价模式下提供该能力。买家侧按 Mosaic 商品与渠道绑定查询，不接触供应商的完整商户目录。本地定价时由 Mosaic 出具报价，适配器按订单已确认金额收款。供应商目录数据可以作为带来源与读取时间的展示缓存。校验绑定和结账报价按需通过原连接刷新。遇到归档、找不到或超时，分别返回不可售、未找到或暂时无法核实；历史核单从订单快照和原供应商交易出发。

### 报价、结账与实际收款

```mermaid
sequenceDiagram
    actor Buyer as 买家
    participant SDK as Mosaic 店铺或 SDK
    participant Order as Mosaic 订单服务
    participant Paddle as Paddle Billing
    Buyer->>SDK: 查看商品并选择可用渠道
    SDK->>Order: 请求基于账单信息的有效报价
    Order->>Paddle: 核对绑定 Price 并预览适用税费
    Order-->>SDK: 返回应付金额、币种和报价标识
    Buyer->>SDK: 确认该报价
    SDK->>Order: 提交报价标识与幂等购买请求
    Order->>Order: 持久化原单、报价及待处理付款
    Order->>Paddle: 在原连接创建并核对交易
    Order->>Order: 保存外部交易，确认结账条件
    Order-->>SDK: 释放只用于原交易的结账动作
    SDK->>Paddle: 打开已绑定交易的收银台
    Paddle-->>Order: 投递签名通知
    Order->>Paddle: 读取原交易和实收
    Order->>Order: 保存资金事实并核对订单
    SDK->>Order: 查询本地订单确认状态
```

1. 用商品允许的渠道请求服务端报价。Paddle 使用绑定的 Price 和买家账单信息出价。买家只提交待确认报价 ID 与购买请求 ID，订单服务按买家、应用、绑定版本、有效期和金额明细验收。渠道轮换或重新报价先更新确认界面。 [Paddle 交易预览](https://developer.paddle.com/api-reference/transactions/preview-transaction-create/)

   内置店铺对 Paddle Sandbox 一次性购买自动请求 `demoBilling`。订单服务用固定美国测试地址 `US 10001` 和按 App、Realm、买家派生的沙箱邮箱获取报价。店铺显示沙箱地区及最终金额。自定义集成可提交自己的 `billing`，两个参数互斥。

   商品卡片统一提供「购买」。Mosaic 固定价取自渠道配置。内置 Paddle 演示由适配器识别 Price 的明确含税模式，按固定测试地址预览应付金额，其他供应商价格可显示目录基础价。买家打开购买弹窗后获取当前报价，看到金额、币种、税费和适用账期，点击「确认购买」才建单。税务模式由价格来源维护。

   自建店铺使用 Buyer SDK 的 `quote(productCode, input)` 决定报价时机，可按业务场景提供渠道、价格选项、语言、期望币种与账单资料。订单服务校验这些参数并出价。业务自定金额沿用受授权服务的交易准备入口，买家仍确认服务端返回的报价。内置店铺使用默认购买规则。

   「我的订单」通过 Buyer SDK 分页读取当前 App、Realm 和买家的订单摘要，按创建时间和订单号倒序。点击商品名打开原订单详情，可查看支付、退款和后续状态。
2. 先保存报价快照、订单及付款操作标识，再请求 Paddle 创建自动收款交易。读取服务器创建的交易，核对连接、买家关联、单项 Price、数量、币种和确认总额。使用受信域名上的 Commerce 结账页及 Paddle.js 打开已落库的 `transactionId`。首选在释放结账前用 Paddle 文档支持的 `billed` 锁定条款。本地实现及夹具验收可先行，验收前保持停购。首期限定 Sandbox，只有绑定当前 Mosaic 买家且能确认未保存付款方式的 Paddle 客户才能发起自动收款交易，商户须关闭保存付款方式。沙箱验收确认锁价、可恢复结账及确认前零扣款。发生冲突时保持停购，按验收证据修订报价或结账策略。 [已有交易结账](https://developer.paddle.com/build/transactions/pass-transaction-checkout/) · [默认付款链接](https://developer.paddle.com/build/transactions/default-payment-link/)
3. 收银台入口只接受和原订单、买家、连接绑定的短期结账上下文。通过环境对应的公开客户端凭据初始化 Paddle.js，限制返回地址和来源。浏览器完成事件刷新原单；订单服务从原连接读取交易终态与收款。Paddle 确认使用 `completed`、`captured` 付款记录和已核实的交易明细；`paid` 过渡态、`billed` 或余额字段单独出现时仅记录各自事实。已确认报价对照原交易的应付与捕获金额，手续费、打款币种、调整后总额分别保留各自含义。 [交易生命周期](https://developer.paddle.com/build/transactions/create-transaction/) · [Paddle 交易明细及付款尝试](https://developer.paddle.com/api-reference/transactions/get-transaction/)
4. 报价过期、金额变化或无法保证条款时，停止发放结账动作并检查原交易。已知原交易的补查及已实收确认不受报价过期或停购影响。续发收银台动作须重新校验原报价、有效渠道和结账来源。已暴露给买家的原结账只有在供应商确认交易不可再收款且无实收后，才可释放替代购买。不能取消或取消结果未知的交易仍需跟踪和补查。保持原订单快照。 [Paddle 交易更新与取消条件](https://developer.paddle.com/api-reference/transactions/update-transaction/)

### 接收通知、补查与确认

通知走现有公网 Gateway 的独立子路径，`/api/commerce/v1/webhooks/paddle/{appKey}/{connectionId}`。转发须保留原始请求体和签名头。配置的通知目标确定环境、连接和验签密钥。验签后写入通知接收记录再应答，处理器从原账号查询权威交易、订阅或退款。如处理崩溃，重启恢复本地队列，运营也可按原对象补查。浏览器和供应商均无直接修改订单状态的接口。 [Paddle 验签](https://developer.paddle.com/webhooks/about/signature-verification/) · [通知投递与去重](https://developer.paddle.com/webhooks/about/how-webhooks-work/)

```text
reconcile(connection, externalRef):
    evidence = provider.read(connection, externalRef)
    in transaction:
        storeProviderFactsOnce(connection, evidence)
        order = findBoundOrderOrVerifyRenewal(evidence)
        if noVerifiedLinkToOrder:
            recordUnmatchedEvidenceInConnectionScope()
        else if missingRequiredEvidence:
            keepPendingForVerification()
        else if conflictsWithStoredOrderOrSubscription:
            recordReviewIssue()
        else if captureConfirmed:
            confirmOrderOnceWithAuditAndDeliveryRecord()
            if subscriptionPurchase:
                confirmSubscriptionAndPeriodInSameCommit()
```

创建交易超时后，使用已持久化的付款尝试恢复。服务器创建交易时附带不含个人信息的关联标识，可用经过验真的 `transaction.created` 通知或授权补查发现候选交易。关联标识用于定位，认领前还需核实原连接、买家关联、预留操作、Price、金额、币种和唯一匹配。存在多个候选或无法证明来源时保持待核对。重放只恢复原意图。外部交易按供应商、环境、商户账号和外部交易 ID 全局唯一认领，只能归属一个 Mosaic 订单。应用与连接仍作为订单授权及补查的范围。供应商实收即使与订单冲突也保留独立证据，含捕获记录 ID、金额、币种和供应商时间。证据与订单冲突时进入待核对，付款确认、审计和履约交接同事务提交。 [Paddle 交易自定义数据](https://developer.paddle.com/build/transactions/custom-data/)

### 续费和退款

本地退款从 Admin 对原订单调用 `POST /admin/commerce/v1/apps/{appKey}/orders/{orderNo}/refunds`。请求包含金额（最小货币单位）、原因和稳定的 UUID。服务端从原付款取币种和渠道，在同一事务锁定订单并校验已确认付款、剩余可退金额及重复申请。隔离环境的 Mock 对已核实的收款同步确认。订单服务同事务保存申请人、原因、退款和独立游标位置。业务先消费履约，再从退款变化列表读到批准退款，自行处理权益。

- Paddle 订阅首购绑定 `sub_…` 与经核实的初期。续费通过 `subscription_recurring` 等已核实的交易来源定位原订阅，按供应商原账期保存各期订单和付款尝试。按原订阅的 Price、币种和周期核对商品条款，用该期供应商证据核对税费及实收。期末取消传给原供应商，按供应商确认的生效时间显示。 [续费事件](https://developer.paddle.com/webhooks/simulator/subscription-renewed/) · [Paddle 期末取消](https://developer.paddle.com/build/subscriptions/cancel-subscriptions/)
- 退款按原单和稳定请求标识幂等保存，先在事务内锁定该原收款的退款额度并保留待确认占用，初始允许外部退款 ID 为空。供应商调用在提交之后完成。Paddle 将全额及部分退款转换为原交易 Adjustment 和原交易项目，实际退款与税额取自供应商结果。若申请响应未知，按已知 Adjustment ID 或原交易的退款记录补查，缺少唯一对应证据时保留占用和待核对状态。Paddle 后台直接发起的退款同步另行交付。审批状态与消费者到账状态分别记录。 [Paddle 退款与审批](https://developer.paddle.com/build/transactions/create-transaction-adjustments/)
- 通知和补查按原连接处理已发生的付款、订阅和退款。供应商负责续费排期及自动扣款。订单服务的后台处理用于恢复通知等已收到的工作。
- `GET /internal/commerce/v1/apps/{appKey}/refund-changes?cursor=…` 供原订单指定的业务服务读取已批准退款。复用履约交接的授权与安全续读方式，使用独立游标。首次核实批准时给原退款记录分配续读位置，与审批落库同事务，业务以应用和退款 ID 去重。待审批或拒绝记录仍可按原单查询。

### 业务履约交接

业务服务通过 `GET /internal/commerce/v1/apps/{appKey}/fulfillments?cursor=…` 读取交付记录，再按原订单读取商品、买家、付款、退款及适用账期。服务必须持有 `order:verify`、目标应用授权，且是订单快照指定的交付方。接口每页返回订单标识、付款模式、可选账期标识及续读游标。

付款确认与交付记录在同一个事务提交，沿用每单唯一的履约记录。分页游标限定应用、环境和交付服务，按安全的提交顺序续读。实现可在对应范围为交付记录串行分配序号，序号与付款确认一起提交，避免较早分配序号的交易较晚提交时被游标跳过。业务以应用和订单号作为幂等键，在完成所读交付后保存游标。中断后允许重读同一页。订单服务只记录可交付事实，实际交付结果由业务记录。

```mermaid
sequenceDiagram
    participant Paddle as Paddle
    participant Order as Mosaic 订单服务
    participant Business as 业务服务
    Paddle->>Order: 通知支付结果
    Order->>Paddle: 核实原交易
    Order->>Order: 同事务确认付款并写入交付记录
    Business->>Order: 从已保存游标读取交付记录
    Order-->>Business: 订单标识、账期、付款模式与续读游标
    Business->>Order: 核实原订单与当前退款事实
    Business->>Business: 按应用与订单号去重并交付
    Business->>Business: 保存已完成位置的游标
```

买家回跳仅用于展示订单。隔离测试业务服务可通过相同入口消费沙箱订单，验证断线续读及重放，但只生成样例回执。生产服务只可按正式环境与授权范围读取记录。

### 入口与权限

| 入口 | 首期能力 | 边界 |
| --- | --- | --- |
| Public | 目录、渠道报价、下单、结账、原单及退款查看、订阅与期末取消 | 买家会话、应用和归属校验，写操作复用平台同源规则。 |
| Admin | 商品与渠道绑定、供应商连接、外部目录选品和核对、订单和资金差异、补查、退款申请 | 商品和外部选品用 `order-service:product:read`，保存绑定用 `order-service:product:write`，连接管理用 `order-service:provider:read/write`，补查用 `order-service:order:write`，退款申请用 `order-service:refund:write`。读取交易与退款用订单读权限。所有操作校验目标应用，选品只可使用对应用开放的连接。 |
| Internal | 核实订单、付款、账期和退款事实，分别按游标读取履约交接和已批准退款变化 | 调用服务身份、`order:verify` 和应用绑定。两类续读入口还须匹配订单指定的交付服务及环境。 |
| Provider Webhook | 收取供应商事件并持久化待核对工作 | 受控 Gateway 路由及供应商验签。按环境和目标绑定选密钥，验签前拒绝不合规请求，验签后也按原交易查证。 |

运营在 Mosaic Admin 维护密钥与连接配置。自管发布需把已登记的环境凭据受控交付给订单运行时。现有 Compose 已支持 Core 派生服务身份和 Gateway 凭据，Paddle API Key、结账客户端配置及通知验签密钥的交付是沙箱部署验收项。Admin API 只展示服务端密钥状态与引用。真实环境和沙箱分别使用连接、数据库、凭据及通知目标。 [密钥管理](../../../specs/secrets-management/spec.md) · [当前 Compose 配置](../../../../docker-compose.commerce.yml)

## Risks / Trade-offs

| 风险 | 处理 |
| --- | --- |
| Paddle 目录改动或查询失败 | 启用及复查时从原连接核对外部商品与 Price，保留审核版本。报价与付款前复核均使用已确认的绑定。该渠道无法确认有效报价时暂停该渠道的新购，已发生的交易使用原快照核单。 |
| 代理改动 Webhook 原始字节 | 在真实 Gateway 路径跑字节保真与签名检查。原始请求超限或验签失败时拒绝持久化有效事件。 |
| 外部请求成功但本地响应未知 | 持久化操作占位，按原引用补查或恢复。证据不充分时保持待核对，并继续占用对应的退款额度。 |
| 本地退款与供应商后台退款并发 | 本地锁定同交易的已批准及进行中退款余额，提交前读取供应商可退事实，结果以供应商确认为准并同步外部退款。 |
| 用户关页或领取交付记录后业务中断 | 通知确认后提交交付记录。业务完成处理后保存游标，恢复时从上次位置读取，并按应用与订单号去重。 |
| 误把沙箱付款当成业务收入 | 连接、密钥及订单数据按环境隔离，核单强制返回支付模式。测试渠道只能生成样例回执。 |

## Migration Plan

1. 使用本地 Gateway、独立订单镜像和空订单库，重跑 Mock 一次性及订阅。测试业务先读取已确认订单的履约记录。运营在 Admin 对同一原单申请 Mock 部分退款，C 端、Admin 和 Internal 核对一致。重启后从退款游标续读，重放不会再产生退款或履约记录。
2. 完成 Mock 供应商底座验收后，从店铺、Admin 和 Internal 的正常接口接入 Paddle 一次性支付、通知及原单退款，用供应商响应夹具核实金额、恢复、落账和审批映射。
3. 平台运维使用现有 Compose 叠加文件直接发布独立订单镜像到隔离沙箱。由运维从 Coolify 或平台部署入口发布基础设施栈。验证 `/data` 持久卷、由 Core 提供的运行时身份、服务目录和 `cms.dev.morphix.app/api/commerce/*` 路由。单镜像集成排在沙箱闭环之后。 [Compose 配置](../../../../docker-compose.commerce.yml)
4. 在已获批的 HTTPS 域名统一验收业务流程。从店铺确认 Mosaic 报价和订单，经正常结账入口做一笔一次性沙箱付款，并核对金额、确认前零扣款及原交易恢复条件。买家关页后通过签名通知和原连接查询确认订单，业务恢复后按原游标续读并核对只交接一次。
5. 在同一笔已核实付款的沙箱原单上，从 Admin 申请一笔部分退款，读回原 Paddle Adjustment 的批准状态、退款金额与币种。对照 C 端、Admin 和 Internal 核单，确认原支付、适用账期与交付记录可追溯。验收依据是供应商确认退款结果；到账只有在该渠道提供证据时展示。订阅续费、退款拒绝和其他异常路径用供应商响应夹具覆盖。
6. 接入固定月付，沙箱验收首购交易、外部订阅和首期；使用夹具验收续费重放、失败后追回和期末取消。一期续费复用一张 Mosaic 订单，扣款由供应商排程。
7. 正式环境启用单独审批。若需止损，先暂停新购，保留原连接的通知、补查、取消与退款处理能力，以已经创建的外部交易作为核对起点。
