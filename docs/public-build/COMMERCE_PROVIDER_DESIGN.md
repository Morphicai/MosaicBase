# Mosaic 商业模型与支付渠道设计

> 历史方案。独立 Paddle Provider 的设计和技术调研保存在本页。当前开发以 [内置 Commerce 设计](COMMERCE_BUILT_IN_DESIGN.md) 为准。

> 2026-12-15 · 设计草案。从零建立统一的商品、订单、订阅和交易模型，覆盖网页结账和原生应用内购。 [当前需求入口](COMMERCE_AND_MULTI_DOMAIN_REQUIREMENTS.md) · [分层、模块与依赖](#10-分层架构与模块依赖) · [Provider 统一契约](#provider-统一查询状态与事件) · [新增 Provider](#新增-provider-的接入步骤) · [后台与商品](#后台配置与商品发布) · [六视角闭环](#8-六个视角的业务闭环) · [服务端与自定义后台](#9-业务服务端与自定义管理后台) · [开源调研](#7-开源项目调研) · [证据与安全规则](#11-交易证据权限与数据边界) · [异常状态与终结规则](#12-异常状态与终结规则)

## 架构评审结论

**保留四个可独立构建的 package。把新增 Provider 的运行时扩展改为独立部署、后台注册的服务。** Package 是源码复用和未来开源的单位。接入协议是运行时扩展的单位。首期建议用 Paddle 作为第一个独立服务，Mosaic 宿主装配通用的 Provider HTTP 客户端、网页结账动作和可信取证接口。

| 评审项 | 结论 |
| --- | --- |
| 拆分 | 公共契约、领域核心、Paddle 实现和业务 SDK 的职责有独立的变化原因。保留四包。Provider 协议从公共契约的独立入口导出，先随现有 package 交付 |
| 分层 | 增加明确的服务边界。商业核心管理商品、订单、支付账本和履约事件。Mosaic 宿主管理应用身份、商户授权、路由和统一结账入口。Provider 服务管理渠道凭据、外部调用与渠道页面，将查单、Webhook、状态、管理动作及异常转换为统一契约。业务持有自己的权益 |
| 方案比较 | 内置 Provider package 的部署和故障面较小，每新增一种渠道要发宿主版本。独立 HTTP 服务增加服务运维和事件重投成本，能满足按配置接入。首期只拆渠道服务，核心及其事务状态保持一个部署单元 |
| 可行性 | 官方文档支持用已创建交易打开结账、按原交易查询资金状态、关联续费和发起部分退款。先用 Mock 验收 Mosaic 闭环，后续沙箱验证批准顺序和关单效果。正式启用取决于商户、商品、默认付款链接及结账域名。[已有交易结账](https://developer.paddle.com/build/transactions/pass-transaction-checkout/) · [Paddle 上线要求](https://developer.paddle.com/build/go-live-checklist/) |
| 扩展范围 | 跳转、扫码及独立结账页可沿同一网页协议接入。微信 JSAPI 或新原生能力需要相应运行时，已有 App 只能按配置启用已装配的原生能力。订阅继续通过原商户和原渠道扣费或取消。 [微信 Native](https://pay.wechatpay.cn/doc/v3/merchant/4012791891) · [RevenueCat SDK 配置](https://www.revenuecat.com/docs/getting-started/configuring-sdk) |
| 扩展方式 | 后台注册服务后，按连接核对收费模式、客户端动作和可信取证。已有能力可以配置启用，新验证器若未装配则需要平台部署。测试 Provider 验证协议，第二个真实渠道验证同一构建能否复用 |
| 交易与权限 | 正常交易链路具备端到端设计。关单、退款预留和履约乱序按显式状态处理。渠道资金真实性与订单归属分别核验，资金和业务状态仍由各自证据推进 |

## 1. Mosaic 的商业模型

**商品和交易归 Mosaic 管理，渠道负责结账、扣费或同步商店购买，业务应用负责交付。** 同一个 Mosaic 商品可以在多个渠道出售。业务使用 Mosaic 的商品、订单和订阅标识关联自己的服务或 Token 记录。

| 概念 | 职责 |
| --- | --- |
| 商品 Product | 定义卖什么、属于哪个业务应用、是否可售，可附业务定义的交付引用。例如 Pro 会员和 Token 加购包是两个商品 |
| 价格 Price | 定义金额、币种和计费方式。同一个 Pro 商品可以有月付和年付价格。改价创建新版本，已成交明细保留购买当时的版本。商店售价及折扣由商店确认 |
| 订单和订单明细 Order / Order Item | 记录谁买了什么、数量、成交价格和交付引用。网页购买可以先有待支付订单，商店购买可以在确认后补建；明细保留同一次购买内各商品的独立归属 |
| 订阅 Subscription | 记录某位购买人与周期价格的持续计费关系，包括外部订阅引用、已生效账期、续费设置和取消生效时间。一个订阅可以关联多期收费记录。首期采用单价格订阅 |
| 支付与退款 Payment / Refund | 记录每次收款或退款的外部标识、金额、币种、状态及其对应的订单、账期和商户或商店账号。多次支付尝试、部分退款和渠道主动退款各自可追溯 |
| 履约记录 Fulfillment | 记录哪个业务应用处理了哪次购买、哪条订单明细或哪个已确认的订阅账期，区分通知已送达与业务已处理，并关联业务回执。业务保存 Token 发放、消耗和回收明细 |

网页订单管理的是购买意图，支付记录管理的是收款事实，订阅管理的是持续计费关系。初次订阅的付款归到首购订单；后续实际收费创建对应的续费订单和交易，并关联同一订阅。取消续费、扣款失败、免费试用、恢复购买和账号转移各有业务含义，只有渠道确认发生收款时才产生实收记录。

**不同维度的状态独立推进。** 从「付款成功、履约失败」可以重试业务交付；从「已取消自动续费、当前账期仍有效」可以查到结束时间；退款结果关联原付款，业务自行决定调整什么。退款状态、订阅状态和业务权益各自保留证据。

例如 Mosaic 的「Pro 月付」可以绑定一个 Paddle Price、一个 Stripe Price 和两个商店销售项。用户从哪个入口购买，就按该入口的实际售价和凭据记账。业务收到同一含义的购买或续费结果，再按自己的规则交付。

## 2. Provider 的接入契约

平台存储 **Provider 服务**、**商户连接**及**销售项映射**。同一服务可以服务多个经授权的商户连接。商户连接标明关联服务、账号或项目、环境和可用能力。销售项映射将 Mosaic 价格版本关联到指定连接的收款方式。引用外部目录时记录渠道 Price ID 或商店销售项，按订单计费时从已验证的价格快照生成渠道参数。相同外部标识在不同账户、商店应用或环境下单独解析。

| 能力 | Paddle 和 Stripe | RevenueCat 原生内购接入 |
| --- | --- | --- |
| 发起购买 | Mosaic 后端建单，经 HTTP 调用 Provider 服务，统一结账入口处理已装配的网页动作 | App 使用 Mosaic SDK 的原生入口，由 RevenueCat 客户端驱动调起 Apple App Store 或 Google Play 内购 |
| 确认购买与同步状态 | 关联已批准报价，验签并查交易、账单、订阅或退款。正式入账经 Mosaic 的证据政策判定 | 验证 RevenueCat Webhook，通过服务端 API 核对商店购买或订阅状态 |
| 退款与订阅管理 | 按实际商户权限提交退款、取消或查询 | 同步商店的退款和取消结果。用户通过相应商店管理订阅，管理能力按商店逐项配置 |
| 交易来源 | 记录实际使用的 Paddle 或 Stripe 商户账号 | 同时记录 RevenueCat 连接和底层商店、商店应用与交易标识 |

Provider 服务承担渠道差异。它统一客户端动作、服务端查询、原始通知、支付与退款状态、订阅变更、操作结果及错误语义。需要特有浏览器逻辑时，Provider 在获批站点承载结账页。业务 SDK 只消费 Mosaic API 的统一订单、订阅和履约结果，业务自行维护权益、用量和退款政策。

渠道通知经 Provider 验签、持久化后，通过认证的服务身份向 Mosaic 投递。Mosaic 按服务、连接和事件标识去重，校验该身份可访问的原商户账号和环境，持久化后确认接收。随后由核验用例确认能否入账。首期使用 Mosaic 自营的 Paddle 服务查原交易。由 Mosaic 运营该服务，商户使用自己的 Paddle 账号及结算关系。外部 Provider 的标准事件和查询响应都是候选事实。Mosaic 用独立可信来源核实实际收款、退款及订单归属，再推进商业状态。 [交易证据和状态规则](#11-交易证据权限与数据边界)

### Provider 统一查询、状态与事件

**查询和 Webhook 共用同一套语义。** Provider 对已开通的能力提供统一的命令、查询和事件。渠道主动通知和 Mosaic 触发补查使用同一资源快照结构及渠道映射规则。等价结果应具有相同的业务含义、外部资金键和关联引用。Provider 负责从多个上游对象补齐字段、识别渠道事件的实际影响、处理重复及乱序、恢复结果未知的上游操作。原始类型、响应与 Webhook 留在渠道侧供诊断。Mosaic 与业务 SDK 用公共契约中的状态和可用动作工作。

| 契约 | Provider 的实现责任 | Mosaic 的消费方式 |
| --- | --- | --- |
| 命令 | 创建、恢复和关闭结账，申请退款，管理订阅。按能力执行，返回稳定操作标识和明确的已受理、完成、拒绝或结果未知 | 按原操作标识补查，核验资金事实后更新订单、退款或订阅。客户端动作由 Mosaic 校验后执行 |
| 统一查询 | 按原连接及业务或渠道引用查询尝试、付款、退款、订阅和操作。返回 `found`、`not_found`、`unknown` 或 `unsupported`。网络、鉴权失败或无法映射的状态进入 `unknown`，带可诊断的原因和是否可重试 | 读取最新候选事实。单次未查到、暂不可用及能力不支持均不能作为失败、关单或撤销收款的证据 |
| 统一 Webhook | 验证渠道原始请求，持久化后确认接收，按源事件去重。将变化投递为 `payment.changed`、`refund.changed`、`subscription.changed` 等带版本事件，携带同查询结构的候选快照。无法完整解析时先补查或记录待核对，投递重试使用原事件标识 | 验证 Provider 身份和连接范围，持久化并去重。事件与主动查询走同一个核验和状态推进用例 |
| 可信证据 | 自营适配器可在受信环境直接查询上游。外部适配器提供候选状态和可核验的上游引用 | 宿主选择已批准验证器，按同一标准事实契约返回可信状态。资金真假、订单归属与状态迁移由 Mosaic 决定 |

快照携带协议版本、连接引用、原账号或商店及环境、资源标识、关联交易与账期、标准状态、必要的明细和金额币种、观察时间、有则提供的上游版本或生效时间、证据引用。事件另带资源类型及稳定事件标识，按原连接、来源事件及受影响资源区分，重投保留同一标识。非敏感原始诊断字段可供授权人员追查，业务契约排除渠道原始枚举。外部 Provider 的标准状态或自报“已验证”不会改变证据等级。适配器可以在可信验证器中复用同一渠道转换规则，独立取证的访问凭据和执行路径由 Mosaic 控制。

| 对象 | 首期统一语义 | 映射约束 |
| --- | --- | --- |
| 付款与收款 | 待付款 `awaiting_payment`、处理中 `processing`、已授权未收款 `authorized`、已收款 `collected`、本次收款已失败 `failed`、已关闭不可再付款 `closed` | `collected` 要有实际收款和资金标识，能保留部分实收。Mosaic 核对该订单或账期是否已收足，再决定是否履约。单次扣款失败仍可重试时，只记录该次失败，保留原尝试；上游明确不可再支付才报 `closed` |
| 退款 | 待处理 `pending`、渠道已批准 `approved`、渠道报告退款完成 `succeeded`、拒绝 `rejected`、失败 `failed` | 保留原付款和调整引用。Paddle 的批准表示渠道通过，用户页面显示相应进度。渠道侧退款进度与原支付方式实际到账分开表达。当前渠道不提供买家到账状态时，保留已知进度。拒付与冲正是独立调整事实，原收款保留 |
| 订阅 | 试用 `trialing`、有效 `active`、欠费 `past_due`、暂停 `paused`、已结束 `ended` | 分别记录当前账期、是否自动续费及计划变更生效时间。期末取消计划不提前结束当前订阅，`active` 也不代替当期实际收款 |

Paddle 的 `billed` 表示已锁定明细，未收款时映射为待付款。Paddle `paid` 可表示资金已收到但上游仍在处理，首期等待 `completed` 且读回明确的实收再输出 `collected`。Stripe 的 Checkout Session 已结束但延迟支付未确认时仍是处理中，核实实际收款后才输出相同的 `collected`。Paddle Adjustment 待审核输出 `pending`，批准输出 `approved`。 [Paddle 交易状态](https://developer.paddle.com/build/transactions/create-transaction/) · [Stripe 延迟付款](https://docs.stripe.com/checkout/fulfillment?ui=full-page) · [Paddle 退款审核](https://developer.paddle.com/api-reference/adjustments/create-adjustment/)

**收敛规则。** Provider 应依据同一资源的上游版本和事实时间判断新旧。渠道重复投递同一事件时复用投递标识，查单与通知生成同一资金键，Mosaic 据此防止重复入账。版本无法比较、通知信息不足或结果矛盾时，按原账号重查最新对象，保留诊断状态。Mosaic 仍按自己的状态机和账本规则验证，迟到的失败事件不能撤销已核实的收款。退款与订阅变化按各自资源合并。渠道缺少某能力时由连接明确声明，Mosaic 不向用户开放该动作。 [Paddle 通知顺序和重投](https://developer.paddle.com/webhooks/about/how-webhooks-work/)

### 新增 Provider 的接入步骤

1. **部署服务。** 开发者用任意语言实现带版本的 HTTPS/JSON 协议。服务声明支持的收费模式、客户端动作及管理能力，实现商户连接校验、结账会话创建与查询、标准状态查询、Webhook 映射和事件交付，以及已声明的订阅和退款接口。适配开发 SDK 可以作为可选工具。
2. **在后台注册服务。** 平台管理员登记协议版本、双向认证、受控 API 地址和批准的结账目的地。握手、能力和查询与事件映射契约验收通过后开放测试。拟启用实际收款时，平台逐连接验证原账号、环境和独立取证方式，再批准正式资格。商户管理员在此范围把连接授权给自己的应用。
3. **配置购买路由。** 创建新订单时按商品条款、设备与商户权限选择连接。订单和订阅保留原商户、环境、销售项、外部引用及使用的服务和协议版本。正常停用先切断新单并保留售后。服务不可用或凭据吊销时，走原账号下的受控接管流程。 [停用与接管](#12-异常状态与终结规则)
4. **验证动态扩展。** 用同一个 Mosaic 构建和业务页面注册独立测试服务，走完测试交易、回跳、履约与退款。切换新订单路由后，原订单仍通过原绑定查单和退款。正式资金数据与测试数据隔离。再通过第二个真实渠道检验交易证据和通用协议。

业务 SDK 将用户导向 Mosaic 统一结账入口。首期支持网页托管结账，扫码作为后续通用动作。Mosaic 校验动作类型、有效期和批准的 HTTPS 目的地。Mosaic 与 Provider 自有页面之间通过短期、单次、绑定订单、支付尝试和受众的 POST 票据交接，目标页消费后建立受限会话。Stripe 等渠道的托管地址可使用受控跳转。业务回跳只使用预登记的位置，回跳与关闭触发查单。原生内购在 App 构建时装配驱动。后台可配置性由已装配的客户端动作和服务端验真能力共同决定。

两侧持久化同一个稳定的操作标识。Provider 在创建上游对象前保存操作意图。响应丢失时查已知对象、可信通知或可唯一归属的记录。结果未知时保留待核对，在旧尝试被核验为不可再收款前只允许恢复原尝试。 [关单规则](#结账尝试的关闭与重开) · [Paddle 重试说明](https://developer.paddle.com/sdks/libraries/#idempotent-and-retried-requests)

| 渠道示例 | 服务端适配 | 客户端能力 |
| --- | --- | --- |
| Paddle 网页 | 独立服务创建并锁定 Transaction，验签、查单、同步订阅及退款 | 网页跳转到 Provider 托管的已批准域名，由该页面加载 Paddle.js 并打开锁定交易。 [Paddle Checkout](https://developer.paddle.com/build/transactions/pass-transaction-checkout/) |
| Stripe 托管结账 | 独立服务创建 Checkout Session，配置 Mosaic 的成功与取消返回，处理付款、账单及退款 | 通过通用网页跳转动作进入 Stripe 托管地址，再回到 Mosaic 查询订单。 [Stripe Checkout Session](https://docs.stripe.com/api/checkout/sessions/object) · [履约确认](https://docs.stripe.com/checkout/fulfillment?ui=full-page) |
| 微信支付 Native 扫码 | 创建支付单，取得 `code_url`，验签、查单及退款 | 可通过通用二维码动作在 Mosaic 结账入口展示，也可先跳转到 Provider 托管的扫码页。是否展示扫码由设备和购买场景决定。 [微信支付 Native 开发指引](https://pay.wechatpay.cn/doc/v3/merchant/4012791891) |
| RevenueCat 原生内购 | 维护用户与商店商品映射，核对实际商店购买并同步原始账期 | 原生驱动通过 RevenueCat SDK 发起商店购买或恢复购买。底层依赖、项目配置和商店商品在 App 集成阶段装配。 [RevenueCat 快速开始](https://www.revenuecat.com/docs/getting-started/quickstart) |

**按连接启用能力。** 最小协议包含版本协商、能力声明、连接验证、统一资源查询及标准事件投递。网页结账必须支持创建、恢复和查询结账尝试，锁价模式须支持报价交换。关单、退款、取消续费和恢复原生购买按实际能力声明并提供对应接口。平台根据已装配的客户端动作、商品收费及报价模式、已批准的证据验证器检查每个连接。验证器由 Mosaic 宿主或 Mosaic 信任域内的独立服务实现，可以版本化注册并固定到原连接。若实现还未装配，接入该渠道需要部署验证器。模拟服务通过后，用第二个真实渠道的测试账户，在同一 Mosaic 构建中验证付款、原交易取证、退款和业务回执。

**对业务的承诺是统一购买接口和结果。** 网页调用一直是 `startCheckout({ priceId, returnKey })`、`resumeCheckout()`、`getOrder(orderId)` 和 `listMyOrders()`，可用 `continueCheckout(orderId)` 继续本人可付款的订单。用户仍按所选渠道完成真实操作，例如扫码或使用系统内购。原生 SDK 可沿用同一套商品标识、购买入口和查询语义，以商店购买或恢复购买的会话取代网页回跳。商店先产生交易时，本地订单可以在服务端确认后生成。

### 后台配置与商品发布

| 建议的后台入口 | 谁操作 | 操作和结果 |
| --- | --- | --- |
| 供应商服务 | 平台管理员 | 注册服务地址、协议版本、服务认证和结账域名。测试通过后开放测试服务。逐连接批准正式资金能力和取证方式 |
| 收款账户 | 部署方的商户管理员 | 选择已获准的服务和环境，连接自己的商户账号。由 Provider 保存并验证渠道凭据、回调及账号能力。Mosaic 保存连接引用、原账号、环境和健康状态。商户管理员把自己有权管理的连接授权给指定应用 |
| 商品与价格 | 应用商品管理员 | 建商品、定价格和计费方式、设置业务交付引用，选择已授权的收款账户并发布。后台逐连接显示待验证、可售或失败原因。商品管理权限属于应用 |

以 Morphix 为例，平台管理员注册 Paddle 服务，Morphix 的商户管理员连接自己的 Paddle 沙箱账号，商品管理员创建「Token 包」和「Pro 月付」并选择该连接。同一团队可以授予一人多个角色。新业务团队接入时复用已获准的服务，管理自己的商户账号和商品。交付引用关联业务维护的 Token 或功能规则。

**一个商品目录，多种结账方式。** Mosaic 维护网页商品、价格版本、币种、收费周期、上下架和交付引用。每个价格版本在每个商户连接下记录收款方式、所需的渠道参数、可选外部引用、校验结果和最后核对时间。Provider 声明自己支持的目录读写或按订单收费能力。业务 SDK 始终使用 Mosaic 价格标识。

| 渠道 | 如何使用 Mosaic 商品 |
| --- | --- |
| Paddle | 标准商品建议由 Mosaic 单向发布到 Paddle，保存对应的 Product ID 和 Price ID。首轮沙箱可绑定已准备好的价格作为已知对照。Paddle 也支持在 Transaction 中传入非目录 Product / Price 和周期，可验证是否适合临时报价。Paddle 仍按其计费规则处理税和续费。 [商品和价格 API](https://developer.paddle.com/build/products/create-products-prices/) · [非目录交易](https://developer.paddle.com/build/transactions/bill-create-custom-items-prices-products/) |
| Stripe | 可复用已发布的 Price，也可用服务端订单快照构造 Checkout 的 `price_data`。一次性和订阅仍由对应的计费模式执行。 [Stripe 价格与内联计价](https://docs.stripe.com/products-prices/manage-prices#create-an-inline-price) |
| 微信 Native | 境内直连场景按已配置的人民币一次性价格创建支付单，传商户订单号、金额、说明和所需明细。该场景可以直接使用本地订单数据。 [微信 Native 下单字段](https://pay.wechatpay.cn/doc/v3/merchant/4012525171) |
| App Store / Google Play | 在对应商店配置商品与本地化定价。Mosaic 将商店销售项映射到自己的商品，通过 RevenueCat 同步已成交交易。展示商店价格，保留实际币种和实收。 [RevenueCat 商店商品配置](https://www.revenuecat.com/docs/offerings/products-overview) |

**发布与校验。** 正式标准商品通过「发布到 Paddle」创建或复用所选商户下的 Product / Price，读回控制字段后才置为可售。在同一商户连接和价格版本下记录发布操作，重复发布复用已有外部记录。若创建响应丢失，按原操作和可核验的映射恢复，外部结果无法唯一确认时留待核对。Paddle 税类等渠道必填项由适配器提示配置，权限不足时显示缺失的目录权限。 [创建 Paddle Product](https://developer.paddle.com/api-reference/products/create-product/) · [创建 Paddle Price](https://developer.paddle.com/api-reference/prices/create-price/)

**一致的是购买条款和交易证据。** 绑定、发布后及发起结账前，按需核对所用账号和环境、上架状态、金额、币种、一次性或订阅、周期、数量及首期适用的税价规则。标准目录在收到 `price.updated` 等通知或定时补查时重新核验。出现差异时，该连接的对应价格暂停接收新单，后台展示本地值和外部实际值。商户管理员可重新发布可控价格或重新绑定合格的销售项。外部差异通过核对流程处理，Mosaic 商品目录由应用管理员修改。 [Paddle 价格更新事件](https://developer.paddle.com/webhooks/prices/price-updated/)

**改价与收款核对。** 发布新的 Mosaic 价格版本及对应的渠道配置，新订单使用新版本。已有订单和订阅引用首次成交的价格及原连接，已有订阅改价另走明确流程。标价、税费、折扣与最终成交金额分别记录，成交时按锁定报价和渠道凭据核对。不同币种可设不同的 Mosaic 价格，例如 Token 包同时提供 USD 和 CNY 价格，由各渠道选择能够兑现的那个价格。原生商店的地区定价按商店报价展示。 [Paddle 订阅价格快照](https://developer.paddle.com/changelog/2024/subscription-item-complete-price-object/) · [Paddle 地区定价](https://developer.paddle.com/build/products/offer-localized-pricing/)

## 3. Paddle 与 Stripe 网页结账

业务前端通过 Mosaic C 端 SDK 查询商品、用 Mosaic 价格标识发起购买，然后进入 Mosaic 统一结账入口。Mosaic 服务端选定商户连接，结账入口执行 Provider 返回的网页动作并处理业务回跳。渠道自己的账单信息采集和收银台由 Provider 或上游渠道托管。Mosaic 维护价格映射和商户授权，Provider 服务维护上游凭据。

使用 Shell 的应用按需加载 Browser SDK，复用已有登录与 Portal 同源 API。用户返回后 SDK 恢复订单，分别显示付款与交付进度。回跳引用丢失时可从 `listMyOrders()` 找到本人订单，继续付款时复用原订单和活动支付尝试。结果未知时展示待核对，停发新的可付款交易。 [C 端 SDK 方案](PADDLE_PAYMENT_DESIGN_REPORT.html#client-sdk)

Mosaic 为已选商品、价格和数量创建待支付订单，冻结价格条款与原商户连接。首期网页采用固定最终报价模式。Provider 付款前提交 `checkout.prepared`，Mosaic 核对并持久化批准报价，实收按相同版本核验。若渠道在收银台动态计算税费或折扣，需要单独声明渠道定价能力并约定可变项、买家确认及回读校验，待协议验证后开放。原生商店直接核验成交，不走网页报价审批。

### Paddle

首期建议独立部署 Paddle 服务，内部复用 `commerce-provider-paddle` 和 Paddle 官方 Node SDK。服务接收此笔尝试所需的最小收款参数，生成通用的网页跳转动作，并把 Paddle 对象映射为 Mosaic 的交易事实。选型依据见 [开源项目调研](#7-开源项目调研)。

1. 部署方配置 Paddle 商户账号、环境、服务端凭据、Webhook 认证及结账入口。Mosaic 商品管理员维护价格。后续联验时在沙箱绑定已知的 Paddle Product / Price 建立交易基线。正式标准商品由 Mosaic 向该连接单向发布，并校验返回的 Product / Price。
2. Paddle 服务在经批准的收银台页面采集必要账单资料，创建并尝试把 Transaction 锁为 `billed`。以不含个人信息的订单和支付尝试引用关联 `custom_data`。回读交易后发送 `checkout.prepared`，待 Mosaic 持久化并批准后才向浏览器暴露可付款入口。默认付款链接与返回页也必须经过当前尝试与报价授权，批准前不加载会自动打开交易的 Paddle.js。首期禁用临场改项、改买家资料和动态优惠。若锁定自动收款交易会提前扣款，或锁定后无法付款、报价仍能变更，则该方式不得上线，需改用经沙箱验证的等效锁价路径。沙箱覆盖已有付款方式、正常结账、默认付款链接、重新打开和关单后的旧入口。任何意外或迟到实收保留资金记录并登记异常。 [创建 Transaction](https://developer.paddle.com/build/transactions/create-transaction/) · [传入已有交易](https://developer.paddle.com/build/transactions/pass-transaction-checkout/) · [默认付款链接](https://developer.paddle.com/build/transactions/default-payment-link/)
3. Mosaic 自营的 Paddle 服务验证原始签名，以 `transaction.completed` 等消息触发按原账号、环境查询。Mosaic 核实已实收且匹配已批准报价后入账。续费依据已绑定的 Subscription ID、原方案、该期新 Transaction 和账期入账，零金额更换付款方式只更新付款方式相关状态。退款按原 Transaction 提交 Adjustment，由同一核验入口合并同步响应和异步结果。 [Paddle 验签](https://developer.paddle.com/webhooks/about/signature-verification/) · [交易完成](https://developer.paddle.com/webhooks/transactions/transaction-completed/) · [更新付款方式](https://developer.paddle.com/build/subscriptions/update-payment-details/) · [退款状态](https://developer.paddle.com/webhooks/adjustments/adjustment-updated/)

此前预检已收到 `checkout.url`。Paddle 把交易标识以 `_ptxn` 参数附到当时配置的 Morphix 开发站首页。首页导航到 `/chat` 后丢失参数，因此那次未打开收银台。联验时把默认付款链接配置到独立 Provider 的结账路径，在该页检查当前买家、原交易与批准报价后初始化 Paddle.js。买家的购买和返回仍通过 Mosaic SDK。 [默认付款链接](https://developer.paddle.com/build/transactions/default-payment-link/)

**上线边界。** Mock 闭环通过后，先验证 Morphix 自己的一个商户连接和获准结账域名。每个 live 商户连接须分别完成账号审核，并配置认可的默认付款链接和结账域名。Paddle 支持作为软件商品出售的用量额度，虚拟货币和储值另受限制。以 Morphix Token 的实际用途确认商品准入，首期按仅用于 Morphix 服务、不可转让、不可直接兑付现金、无货币面额的额度提交。首期优先验证商户自有域名，统一域名的多商户托管和自动开通需额外核对适用的 Paddle 合作机制。 [结账域名审核](https://developer.paddle.com/api-reference/checkout-domains/) · [Paddle 商户嵌入式接入](https://developer.paddle.com/partners/embed-billing/get-started/) · [软件用量包](https://developer.paddle.com/get-started/how-paddle-works/ai-companies/) · [商品准入](https://www.paddle.com/help/start/intro-to-paddle/what-am-i-not-allowed-to-sell-on-paddle)

### Stripe

1. 部署方配置自己的 Stripe 商户账号、环境、服务端凭据及 Webhook 认证，并将该账号下的 Price ID 绑定到 Mosaic 价格。
2. 后端创建 Checkout Session。一次性购买使用 `payment`，周期收费使用 `subscription`。将 Session、销售项和可核实的应付条款按报价协议绑定到本地尝试，批准后才发出托管跳转动作。首测只使用在开收银台前可确定应付总额的商品，关闭自动税、可变优惠和动态换汇等改价项。动态税和优惠按渠道定价能力独立评审。按需要把关联引用写到 Session、PaymentIntent 或 Subscription 的对应 metadata，便于后续事件匹配。 [Checkout Session](https://docs.stripe.com/api/checkout/sessions/create) · [metadata 规则](https://docs.stripe.com/metadata) · [Stripe Checkout 自动税](https://docs.stripe.com/tax/checkout)
3. 验证 `Stripe-Signature` 后核对 Session 的付款状态和明细，延迟支付等待实际支付结果。订阅使用 Subscription 同步状态，使用 Invoice 及关联付款核对首购和续费，避免把首购 Checkout 和首张账单重复计入。Session 与 Invoice 用于关联购买或账单。首测限定每笔购买或账期由一次成功的完整扣款结清，实际收款键使用 Stripe Charge ID，校验关联的 PaymentIntent、Invoice Payment 与应付。如遇部分付款、余额抵扣或线下已付，保留可核实事实，转核对且不按重复付款处理。未来支持分次付款时以账单应收为核销目标，累计关联的付款后再决定履约。退款关联原 Charge，依据 Refund 状态更新。 [Stripe 验签](https://docs.stripe.com/webhooks/signature) · [Checkout 履约](https://docs.stripe.com/checkout/fulfillment) · [订阅事件](https://docs.stripe.com/billing/subscriptions/webhooks) · [账单事件](https://docs.stripe.com/api/events/types) · [部分付款](https://docs.stripe.com/invoicing/partial-payments) · [退款](https://docs.stripe.com/api/refunds)

## 4. RevenueCat 原生内购

这条链路的收费和结算由 Apple App Store 或 Google Play 执行。RevenueCat 帮 App 发起内购并同步购买与订阅状态。Mosaic 接收并核对这些事实，再使用与网页一致的订单、订阅和履约模型。

### 客户端和商店配置

1. 在 App Store Connect 或 Google Play Console 建商店商品，连接到部署方自己的 RevenueCat 项目和对应 App，并配置商店服务端通知。Mosaic 建立商店销售项到内部价格的映射。Apple 用商店 Product ID，Google Play 订阅按商品与 Base Plan 对应。RevenueCat Offerings 用于 App 展示和选择套餐。 [商店商品配置](https://www.revenuecat.com/docs/offerings/products-overview) · [商店通知](https://www.revenuecat.com/docs/platform-resources/server-notifications)
2. 首轮以已登录用户购买为基线。Mosaic 原生 SDK 的 RevenueCat 驱动传入由服务端为该应用和已登录买家分配的稳定、不易猜测的 `app_user_id`，Mosaic 按 RevenueCat 项目与应用映射回业务账号。业务调用 Mosaic SDK 查询商店本地化价格、发起购买或恢复购买。换设备或重新安装时，用户通过同一业务账号关联原购买。首测采用保留原买家归属的恢复策略。将来开放跨账号转移时，同一交易保留原资金键，业务按经核实的归属变化处理旧账号撤销和新账号生效。 [SDK 快速开始](https://www.revenuecat.com/docs/getting-started/quickstart) · [用户身份](https://www.revenuecat.com/docs/customers/identifying-customers) · [恢复与转移策略](https://www.revenuecat.com/docs/projects/restore-behavior)

### 服务端确认和入账

1. 在 Mosaic 批准的取证配置中启用 RevenueCat Webhook HMAC 签名，按配置的连接验证签名、项目与应用范围、商店和环境。以已验证通知为触发，通过服务端 RevenueCat API 核对订阅或购买状态。服务端确认首购后可直接创建本地订单，网页待支付订单不作为前置条件。金额缺失时记录待对账，实际卖价和结算数据以可核验的商店记录为准。 [RevenueCat Webhook](https://www.revenuecat.com/docs/integrations/webhooks) · [订阅查验 API](https://www.revenuecat.com/docs/api-v2/subscription)
2. 用外部事件 ID 去重，再根据商店、应用、环境和实际交易标识关联收款。订阅保留 RevenueCat 与商店的原始订阅引用，续费按确认为新收费的记录归入现有订阅。根据通知原因和当前状态分别记录取消续费、到期、扣款失败或退款。用户关闭自动续费时仍按已确认的账期通知业务。恢复购买时核对原交易和归属，收到与首测配置不符的 `TRANSFER` 先核对。启用转移能力后按已核实的归属变化通知业务，两侧回执都能追到原交易。 [事件类型和字段](https://www.revenuecat.com/docs/integrations/webhooks/event-types-and-fields)
3. 退款按底层商店的能力处理。首轮同步商店结果并提供订阅管理入口。RevenueCat 的退款通知覆盖存在限制，例如之前账期的退款不一定产生相应的 `CANCELLATION`。按 Apple、Google 的财务报告进行资金核对。 [退款差异](https://www.revenuecat.com/docs/subscription-guidance/refunds) · [订阅管理](https://www.revenuecat.com/docs/subscription-guidance/managing-subscriptions) · [Apple 财务报表](https://developer.apple.com/help/app-store-connect/getting-paid/download-financial-reports) · [Google Play 财务报表](https://support.google.com/googleplay/android-developer/answer/2482017)
4. 每条实际收费来源选定一个入账入口。网页 Paddle、Stripe 由其直接通知入账，App Store 和 Google Play 由 RevenueCat 接入。如果后续把网页购买也导入 RevenueCat，其转发消息只用于已配置的状态同步或核对，仍以原渠道交易为键防止重复入账。事件缺失商店或环境字段时，通过已登记的购买记录或查询补齐后再入账。 [RevenueCat 支持的事件来源](https://www.revenuecat.com/docs/integrations/webhooks/event-types-and-fields)

## 5. 验收顺序

本轮根据 Paddle 官方文档核对接入路径。开发先用独立 Mock Provider 验收 Mosaic 业务和协议闭环，再在同一业务接口上联验 Paddle 沙箱。测试渠道不需要 Paddle 账号、默认付款链接或批准的结账域名。 [Paddle 文档核对](../../openspec/changes/archive/2026-12-16-add-commerce-paddle-payments/design.md#paddle-文档核对) · [实施顺序](../../openspec/changes/archive/2026-12-16-add-commerce-paddle-payments/tasks.md)

| 验收范围 | 通过条件 |
| --- | --- |
| 独立打包 | 外部项目能安装打包产物。最小服务端注入测试适配器和存储跑通建单、入账、事件与回执。普通 Web 页面通过 SDK 恢复同一订单，构建产物只带客户端依赖 |
| 动态注册 | 保持 Mosaic API、结账入口和业务 SDK 的构建版本，通过后台注册独立测试 Provider，核对测试付款、回跳、履约及退款。对同一资源比较查单和 Webhook 标准快照，验证重复、乱序、遗漏、暂不可用及不支持。验证测试服务无正式入账资格，切换路由后历史订单仍可操作 |
| 商品一致性 | 用 Mock Provider 验证 Mosaic 发布两个价格版本。重复发布复用原映射，渠道价格不符时记录差异并暂停该连接对应价格的新单。原订单与订阅仍持有原购买条款和渠道引用。Paddle 价格回读在后续沙箱联验确认 |
| Mock 端到端演练 | 从空目录新建一次性 Token 包和月订阅，以一个订单串起六个角色，验证入账、履约回执、部分退款、补偿和逐笔对账。验证续费补缴、退款失败释放预留、退款先于购买通知、业务提交后回执丢失。第二个业务复用 SDK 和服务端 API，按自己的规则交付 |
| 后续 Paddle 沙箱联验 | 复用 Mosaic 业务流程，核实普通结账、已有付款方式与默认付款链接均先检查报价批准，关闭后旧入口失效。验证未知创建恢复、续费账期、零金额换卡、部分退款和审核证据 |
| 第二个真实渠道 | 用独立开发者的 Stripe 测试账号验证固定最终金额、一次完整扣款、延迟完成、首购双事件及退款。同一 Mosaic 构建已具备该渠道的核验能力，同一买家和业务接口复用。两种渠道对等价资金变化返回统一状态和事件语义，渠道专有判断留在适配层。变更构建时记录缺失能力 |
| RevenueCat 移动端 | 先选一个商店跑真实沙箱购买。验收商店先购买后入账、续费、关闭自动续费后到期、恢复购买及退款同步；另一个商店按相同契约独立验收 |
| 跨渠道与异常 | 同一商品在网页和原生购买后可按业务账号查询，原商户或商店归属可追溯。并发通知和多连接别名下同笔资金只入账一次。独立的重复收款留账并转核对，只履约一次。陌生商品、买家或证据不足进入待核对 |
| 正式启用与首笔结算 | 核对正式商户、商品、获准结账域名和默认付款链接。首次结算按打款批次核对报表与商户银行到账 |
| 业务服务端 API | 工作区外的服务核实一笔已支付订单，自定义后台读取同一订单时间线并申请退款或补查。验证证据未确认时保持待处理，同一退款请求重试复用原操作，跨应用及跨环境访问、越权字段导出、直接改付款状态、未认证操作员和超范围 Provider 通知均被拒绝，日志不含渠道密钥及票据 |

RevenueCat 接入可与网页渠道验证并行。使用实际商店沙箱确认购买、续费和恢复行为，RevenueCat Test Store 用于前期调试。启用移动链路前确认测试 App、商店凭据、Webhook 功能可用和项目的恢复策略。 [RevenueCat 沙箱测试](https://www.revenuecat.com/docs/test-and-launch/sandbox) · [Webhook 配置与支持范围](https://www.revenuecat.com/docs/integrations/webhooks)

## 6. 独立 Package 设计

首期在 workspace 内开发四个独立的 TypeScript package，名称暂定。一个 Package 可以交付多个逻辑模块。包的边界用公开导出、依赖和独立安装验证。运行时分为 Mosaic 商业服务和独立的 Paddle Provider 服务。Mosaic 维护自己的商业记录、收件箱和待发事件事务，Provider 服务维护渠道操作记录和外部通知收件箱。 [分层与模块映射](#10-分层架构与模块依赖)

| Package | 公开职责 | 依赖方向 |
| --- | --- | --- |
| `commerce-contracts` | 商品、价格、订单、订阅、付款、退款等业务 DTO 与履约事件。服务端管理 API 发布版本化的请求及响应结构。用独立导出提供 Provider 网络协议、统一查询结果、资源快照、标准事件与结账动作 Schema | 通用类型和可序列化 Schema。网络协议可用于其他语言 |
| `commerce-core` | 商品和价格管理、订单快照、收款入账、退款预留、订阅账期、幂等与履约事件。定义 Provider 能力、交易证据、事务存储和事件交付接口 | 依赖公共契约，接收宿主提供的实现 |
| `commerce-provider-paddle` | `./server` 供 Paddle 独立服务组装渠道调用、状态与错误映射、验签及标准事件。 `./web` 供该服务的网站打开 Paddle Checkout | 服务端使用 Provider 网络协议和 Paddle Node SDK。浏览器入口使用 Paddle.js |
| `commerce-web-sdk` | 查商品、发起或恢复结账、查询订单与订阅。接收 API 传输与会话配置，可从独立网页调用 | 依赖业务公共契约和 Mosaic API |

Mosaic 宿主把应用身份转换为核心使用的应用和购买人引用，解析受授权的商户连接，注入存储、队列与通用 Provider HTTP 客户端，运行标准事件入口和统一结账入口。Shell 按需加载 Web SDK 并为其提供 Portal API 访问。业务只处理明确版本的交付引用和履约事件，并用稳定标识关联自己的权益记录。

核心定义各能力的输入、结果和不确定状态。渠道适配器返回统一候选状态、外部对象引用和必要核验字段，核心基于验证器确认后的事实关联合适的订单、区分订阅首购和续费，并决定是否写入账本和履约事件。持久化实现必须能在同一事务提交收款与待发履约事件。外部调用超时后的恢复规则由核心和适配器共同完成，核心保存操作意图与结果，适配器负责渠道操作和查询。宿主装配可信交易证据接口，核心基于通过验证的事实推进状态。

后续的 Stripe、微信支付和 RevenueCat 可部署自己的服务，再声明网页结账、原生购买同步、自动续费或退款能力。Mosaic 可提供各渠道的实现包，也支持开发者直接实现公开网络协议。公开 API、Provider 协议和履约事件各自按版本演进。

**可移植性验收。** 从仓库打包后，在干净项目中仅安装产物及声明的依赖。最小服务端使用事务存储和测试 Provider 驱动同一套用例，再用 Paddle 适配器通过同一份契约验收。验证重放、创建结果未知、部分退款和业务回执。独立 Web 页面用 SDK 完成下单与回跳恢复，检查浏览器构建产物的依赖。源码仍可在 Mosaic workspace 内维护。未来开源的许可、发布范围和版本支持策略待定。

## 7. 开源项目调研

2026-12-15 核对了公开文档、许可证和 `revenue-sdk` v0.6.0 的 Paddle 源码。本轮候选可复用渠道 API，或为商业建模和跨端订阅提供参考。已核实的项目中暂未找到可直接覆盖 Mosaic 本地商品与订单、Paddle 锁定交易与退款、C 端回跳和可追踪业务履约的方案。

| 项目 | 已核实的能力与边界 | 本期取舍 |
| --- | --- | --- |
| `revenue-sdk`（MIT） | TypeScript 统一接口覆盖 Paddle、Stripe 等五个渠道。支持商品与价格查询、结账、订阅、账单历史、Webhook、能力声明及内存测试适配器。统一 `Order` 对应 Paddle Transaction、Stripe Invoice 等外部记录，沿用各自的渠道 ID | 最接近我们的 Provider 层。参考能力声明、订阅状态及测试适配器设计。 [仓库](https://github.com/capawesome-team/revenue-sdk) · [订单语义](https://revenue-sdk.dev/docs/concepts/orders/) · [能力矩阵](https://revenue-sdk.dev/docs/reference/capability-matrix/) |
| Medusa（核心 MIT） | 提供商品、订单与 Payment Module Provider。官方 Stripe 支付模块和订阅接入配方各有职责，订阅需要按业务实现模块或接入渠道订阅 | 参考商品、订单与支付模块的边界。 [仓库](https://github.com/medusajs/medusa#license) · [订阅配方](https://docs.medusajs.com/resources/recipes/subscriptions) |
| Kill Bill（Apache-2.0） | 自托管目录、订阅、账单及支付引擎，带渠道插件。官方示例由 Kill Bill 管理月付计费，再经 Stripe 插件支付 | 参考账期、账单和支付分层。Mosaic 首期委托 Paddle 计费并同步结果。 [仓库](https://github.com/killbill/killbill) · [Stripe 月付示例](https://docs.killbill.io/latest/stripe_plugin) |
| RevenueDot（服务端核心 AGPL-3.0，客户端按各包许可） | 自托管的跨端订阅项目，覆盖收据核验、用户归并和权益。项目状态页记录了真实 iOS 沙箱购买，Paddle 路径验证使用 API 模拟，尚无真实购买记录 | 作为原生订阅的备选调研，参考购买归属和恢复流程。 [验证状态](https://github.com/revenuedot/revenuedot/blob/main/docs/STATUS.md) · [许可](https://github.com/revenuedot/revenuedot/blob/main/LICENSING.md) |
| UnifyPayment（npm 发布包 ISC） | TypeScript 库统一多渠道建结账与验签。仓库的测试矩阵中 Paddle 两项均未标记测试通过 | 参考轻量入口。 [仓库与测试矩阵](https://github.com/sakibhasandev/unify-payment#providers) · [npm 发布包](https://www.npmjs.com/package/@unify-payment/node) |

### 首期 Paddle 选型

`revenue-sdk` v0.6.0 的 Paddle 实现能创建带订单关联数据的基础交易，也能把 `transaction.completed` 转成统一付款事件。创建接口未提供账单地址或锁为 `billed` 的字段，订单列表限定 `completed`，因此无法通过该列表补查创建超时后可能仍处于待付款状态的交易。退款读取只有交易级汇总，逐笔 Adjustment 的创建、审核状态查询和通知映射需另行接入。 [Paddle 适配器源码](https://github.com/capawesome-team/revenue-sdk/blob/v0.6.0/src/providers/paddle/index.ts) · [Webhook 映射源码](https://github.com/capawesome-team/revenue-sdk/blob/v0.6.0/src/providers/paddle/webhooks.ts)

首期建议 **直接复用 Paddle 官方 Node SDK（Apache-2.0）作为 `commerce-provider-paddle` 的内部依赖**。它提供 Transaction 创建、更新、列表查询，Adjustment 提交和查询，以及原始 Webhook 验签。Mosaic 维护商品与订单标识、商户范围、入账、恢复和履约。后续渠道若能使用统一库降低维护量，可以在各自适配器内部引入，并用相同契约用例验证。当前结论来自源码和文档。锁定交易后的一次性付款、订阅首购续费、部分退款和异常补查仍需 Paddle 沙箱实测。 [Paddle Node SDK](https://github.com/PaddleHQ/paddle-node-sdk) · [交易锁定与结账](https://developer.paddle.com/build/transactions/pass-transaction-checkout/)

## 8. 六个视角的业务闭环

首期从商品发布到业务履约已有设计。先让六个角色在 Mock 环境走同一笔订单，取得业务回执、异常处理结果和逐笔核对记录。Paddle 渠道行为及生产到账待后续验收。

六张时序图以 Morphix 的一次性 Token 包为主线。订单号关联渠道交易和业务回执，打款参考号用于核对商户到账。 [离线 HTML 时序图](PADDLE_PAYMENT_DESIGN_REPORT.html#journeys)

### 用户视角

```mermaid
sequenceDiagram
  participant U as 用户
  participant B as 业务页面 / SDK
  participant M as Mosaic
  participant P as Paddle 服务与收银台
  participant F as Morphix 后端
  U->>B: 打开商品页
  B->>M: listProducts 查询可售商品与价格
  M-->>B: 返回商品、价格、币种和收费周期
  B-->>U: 展示商品、权益说明和可选价格
  U->>B: 选择 Token 包价格，点击购买
  opt 尚未登录
    B-->>U: 引导登录并保留购买选择
    U->>B: 登录后继续购买
  end
  B->>M: startCheckout 提交选定价格
  M->>M: 校验价格并保存订单快照
  M->>P: 创建或恢复结账会话
  P-->>M: 返回结账跳转动作
  M-->>B: 经 Mosaic 结账入口跳转收银台
  U->>P: 填写必要的账单资料
  P->>P: 创建并锁定 Paddle 交易，回读报价
  P->>M: checkout.prepared 提交交易及最终报价
  M-->>P: 核对冻结条款，保存并确认报价
  P-->>U: 展示最终应付金额
  U->>P: 确认金额并付款
  par 服务端确认与交付
    P->>P: 验签并映射成标准付款事件
    P->>M: 投递标准付款事件
    M->>P: 查原账号实际收款
    P-->>M: 返回统一付款快照
    M->>M: 比对已批准报价并原子入账
    M->>F: 发送付费履约事件
    F-->>M: 发放一次 Token 后提交回执
  and 用户返回
    P-->>U: 引导回到业务订单页
    U->>B: 查看原订单或稍后重新打开
    B->>M: 恢复回跳或从本人订单找回
    M-->>B: 返回当前付款与交付状态
    B-->>U: 展示待确认、交付中或已交付
  end
  B->>M: 刷新同一订单
  M-->>B: 返回已付款及业务完成回执
  B-->>U: 显示已交付
```

### 管理员视角

```mermaid
sequenceDiagram
  participant A as 平台管理员
  participant M as 商户管理员
  participant G as 商品管理员
  participant B as Mosaic 后台
  participant P as Paddle 服务
  A->>B: 注册 Provider 服务及结账域名
  B->>P: 校验协议、能力和测试回调
  P-->>B: 返回校验结果
  B-->>A: 提供验证记录并开放测试
  M->>P: 连接自己的 Paddle 商户账户
  P-->>B: 登记账号、环境与连接引用
  A->>B: 核验取证能力，审批正式入账资格
  M->>B: 将收款连接授权给 Morphix 应用
  G->>B: 新建 Token 包和价格，选择收款连接
  B->>P: 发布或绑定渠道价格
  P-->>B: 返回销售项和价格校验结果
  alt 价格与能力匹配
    B->>B: 上架该价格
    B-->>G: 显示商品可售
  else 价格或能力有差异
    B-->>G: 显示具体差异，等待修复后重验
  end
```

### 业务开发者视角

```mermaid
sequenceDiagram
  participant D as 业务开发者
  participant W as 业务前端
  participant M as Mosaic
  participant B as 业务后端
  participant L as 业务权益库
  D->>W: 接入商品展示、购买和订单恢复 SDK
  D->>B: 接入事件、服务端查单及回执
  W->>M: 查询可售商品并发起购买
  M->>B: 推送已核验的付款事件
  B->>M: 按订单明细查询当前履约快照
  M-->>B: 返回版本、购买条款、实收及已生效调整
  B->>L: 按明细或账期串行应用最新事实并保存回执
  L-->>B: 返回实际发放或已有发放记录
  B->>M: 提交交付结果和业务记录引用
  W->>M: 用户返回或打开订单时查询
  M-->>W: 返回交付状态
  opt 原交易退款
    M->>B: 推送已核验的退款结果
    B->>M: 读取同一明细或账期最新快照
    B->>L: 按最新事实和业务规则更新权益
    L-->>B: 返回调整结果
    B->>M: 提交调整回执
  end
```

### 支付扩展开发者视角

```mermaid
sequenceDiagram
  participant D as 扩展开发者
  participant P as 独立 Provider 服务
  participant C as 渠道沙箱
  participant M as Mosaic
  participant A as 平台管理员
  D->>P: 实现统一查询、Webhook 状态映射与渠道动作
  D->>A: 提交服务地址、版本及结账域名
  A->>M: 注册待验证服务
  M->>P: 握手及验证沙箱连接
  M->>P: 以稳定操作标识创建测试结账
  P->>C: 发起测试交易
  C-->>P: 发送测试付款通知
  P->>P: 验签并保存渠道事件
  P->>M: 发送认证的标准付款事件
  M->>P: 核验查单与 Webhook 状态一致，验证超时和退款
  M-->>A: 返回接入验证结果
  A->>M: 开放测试连接
  M->>M: 核对正式连接的收费、动作和可信验证器
  M-->>D: 返回测试与正式准入结果
  Note over M,P: 新路由用于新订单，历史订单仍走原连接
```

### 产品运行视角

```mermaid
sequenceDiagram
  participant O as 运营
  participant M as Mosaic 运行后台
  participant P as 原 Provider 服务
  participant B as 业务后端
  M-->>O: 提示付款待确认或业务回执超时
  O->>M: 定位商户连接、订单和待处理记录
  alt 付款或关单结果未知
    O->>M: 按原订单发起补查
    M->>P: 核实原账号交易与关单状态
    P-->>M: 返回统一快照与证据引用
    alt 原交易已核实不可再收款
      M->>M: 保留证据并释放原尝试
    else 已收款或仍未知
      M->>M: 核对实收或保持待核对
    end
  else 已付款但交付未完成
    O->>M: 申请重投原履约事件
    M->>B: 复用原履约标识重投
    B-->>M: 返回实际处理结果或确认接收
    opt 回执再次超时
      M-->>O: 创建待处理记录并分派负责人
    end
  end
  opt 连接持续异常
    O->>M: 暂停该连接接收新订单
    M-->>O: 仍提供在途交易与售后处理
  end
  M-->>O: 展示更新结果、责任人和复核证据
  O->>M: 确认已恢复或保留待跟进
```

### 客服与财务对账视角

```mermaid
sequenceDiagram
  participant K as 客服
  participant M as Mosaic 订单后台
  participant D as Morphix 后端
  participant P as Paddle
  participant F as 财务
  participant B as 银行流水
  Note over K,M: 客服收到用户提供的订单号
  K->>M: 查看付款、履约与退款时间线
  M-->>K: 返回渠道交易引用和业务回执
  opt 交付或权益处理待核实
    K->>D: 凭订单号核对业务记录
    D->>M: 补交业务处理结果
    M-->>K: 更新交付或售后进度
  end
  K->>K: 向用户说明结果，记录处理结论
  Note over P,B: 财务按商户与打款批次独立对账
  F->>M: 获取原付款、退款和调整记录
  F->>P: 获取渠道交易与结算报表
  F->>B: 核对结算币种和实际到账
  alt 匹配一致
    F->>M: 登记核对完成及打款凭据
  else 存在差异
    F->>M: 登记差异、负责人及待查证据
  end
```

### 三次交接分别完成

- **付款确认到业务交付。** Mosaic 按已核验的渠道事实记为已付款，保存待发履约事件。业务若先接收后异步处理，可先确认接收，随后通过授权回执接口提交结果、完成时间和业务记录引用。接收确认后持久化回执期限，订单显示交付中。到期补查业务结果或按原履约标识重投。超过重试预算仍无结果时转给负责人员，保留原订单和付款状态。付款、退款、拒付及冲正共享同一明细或账期的履约版本。业务串行读取并处理当前快照，同一状态重复通知复用原处理结果。 [履约并发规则](#履约通知乱序与回执恢复) [Paddle 通知投递语义](https://developer.paddle.com/webhooks/about/how-webhooks-work/)
- **续费和取消到业务状态。** 每期确认收款后创建关联原订阅的续费订单，业务按账期执行一次处理。扣款失败时显示欠费状态，向经授权的买家提供仅用于原订阅的更新付款方式入口。Paddle 认证客户门户属于客户级会话，订阅深链接用于导航；只有渠道客户范围与业务授权范围一致时才发出完整门户会话。 [Paddle 客户门户范围](https://developer.paddle.com/api-reference/customer-portals/create-customer-portal-session/)补缴关联原续费账期。业务决定过期或宽限策略。用户请求期末取消后，只有渠道确认计划才展示生效日。渠道拒绝或结果不确定时可查原订阅并向用户显示实际结果。业务按确认生效的状态更新服务。 [Paddle 取消订阅](https://developer.paddle.com/build/subscriptions/cancel-subscriptions/)
- **退款到资金和权益结果。** 用户可通过订单联系支持或使用业务提供的退款入口。业务结合权益使用情况决定是否申请、金额与后续权益动作。Mosaic 在原付款上提交并跟踪渠道结果。用户分别看到渠道退款状态和业务处理进度，渠道已批准的退款仍可能需要原支付方式处理。业务在实际完成权益调整或按规则确认无需调整后提交回执。 [Paddle 退款流程](https://developer.paddle.com/build/transactions/create-transaction-adjustments/)

### 客服处理与财务对账

| 客服或运营拿到的信号 | 负责人及处理 | 关闭条件 |
| --- | --- | --- |
| 用户说已扣款，订单仍待确认 | 客服定位订单与支付尝试，运营或 Provider 服务按原连接补查并走标准入账流程。确认不了时把案件留为待核对 | 有可信收款或失败凭据，订单和用户可见状态同步 |
| 订单已付款，用户没有收到 Token | 客服查看送达与业务完成记录，授权运营按原履约标识重投，业务修复并回执 | 查到同一笔发放的业务记录，用户可见结果更新 |
| 退款审核中或资金已退、权益待调整 | 客服可见资金和业务两条进度。运营核对原交易及退款状态，应用处理 Token 余额并回执。失败或拒绝结果记录原因 | 原交易能查到渠道最终退款结果与业务处理记录，并向用户给出对应解释 |
| 渠道报表与 Mosaic 或银行到账不符 | 财务记录环境、账号、交易或打款参考、差异金额与币种，补查或转有权限的负责人 | 修复后复核一致，或保存已批准的差异解释与原始证据 |

客服在应用授权范围内按订单号或渠道交易号查看时间线。补查、重投和退款申请使用各自授权的入口，记录操作者和原因。资金状态以可信渠道证据更新。权益处理以业务回执更新。客服案件可以独立跟踪，商户打款对账按批次办理。

财务先做逐笔匹配，用原商户账号、环境和 Transaction / Adjustment ID 核对付款、退款和拒付。再按商户账号、打款参考号和结算币种，用结算报表与银行实际到账匹配，区分税、费用、退款、拒付和汇兑造成的差异。首期可手工核对并登记证据和结论。Paddle 沙箱可以验证订单与渠道交易、退款记录一致，真实商户到账需在正式环境验收。 [Paddle 结算对账报告](https://developer.paddle.com/build/reports/payout-reconciliation/) · [Paddle 沙箱能力](https://developer.paddle.com/sdks/sandbox/)

### 验收怎样证明闭环

| 阶段 | 验收证据 |
| --- | --- |
| 首笔 Mock 订单 | 用一个订单号关联发布价格、模拟渠道交易、Mosaic 入账、Morphix 发放回执和用户查询结果 |
| 异常演练 | 模拟回调遗漏、回跳丢失、业务接收后无回执与并发重复发送。客服能定位卡点，运营沿同一操作或履约标识补偿，用户最终查到正确结果。无法补查时能记录证据和负责人 |
| 订阅与退款 | 在 Mock 环境从月付首购跑到续费、扣费失败、原账期补缴和期末取消。选择已使用部分 Token 的订单退款，核验标准退款状态及业务调整回执 |
| 动态接入 | 后台启用独立测试 Provider，业务与 Mosaic 沿用同一构建。切换新订单路由后原订单还能查单和退款 |
| Paddle 沙箱 | Mock 通过后，用同一套业务接口验证真实渠道的报价、结账、逐笔实收、关单、续费和退款状态 |
| 正式结算 | 已获准的商户账号产生真实结算批次，财务从渠道报表追到银行到账和原交易，差异有证据和处理结论 |

## 9. 业务服务端与自定义管理后台

**商业 HTTP API 是公开接入契约。** C 端 SDK 面向买家。业务服务端用服务身份核实订单、处理履约、读取订阅及退款。定制管理页面经过业务后台服务调用 Mosaic，可使用自己的页面、搜索和审批流程。Mosaic 默认后台与定制后台复用同一套商业用例和授权规则。JavaScript 项目可在现有 Server SDK 的接入方式上提供商业 API 薄封装，其他语言直接调用版本化 HTTP API。独立部署可替换身份接入。 [Mosaic Server SDK 的服务身份与委托说明](../../packages/server-sdk/README.md#service-identity)

### 开放哪些能力

以下路径相对于拟定的 `/commerce/v1` 前缀，用于讨论契约。

| 能力 | 首期操作 | 响应和边界 |
| --- | --- | --- |
| 订单核实 | `GET /orders/{orderId}`，授权范围内按事先登记的业务引用查订单 | 按授权返回应用及应用内购买人引用、订单明细与价格版本、数量、币种、锁定应付、已确认实收、渠道确认和最近核实时间。付款、退款、履约状态各自呈现 |
| 订单管理与客服 | `GET /orders`、`GET /orders/{orderId}/timeline` | 按订单号、业务引用、应用内买家、时间和状态筛选，游标分页。详情关联订阅账期、退款、履约回执和授权范围内的外部交易引用。只返回用于管理的字段 |
| 订阅与退款 | 查询订阅和退款，`POST /subscriptions/{subscriptionId}/cancel`、`POST /payments/{paymentId}/refunds` | 取消返回渠道确认的计划和生效时间。退款在原付款下按授权提交金额、明细和原因，先返回请求标识与当前状态，随后可查询渠道结果 |
| 履约 | 接收 Mosaic 业务事件，`GET /fulfillment-units/{unitKey}` 获取完整快照，`POST /fulfillments/{fulfillmentId}/receipts` | 业务在实际处理完成后提交结果、完成时间、业务记录引用。失败也可回报，回执包含已处理的版本。重复提交沿用原履约标识和对应版本 |
| 运营补偿 | `POST /orders/{orderId}/recheck`、`POST /fulfillments/{fulfillmentId}/retry`、`GET /operations/{operationId}` | 获授权的补查按原商户连接调用 Provider，再走相同的核验入账流程。重投复用原事件及履约标识。异步动作以操作记录返回处理进度和结果 |
| 商品与收款配置 | 管理本应用商品与价格版本，发布、校验渠道价格，查看可用的商户连接 | 应用可处理自己的商品、价格映射并使用已授权连接。平台管理员注册服务并审批正式资格，商户管理员在自身收款账户范围授权应用 |
| 对账数据 | 在授权商户范围查询或导出已确认的交易、退款与调整 | 适合自建客服与财务页面。平台按财务权限提供已具备的打款和结算信息。首期可人工核对渠道报表，自动化批次对账在有实际结算数据后验收 |

### 订单如何核实

业务服务端可以在收到 Mosaic 事件后，或在用户从结账页返回后，使用业务服务凭据读取同一份订单快照。核对当前授权应用和已知的业务购买引用、购买人、商品及价格版本，再用对应的付款记录核对锁定应付、实收和币种。若浏览器回跳早于支付通知，读取结果为待确认。需要最新渠道证据时走单独授权的补查操作。

付款确认来自 Mosaic 已核验和落库的付款事实。订单读取响应可以同时显示历史收款成功、部分或全额退款、拒付及交付进度。业务收到付费事件后，根据当前交易和退回事实执行自己的交付规则，使用稳定的履约标识去重，并提交结果。一次查询反映已保存的事实和核实时间，后续退款等变化通过事件和再次查询同步。 [Paddle 交易完成事件](https://developer.paddle.com/webhooks/transactions/transaction-completed/)

```ts
// 通知已验签。业务对同一订单明细或账期按同一交付单元串行处理。
const unit = event.fulfillmentUnitKey
await business.serialFor(unit, async () => {
  const snapshot = await commerce.fulfillments.getSnapshot(unit)
  if (snapshot.revision < event.revision) return retryAfterSnapshotIsCurrent(event)

  await business.transaction(async tx => {
    const applied = await tx.getAppliedFulfillment(unit)
    const receipt = applied?.revision >= snapshot.revision
      ? applied.receipt
      : await tx.applyBusinessRulesAndRecordRevision(unit, snapshot)
    await tx.enqueueReceiptOnce(event.fulfillmentId, receipt)
  })
})
```

### 定制后台的权限与操作记录

- 服务凭据标识调用服务和目标 API。Mosaic 由当前授权确定应用、环境和允许的商户连接，再校验操作权限、目标订单或订阅的归属及可返回的字段。浏览器用业务账号访问业务后台服务，服务凭据只在服务器持有。
- 后台人员操作退款、取消、补查、重投或价格发布时，同时校验受信任的操作员身份及其当前权限。业务定时任务可用单独授权的服务身份提交履约回执或查询。展示权限、变更权限和财务导出权限可以独立授予。 [OWASP 对象授权](https://owasp.org/API-Security/editions/2023/en/0xa1-broken-object-level-authorization/) · [功能授权](https://owasp.org/API-Security/editions/2023/en/0xa5-broken-function-level-authorization/) · [字段授权](https://owasp.org/API-Security/editions/2023/en/0xa3-broken-object-property-level-authorization/)
- 管理 API 提供明确的业务动作。付款与退款由核验用例依据可信交易证据推进，履约结果由对应业务回执推进。补查、重投和后台操作都校验相同的状态迁移规则。写入记录服务、操作者、目标、原因、请求标识和结果。退款、重投等可重试动作按作用域接受幂等标识。相同标识与同一请求返回原结果，内容变化时返回冲突。

**验收。** 用一个独立业务后台，在不接触 Provider 凭据的情况下查单、回写履约结果、展示订单时间线并提交一笔授权退款。模拟支付回跳早于通知、已付款后部分退款及管理员重试，确认视图一致。再验证其他应用的订单只能由其获准服务查看，客服只读、退款执行和财务导出使用独立权限。

## 10. 分层架构与模块依赖

**分层说明一次请求在哪处理，模块说明哪个代码单元维护规则与数据，Package 说明如何构建和分发。** 首期用两个部署单元运行。Mosaic 商业服务部署各商业模块、统一 API 和结账入口。独立 Paddle Provider 服务部署渠道协议、渠道调用、通知处理及 Paddle 结账页。两者通过 HTTPS 和认证的标准事件通信。 [HTML 分层与职责](PADDLE_PAYMENT_DESIGN_REPORT.html#architecture) · [模块依赖图](PADDLE_PAYMENT_DESIGN_REPORT.html#modules) · [Package 映射](PADDLE_PAYMENT_DESIGN_REPORT.html#packages)

### Mosaic 服务内怎么分层

| 层 | 组成 | 依赖方向 |
| --- | --- | --- |
| 入口层 | 买家 API、管理 API、统一结账与回跳入口、Provider 标准事件入口、后台任务入口 | 认证调用方、校验请求并进入应用用例。由用例决定如何更新商业状态 |
| 应用层 | 商品发布、下单结账、渠道事实处理、订阅与退款操作、履约投递与回执、客服和对账 | 编排领域模块，依赖商户路由、事务存储、Provider 调用、可信交易证据、查询和消息投递的接口 |
| 领域层 | 商品价格、订单及结账尝试、付款及退款、订阅、履约 | 各模块持有本域规则与状态。用例通过稳定 ID、订单快照或已核验事实传递关联数据 |
| 基础设施与集成 | Portal 与身份集成、Provider 注册和路由配置、可信证据验证器、SQL 存储、收件箱与待发事件、Worker 和通用 Provider HTTP 客户端 | 宿主实现并注入应用所需接口。HTTP 客户端按已获准的连接调用远端服务，SQL 实现负责事务提交 |

### 运行职责和数据所有权

| 运行方 | 负责 | 保存的证据或数据 |
| --- | --- | --- |
| 业务应用 | 商品展示、通过 Mosaic SDK 发起购买。业务后端决定 Token 或功能如何发放、消耗和调整 | 权益与用量、交付结果及业务回执 |
| Mosaic 商业服务 | 商品上架与价格条款、商户授权及购买路由、订单、入账、订阅状态、退款预留、履约投递与核对 | Mosaic 购买快照、付款与退款记录、订阅历史、业务回执和对账结果 |
| 独立 Provider 服务 | 处理商户凭据和渠道配置、发布或核对渠道价格、创建会话及托管渠道页面、调用渠道接口并统一查询与 Webhook、支付和退款状态、订阅变更及操作结果 | 渠道操作标识、外部交易引用、结账会话、通知证据和事件重试进度 |
| 上游 Paddle | 提供收银台，处理实际收款、自动扣款、渠道税费、退款审核和商户结算 | Paddle 交易、订阅、Adjustment、账单与结算报表 |

### 逻辑模块如何依赖

| 领域模块 | 模块拥有的数据和规则 |
| --- | --- |
| 商品与价格 | 商品、价格版本、上线状态及对买家的报价条款 |
| 订单与结账尝试 | 购买快照、购买人、原渠道连接引用、活动结账尝试、已批准报价和状态 |
| 付款与退款 | 已确认收款、手续费及相关证据引用、原交易退款、退款预留和拒付记录 |
| 订阅 | 渠道订阅绑定、已付账期、续费和取消生效时间 |
| 履约 | 履约标识、待发通知、投递状态、实际完成结果和业务回执 |

五个领域模块由应用用例组装。它们通过稳定引用、快照和已核验事实交换信息。商户连接与路由配置由宿主模块维护，售后与对账由应用用例和只读查询组成。

| 应用用例 | 使用的领域模块 | 使用的接口和结果 |
| --- | --- | --- |
| 商品发布与可售校验 | 商品与价格 | 商户路由、Provider、事务存储。校验并记录各连接的价格可售结果 |
| 创建订单与结账 | 商品与价格、订单与结账尝试 | 商户路由、Provider、事务存储。冻结价格和连接，创建或恢复结账会话 |
| 收款与续费入账 | 订单与结账尝试、付款与退款、订阅、履约 | Provider 查询、可信证据接口、事务存储。标准事件和主动补查汇入同一核验用例，订单更新、收款记录、履约版本与待发履约在同一事务提交 |
| 退款与售后 | 付款与退款、订阅、履约 | Provider、事务存储。按原连接办理退款或取消，通知业务并读取处理结果 |
| 履约与对账 | 订单与结账尝试、付款与退款、订阅、履约的查询视图。写入回执由履约模块处理 | 查询、事件投递、事务存储。异常补查走原入账用例，重投复用原履约标识 |

Provider 服务内部有四组逻辑模块。**协议 API** 处理已认证命令、能力协商与查询。**结账页面** 处理渠道界面和回跳。**渠道操作与存储** 执行渠道命令、查询和操作恢复，维护共享的状态、字段及错误映射。**Webhook 与事件投递** 验签、持久化、调用同一映射规则生成标准事件，再可靠投递给 Mosaic。状态映射属于渠道适配模块，可供可信验证器复用。

### 模块与 Package 的映射

| Package | 交付的逻辑模块或契约 | 直接依赖与装配位置 |
| --- | --- | --- |
| `commerce-contracts` | 业务 HTTP API 类型和 Schema、履约事件、Provider 网络协议 | 共享契约。可由浏览器、Mosaic 服务和 Provider 服务分别使用 |
| `commerce-core` | 商品发布、结账、入账、退款、履约、对账用例与五个领域模块。定义业务所需接口 | 依赖 `commerce-contracts`。由 Mosaic 宿主装配 SQL、商户路由、通用 HTTP 和事件投递实现 |
| `commerce-provider-paddle` | Paddle 渠道调用、统一查询和状态映射、Webhook 验签与事件转换、Paddle 收银台集成 | `./server` 使用 `commerce-contracts` 的 Provider 协议和 Paddle Node SDK。 `./web` 使用 Paddle.js。由独立服务装配协议路由和操作存储 |
| `commerce-web-sdk` | 商品查询、购买启动、订单与订阅查询、回跳恢复 | 依赖 `commerce-contracts` 的业务 API 契约。由业务浏览器安装，经 HTTP 调用 Mosaic |

Mosaic 宿主依赖 `commerce-core`，Paddle 宿主依赖 `commerce-provider-paddle`。运行时通过 `commerce-contracts` 所定义的 Provider 网络协议交换数据。新供应商实现同一协议并单独部署，通过后台注册和商户授权即可在测试环境使用已有的结账动作。启用正式交易需逐连接通过证据核验。

## 11. 交易证据、权限与数据边界

### 哪些信息可以确认入账

| 来源 | 可确认什么 | 后续处理 |
| --- | --- | --- |
| 买家浏览器回跳、渠道客户端事件 | 用户完成了页面操作 | 按当前用户授权查询订单 |
| 经过认证的 Provider 标准事件 | 由哪个服务为哪个连接提交了标准候选事实 | 落入收件箱并按该连接的政策核对上游证据 |
| 首期 Mosaic 自营 Paddle 服务 | 在原账号和环境下查询上游对象，通过同一转换规则给出标准状态和必要证据 | Mosaic 核对交易归属、报价或账期及实收，再按领域规则更新资金记录 |
| 外部 Provider | 可以提交候选事件或报价，触发校验 | 正式默认使用 Mosaic 控制的受限上游查询。仅当上游原始通知直达可信入口、具备完整证据且满足 Mosaic 独占密钥或可独立验真的上游非对称签名条件时，才批准以通知作为证据来源 |
| 业务履约回执 | 对应业务处理的结果 | 仅更新绑定应用的履约记录 |

**分别核实资金和订单归属。** 独立直查核对原账号、环境、资金对象、实收、币种与状态。网页首购还需核对付款前在 Mosaic 登记且不可跨单复用的交易绑定，包括应用、买家、订单、活动尝试和报价版本。首期由 Mosaic 自营服务可信创建并登记交易。外部服务须通过 Mosaic 控制的会话初始化、上游支持的受保护关联，或具有同等保证的渠道机制证明该绑定。外部 Provider 自报的交易号、可改的上游 metadata 和金额一致只能用于定位候选交易。续费凭原已核实的订阅、该期账单和实际资金对象关联，原生凭已配置商店和账户归属及已验真的购买建立订单。一个外部资金对象不得跨订单或应用重新绑定。受限上游直查须通过绑定账号的凭据，对照演练同商户的其他应用交易及同价订单。

**证据与渠道操作分开装配。** Mosaic 宿主登记验证器标识、版本、上游账号和适用范围，选择是否使用自营渠道服务或独立验证器，核心只接收核验后的事实。外部 Paddle 商户或 Provider 可在具备权限时读取通知签名密钥，因此即便通知直达 Mosaic，仍要按原账号查询实收。 [Paddle 通知设置权限](https://developer.paddle.com/api-reference/notification-settings/get-notification-setting/)

服务身份绑定 Provider、连接、原商户账号和环境，绑定由 Mosaic 配置解析。请求中的账号与环境只用于核对。测试连接独立授权和存储。渠道能力声明与正式入账资格分别记录。停用新订单路由后，原身份授权须保留在途交易与售后所需的范围。 [Paddle 验签](https://developer.paddle.com/webhooks/about/signature-verification/)

### 确认报价、收款与退款的规则

- **报价交接。** `checkout.prepared` 提交 `orderId`、`attemptId`、商户连接和原账号环境、外部交易号、报价版本、渠道明细引用、数量、币种与金额构成。Mosaic 锁定仍有效且归属当前订单的尝试，核对已可信建立的上游绑定与冻结的商品、价格版本、数量、周期、币种和允许的税费规则，再持久化批准结果。标价、税、折扣、应付分别记录，以最小货币单位表示。相同请求返回原决定，重复版本而内容不同返回冲突。收款核对以付款前已批准的报价为准。若提前收款或出现差异，保留实际资金证据并暂停自动履约。
- **收款与账期。** 付款唯一键为「上游渠道、环境、原商户或商店命名空间、外部交易 ID」，商户连接别名用于授权和路由。首购锁定目标订单，续费按原订阅及确定的账期锁定或创建唯一续费订单。在同一事务去重收款、选择唯一履约付款、更新订单并插入待发履约。同一收款重复通知复用原结果。首期仅接受一笔完整实收。若同一订单或账期重复收到足额扣款，后到实收独立留账并转核对，履约仍只有一次。无法对应首期完整支付的合法部分付款转核对，保留原资金分类。先到的续费证据可待归属补齐后处理。状态同步事件及零额的付款方式更新不得触发付费履约。
- **退款及调整。** 退款申请在原付款锁内校验币种、明细、当前可退款额度并预留。同一作用域内相同幂等请求复用原申请，内容变化返回冲突。额度扣除已生效及在途的部分，渠道操作结果未知时保持预留。同步响应、异步通知、主动退款及补查通过同一核验入口，按原渠道命名空间和外部 Adjustment ID 去重。在原付款锁内合并结果，待审核事件不得覆盖已确认状态。拒绝释放预留，批准记入已批准的退款记录，拒付及其合法冲正以独立调整追溯原事实。遇到渠道事实和本地预留冲突时保留实际资金记录，暂停新退款并进入核对。同一笔 Adjustment 的同一个生效结果使用稳定的通知标识。对已关联的明细或账期生成新履约版本，退款与其他资金状态共同进入履约快照。业务按自己的规则处理权益并回执。 [Paddle Adjustment](https://developer.paddle.com/api-reference/adjustments/create-adjustment/)

### 权限、数据与传输

- **权限。** 买家只读写本人获准应用内的订单和订阅。服务按目标应用、环境、原连接、资源归属和具体动作授权。动态注册归平台管理员，应用收款授权归该商户管理员，商品发布归应用商品管理员。客服查单、补查、重投、退款和财务导出分别授权。后台人员身份来自可核验的委托或登录声明，同时校验服务与操作员权限。API 提供具体动作，付款和退款由核验用例推进，履约以对应业务回执推进。 [OWASP REST 安全指南](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html)
- **最小数据。** 给 Provider 的结账请求只含操作及订单尝试引用、授权连接、渠道销售项、数量、金额币种和计费条款。必要账单资料在渠道结账页采集。业务履约只含应用内买家引用、订单明细、交付引用、付款或调整引用、金额币种、账期及结果所需字段。客服看到获授权的状态和交易引用，财务按商户权限获取交易与结算字段。渠道密钥存入凭据库，敏感原始通知限制访问和保留时间。普通日志、追踪和导出只保存可核对的标识与摘要，排除密钥、短期票据、完整地址和原始账单。 [OWASP 日志指南](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html)
- **网络和回跳。** 服务端请求只允许登记并批准的 HTTPS 地址，校验解析结果并阻断内部、保留和元数据地址，禁用自动跟随重定向。浏览器跳转单独校验获准的结账目的地及使用的返回入口，外部托管结账沿批准的跳转路径。Mosaic 交接票据通过 POST 或受限会话传递，单次消费、短时有效并绑定订单、尝试和受众。续费补缴、订单恢复和最终状态查询都经过当前买家授权。 [OWASP 服务端请求防护指南](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html)

### OWASP 是什么

OWASP 全称 Open Worldwide Application Security Project，是推动软件安全的非营利基金会和开放社区，维护免费的安全指南、工具和标准。这里用它的指南来设计和测试具体规则。比如买家已经登录，订单 API 仍要检查这笔订单属于谁。运营有补查权限时可以让系统去核实支付，已付款状态由核验过的交易证据产生。 [OWASP 官方介绍](https://owasp.org/about/)

## 12. 异常状态与终结规则

### 结账尝试的关闭与重开

| 信号或状态 | Mosaic 的动作 | 何时可重开 |
| --- | --- | --- |
| 仍可付款，买家离开或票据过期 | 过期票据失效，继续购买时签发新票据并复用旧尝试。买家明确放弃或到达业务关单期限时，停止本地发放入口并发起原交易的关单操作 | 活动尝试保留 |
| 上游创建或关单结果未知 | 保留原操作、报价和资金引用，按原账号补查。查不到对象、超时或页面已关闭均保留不确定状态。超过重试期限则分派给运营核对 | 原尝试继续占用 |
| 上游证实未创建可付款对象，或原交易已关闭且无法继续付款 | 持久化关单证据和时间，原子释放活动尝试。创建失败证据必须覆盖先前任何结果未知的同一操作 | 订单仍待支付且无在途尝试时，可按相同订单新建尝试 |
| 渠道已收款或迟到实收 | 按原资金键保存真实收款。正常待确认且符合当时报价的原尝试可走标准入账。已核实关闭后出现实收、或已有另一笔完成款时，记录差异并暂停额外自动履约 | 已完成的订单关闭继续购买入口 |
| Paddle 不支持 API 取消该交易 | 将案件交给有权限人员，按原渠道流程核实与处理，避免为订阅欠费另开首购订单 | 原对象有可信终态后按业务操作继续 |

网页首购的预批准规则覆盖正常启动、默认付款链接、已发会话恢复及旧链接重新打开。每次启动按 Mosaic 当前记录验证授权、报价和尝试状态。续费补缴走已核实的原账号、买家、订阅及欠费交易，更新付款方式的零金额交易仅用于更新付款方式。关闭本地入口和撤销上游可付款能力分别处理。 [Paddle 关单限制](https://developer.paddle.com/api-reference/transactions/update-transaction/) · [默认付款链接行为](https://developer.paddle.com/build/transactions/default-payment-link/)

### 退款预留的处理

| 原申请的结果 | 预留与核对 |
| --- | --- |
| 确定未在渠道生成 Adjustment | 在原付款锁内标记本次申请失败并释放预留。仅凭后来一次拒绝响应，无法证明之前的未知请求未提交 |
| 响应丢失或提交未明 | 保留预留和原操作标识，查找能唯一关联的上游结果。等金额的主动退款单独记账，不自动认领本地申请。超过重试期限交财务核对 |
| 有可关联的 Adjustment | 待审核继续占用，明确拒绝释放，批准时将预留转为已退款。核对同时存在的渠道主动退款，余额冲突时暂停新申请 |
| 人工接管 | 运营或财务保存原账户、原交易、原申请、上游证据与复核结论，经同一核验用例关联或终结。无法证明时保留预留与待办。渠道主动退款可单独推进资金记录 |

### 履约通知乱序与回执恢复

- 用订单明细或订阅账期提供稳定的交付单元标识。已核实的实收、退款、拒付及冲正更新该单元的单调递增版本。资金先到而尚无归属时保留原记录，归属建立时把已生效的所有调整纳入第一份可用于履约的快照。更新完整快照和写入待发事件在同一 Mosaic 事务提交。快照对授权业务提供生效的资金事实和购买条款，事件以单元、版本和稳定交付标识提示业务查取。
- 业务对同一单元串行读取并应用当前完整快照，按自己的规则决定发放、调整或无需变更。先收到全额退款再收到旧付款通知时，应能据当前事实确认无需发放。部分退款由业务按自己的规则计算。权益变更、已处理版本和待发回执由业务在同一事务保存。若业务处理后回执丢失，重投复用实际结果，回执记录本次处理的版本并对应原通知。若在业务处理后有更新事实，继续按新版本调整。
- 联验退款先到、重复或并发通知、提交权益后回执丢失，以及业务读取快照后才收到退款的后续收敛。Mosaic 追踪回执和超时，保存业务记录引用。业务累计用量和退款政策保存在自己的系统。

### 正常停用与紧急接管

正常停用关闭新单路由，保留原连接处理在途资金、续费及退款。若 Provider 离线、退出或认证被吊销，先撤销原服务权限并停止新结账。历史记录继续使用原账号、环境和外部交易标识。经商户和平台授权后，Mosaic 可用自己控制的验证器补查，并通过同一上游账号的替代适配器处理售后。暂时没有替代服务时，由获授权人员在渠道后台处理，随后将证据导入原核验流程。售后接管不迁移原渠道订阅。
