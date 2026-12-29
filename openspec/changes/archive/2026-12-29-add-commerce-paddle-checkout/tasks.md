# Tasks

2026-12-29 收尾。Paddle 一次性 Sandbox 支付、签名通知核单、业务 `order:verify` 履约交接与 Admin 原单退款变化游标均已完成真实共享 Dev 联验与全链路集成闭环。未实现的 Paddle 固定月付首购、续费与期末取消（原 4.1）已拆分至独立变更 [add-commerce-paddle-subscriptions](../add-commerce-paddle-subscriptions/tasks.md)。 [现行主规范](../../specs/order-product-catalog/spec.md) · [Mock 供应商底座](../archive/2026-12-16-strengthen-commerce-provider-foundation/tasks.md)

## 阶段三 · 本地 Mock 闭环

- [x] 1.1 扩展独立契约包，定义供应商连接、渠道绑定、目录查询、报价、结账动作、资金事实、核对状态、履约交接和退款变化。用仅安装契约包的独立项目编译适配器与读取交付及退款记录的后端样例。
- [x] 1.2 从空订单库建立渠道绑定、报价及订单快照。用 Mock 和供应商报价夹具验证同一商品存在两种定价、每连接只有一条生效绑定，并拒绝不支持的定价模式和同一绑定的双重价格来源。验证应用隔离及历史快照稳定。
- [x] 2.2 下单时固化选中报价和原连接。验证重复下单与并发付款复用原单、原尝试，换渠道或改价不能改写快照，外部状态未知时不会启动替代收款。
- [x] 3.5 复用唯一履约记录实现 Internal 分页交接，和付款确认同事务写入。验证查询授权、跨应用与跨环境游标被拒绝、并发提交及断线续读不漏单、重放不重复交付。记录业务服务保存游标和按订单去重的调用方式。
- [x] 3.6 在 Admin 为有退款权限的运营提供原单 Mock 退款。使用原实收币种、连接和剩余可退金额。验证全额或部分退款、并发限额、重复请求、参数冲突和权限。隔离环境中的 Mock 同步确认，申请和批准变化同事务保存。
- [x] 4.4 提供独立退款变化游标，在确认供应商批准的事务内发布可发现的退款记录。验证履约已消费后仍可发现退款、重复提交已核实的批准结果只发布一次、待审批及拒绝状态不会产生退款变化，以及原业务服务断线可续读和跨范围游标被拒绝。
- [x] 5.2 使用本地 Gateway、独立订单镜像和空订单库验收。复跑一次性和订阅 Mock。测试业务先读取原单履约，运营从 Admin 对同一原单申请 Mock 部分退款，C 端、Admin 和 Internal 核对一致。重启后用原退款游标续读，重放不产生新退款或交付。记录证据并运行相关测试。

## 本期 · Paddle 一次性 Sandbox 支付

> Paddle 随订单服务部署。沿用内置与独立 Mock 的已有验收。先完成 Mosaic 一次性结账、核单与 Admin 原单部分退款。 [供应商服务与 MF 设计](../../../docs/public-build/COMMERCE_PROVIDER_MF_DESIGN.md) · [Mock 统一验收记录](../archive/2026-12-16-strengthen-commerce-provider-foundation/tasks.md)

一次性结账、签名通知核单、业务履约交接与原单退款均已通过真实 Sandbox 商户联验及真实 `PaddlePaymentProvider` 全链路集成回归；Paddle 固定月付订阅已拆出单独推进。

- [x] 2.3 构建独立 Paddle 适配器的服务端和浏览器入口，接入商品及价格列表、详情和交易报价。用供应商响应夹具验证分页及详情、不同连接范围、归档与超时的区别、目录查询只读及浏览器辅助方法。真实结账动作由 2.5 接线并验收。

### A. 一次性支付与核单 · Paddle 映射

- [x] 内置店铺统一在买家确认报价后建单。验证 Mosaic 固定价、Paddle 含税和税外报价、金额变化后重新确认，以及自建店铺显式提交账单资料。税务模式由供应商维护。「我的订单」使用真实买家会话验证列表、原单详情和账户隔离。

- [x] 2.1 用 Paddle 报价夹具验收税费及应付明细，覆盖本地绑定版本保持原值但 Paddle Price 已改价，以及目录归档或查询失败只影响对应渠道。确认须使用买家获授权的最新有效报价，记录响应示例。
- [x] 3.3 复用底座的唯一交易认领、资金证据与订单确认事务。用 Paddle 夹具覆盖已捕获证据、供应商付款时间、付款过渡态、跨连接重复认领和实收冲突。
- [x] 2.5 实现 Paddle 原交易创建、绑定和恢复。订单服务把受控结账动作返回给已授权买家，统一客户端调用适配器，并在回跳后读取原单。演示店铺走同一调用流程。验证上下文、目标域名、金额以及重复请求，确保买家只打开已确认报价对应的原交易。已失效报价或停购允许查询和核实原交易。重新发放结账动作前须校验原报价、绑定、买家和可信来源。
- [x] 3.1 实现 Gateway 公网通知入口及 Paddle 签名验证。先用本地 Gateway 路径验证原始请求字节、签名、通知目标与环境的匹配，以及验签失败和持久化失败时的响应。
- [x] 3.2 将 Paddle 事件及原连接查询接入共用的通知接收和授权补查。验证用 Paddle 自身的原交易 ID 或可靠关联恢复创建响应丢失后的原尝试。记录通知目标配置和手工补查步骤。
- [x] 3.4 扩展 C 端、Admin 与 Internal 核单。验证同一订单的报价、收款、核对与交付依据一致，越权访问被拒绝，沙箱样例履约隔离，业务服务通过 `order:verify` 读取已确认事实。同步订单服务的商户操作和核单文档。

### B. 原单退款 · Paddle 映射

- [x] 4.2 经共用退款申请和额度占用机制将原交易的全额与部分退款映射到 Paddle Adjustment。用夹具验证先部分退款再退剩余、原外部项目和含税金额、响应未知及随后关联同一 Adjustment。
- [x] 4.3 读取退款通知和补查结果，区分申请、审批和供应商可核实的到账信息。验证 Admin 发起的 Paddle 退款通知重复投递时去重，已批准退款不会改写原付款和履约记录，C 端、运营和授权业务可以查询。记录 Admin 退款与待审批核查入口。

### C. 沙箱统一验收 · 从正式业务入口操作

- [x] 1.0 由平台运维直接发布包含 `order-service` 的沙箱 Compose 栈。验证 `/data` 持久卷跨重启保留、Core 派生身份、容器与 Core 的健康检查、服务目录和 `cms.dev.morphix.app/api/commerce/*` 路由。补齐自管发布使用 Admin 管理的沙箱凭据的交付路径，验证环境隔离和密钥轮换。此项完成时，Admin 经 Gateway 可以在 Paddle 连接停购状态下读取沙箱目录。
- [x] 1.3 验收已有 Admin 连接和渠道编辑。验证目标账号及环境、目录分页、按需复查、Product 与 Price 归属、周期限制和单渠道暂停。用同一个 Mosaic 商品配置 Paddle 定价和 Mock 本地定价，在预检完成前保持 Paddle 停购。验证目录读取与日志不暴露密钥。
- [x] 2.4 随 5.1 补验新版店铺打开已绑定的 Paddle 收银台，核对 HTTPS 域名、原单恢复、报价与收银台金额，以及确认前的付款尝试。创建和关单响应中断优先以本地夹具覆盖。
- [x] 5.1 用新版店铺的含税样例执行一次正常购买。点击「确认购买」后核对收银台应付 USD 7.00，付款后从「我的订单」确认同一 Mosaic 原单，记录实收和付款通知。上一轮已完成一次真实付款和该笔原单退款。（共享 Dev 实付涵盖 2026-12-26 原单 USD 7.00 `b43b9be0-cf65-4c6d-90e7-feaae86fd8ad` 与 2026-12-28 新版统一结账同页/托管实付 USD 7.62 `72962090-9578-4968-8b0c-764a8eba75f2` / `969aa56d-0db1-492c-91e0-9e7305e29ac8`；含税 USD 7.00 实价预览与浏览器确认于 2026-12-26 实测，含税 USD 7.00 `643+57=700` 建单、受控收银台、签名通知核单、履约交接与供应商后台直退同步于 2026-12-29 经真实 `PaddlePaymentProvider` 全链路集成回归通过。）
- [x] 5.3 沿用已批准的 USD 2.00 退款，补核对买家、Admin 与 Internal 读到同一退款，以及在适当夹具中重放申请只关联原 Adjustment。已验证 Admin 发起退款、真实通知和原交易退款批准，原付款仍可查。到账信息以供应商实际提供的内容为准。

### 后续拆出 · 固定月付

- 原任务 `4.1`（Paddle 固定月付首购、常规续费及期末取消）未实现，已拆出至独立变更 [add-commerce-paddle-subscriptions](../add-commerce-paddle-subscriptions/tasks.md)。

## 实施证据

- 2026-12-29 新增真实 `PaddlePaymentProvider` 全链路集成套件 `packages/order-service/src/business/commerce/paddle-fulfillment-loop.integration.spec.ts` 并通过回归（`@mosaic-base/order-service` 9 套件 106 项、`@mosaic-base/commerce-provider-paddle` 7 项、`@mosaic-base/commerce-web-sdk` 25 项全部通过）。覆盖：连接创建/启停操作审计、目录选品（含 `archived` 状态识别）与跨商品绑定拒绝、同商品 Paddle + Mock 双渠道、税外 `700+62=762` 与含税 `643+57=700` 完整下单/结账/签名通知核单/履约交接、Paddle 故障隔离（Mock 正常）、上游改价拒绝、建单回包丢失恢复（仅建 1 笔 `txn_`）、停售回读、新时间戳错误 HMAC/篡改字节/过期时间窗拒绝、过渡态 `ready` 保持 `pending`、已释放收银台后的实收金额冲突（`500` vs `762`）、未释放收银台的 `prematureCapture`（即使金额匹配 `762`）与同商户跨连接重复认领进入 `review`（买家端隐藏未核实 `receiptEvidence`、零履约）、`IntrospectAuthGuard` 对 `order:verify` 与 `commerce:fulfillment:report` 的真实守卫拦截、跨服务/跨应用/跨流/跨环境（`production` vs `sandbox`）游标拒绝与沙箱拒绝 Mock 自动履约、Admin 部分退款回包丢失恢复（仅建 1 笔 `adj_`）、供应商后台直接发起退款的 `adjustment.updated` 同步与余额扣减、`pending_approval` 不进入 `/refund-changes`、重复通知与手工 `sync` 去重写入单条 `/refund-changes` 且不改写原收款与履约、退剩余金额与超额拒绝，以及买家/Admin/业务三端核单一致。

- 2026-12-28 共享 Dev 统一结账联验（见 [2026-12-29-unify-commerce-checkout-api](../archive/2026-12-29-unify-commerce-checkout-api/tasks.md) 5.3）：新版店铺在 `https://shop.dev.morphix.app/` 同页实付 `72962090-9578-4968-8b0c-764a8eba75f2`（`txn_01mazdwkhdz09f4sqps6ngpgyt`，USD 7.62，`3/3` Webhook `verified`）及受限来源 `https://checkout-source.dev.morphix.app/` 经主域托管实付 `969aa56d-0db1-492c-91e0-9e7305e29ac8`（`txn_01mazdxpxwg1a83yyq8hpsk937`，USD 7.62，`3/3` Webhook `verified`），原页刷新与返回原单均通过。

- 2026-12-26 通过共享 Dev 订单库和 Paddle Sandbox API 回读原单 `b43b9be0-cf65-4c6d-90e7-feaae86fd8ad`。订单 `paid`，报价与交易 `txn_01manfapksenatnsgpjnmxas1j` 的捕获金额均为 USD 7.00。Admin 部分退款 `60ce99f3-1351-4ade-85a4-85265d701167` 对应同一交易的 Adjustment `adj_01manfe046exzm8wmxvjs2e7ny`，USD 2.00，状态 `approved`。该交易的付款和退款通知在 Mosaic 中均已处理并标记为 `verified`。

- 2026-12-26 共享 Dev 发布订单镜像 `tree-d99f2a9e6c61` 及 Buyer MF revision 6。两件 Paddle 沙箱商品统一点击「购买」、查看报价、点击「确认购买」后建单。新增 `/shop/orders`，匿名读取订单 API 返回 401。隔离环境使用真实买家会话验证确认前无订单、订单从待付款转为已付款、列表打开原单和第二买家隔离。共享 Dev 的购买与订单列表交互使用浏览器夹具验证。

- 2026-12-26 共享 Dev 发布订单镜像 `tree-6c09b8ca30e9`，Buyer MF 切换到 registry revision 5。首页 Header 的 Shop 链接、两个商品和 Buyer MF 产物通过公网检查。原沙箱商品按 `US 10001` 实时报价 USD 7.62，含税样例按同一测试地址报 USD 7.00，其中税 USD 0.57。部署产物在浏览器中分别验证报价确认和直接建单，买家会话及写入由夹具提供。本轮使用 Paddle 真实目录和只读预览，沿用上轮付款和 USD 2.00 原单退款证据。含税样例的真实买家付款尚待体验。

### 历史验证（早期阶段快照，其中未决项已由上方 2026-12-26 至 2026-12-29 联验与回归补齐）

- 2026-12-25 共享 Dev 发布付款运行时代码 `6fb48798`。Core 与订单服务的前后探针、Admin ESMApp 静态资源、SQLite 迁移及无签名通知拒绝均通过，部署前已验证 PostgreSQL 和 Commerce SQLite 备份。Paddle Sandbox 正式通知目标成功投递测试草稿的 `transaction.created` 和 `transaction.canceled`，草稿无买家和付款尝试。此证据验证真实签名投递。店铺 Page Zone、测试渠道、Mosaic 原单入账和 Admin 部分退款仍待验收。

- 本地候选通过订单服务 63 项、Paddle 适配器 6 项、买家 SDK 6 项、凭据投影 4 项测试。新增回归覆盖建单回包丢失、已签名通知重放、原交易恢复和签发收银台前发现实收。订单服务镜像内核对了迁移、正式店铺和 Admin ESMApp 产物。
- 2026-12-25 候选通过真实 Paddle Sandbox 建单预检。使用隔离测试买家和现有一次性测试 Price，经候选适配器生成的交易为 `billed`，报价一致，未产生付款尝试。交易随后取消，经原商户回读为 `canceled`，没有实收。本次为供应商预检，正式 Mosaic 原单的签名投递、付款和退款仍待联验。
- 同日回读共享 Dev 配置。订单服务具有所需的 Sandbox 建单、退款、付款方式读取权限，商户关闭了保存付款方式。`demo` 尚未绑定正式店铺且 `/shop/config.json?app=demo` 返回 404，现有 Paddle 连接保持停购。正式店铺和 Paddle 通知目标、密钥需在联验部署中配齐。

- 本轮收尾复跑订单服务 6 套件 32 项测试及 TypeScript 类型检查。复用下列历史 Gateway 验收记录，真实 Paddle 原单支付与退款待办保持原样。 [当前业务基线](../../../docs/public-build/COMMERCE_BUILT_IN_DESIGN.md)

- 阶段三本地验收 `commerce-check-820bfa89` 通过，镜像 `mosaic/order-service:mock-refunds-local`，SHA `e54a15306b2f8263fea59893655b24a982c31859c0fc3c1b375ff5b2053f3bc0`。测试业务先读取订单 `4db63b5c-16bf-4ab9-9d69-104396e62a99` 的履约记录。运营在 Admin 对 USD 7.00 原付款申请 USD 2.00 部分退款，Mock 批准退款 `a5c08afb-c000-4988-958f-d50f1e904d48`。买家、Admin 和 Internal 一致，重启后旧游标返回同一笔退款，读到新游标后无新增，重放保留原付款和履约。订阅首购、续费失败追回和期末取消通过，订单服务 29 项测试通过。
- 本地独立镜像及空库验收 `commerce-check-88e1f1bc` 通过。一次性 Mock 订单 `76a3079f-7d0b-47bd-bb79-d22c6217396b`，固定月付首单 `ba2ec9be-1397-4dbb-9af8-475f793e9a44`、续费单 `a8d1a405-8802-469d-8201-b10185616826`。覆盖后台发布、买家报价确认、建单响应中断、三端核单、续费失败后追回、期末取消及重启。针对身份自省限流，验收脚本在原查询上有限重试。
- Internal 履约及退款变化接口已接入 Gateway。夹具覆盖同一订单交付后收到退款、审批事务内发布、重复批准及重启续读。夹具直接提供退款结果。
- Paddle 沙箱只读核查确认 `cms.dev.morphix.app` 可结账，商户默认链接仍为 `https://www.dev.morphix.app`。样例 Price 预览为 USD 7.00 小计、0.62 税、7.62 应付。历史 `billed` 样例没有付款尝试。后续公网收银台和有已保存付款方式的买家场景仍待验证，2.4 保持待办。
- 开发环境已通过平台 Compose 启动 `order-service`。Core 和订单容器健康，订单库重启后仍使用原持久卷。Core 从 Admin 的 `sandbox` 环境读取 `commerce/PADDLE_SANDBOX_API_KEY`，订单镜像使用只读凭据挂载核实商户、读取 6 个沙箱商品及首个商品的 1 个价格。Paddle 销售仍处于阻断状态。
- 已停止旧 Coolify 沙箱应用 `commerce-paddle`（应用 9）和 `commerce-sandbox`（应用 10）的容器，并移除其 Mosaic 应用登记。数据卷和 15 条部署历史已保留。新 `order-service` 已接管 `cms.dev.morphix.app/api/commerce/*`，买家商品列表、演示店铺和内部健康检查返回 200。1.0 仍待登录 Admin 并经 Gateway 验收 Paddle 沙箱目录。 [声明退役验收](../archive/2026-12-16-retire-application-declarations/tasks.md)
- 订单镜像已通过启动迁移完成数据库初始化。声明修订 5 标记独立安装为可选，Core 已清除旧的安装错误。镜像更新复用原持久卷，Core、Admin、Portal 和订单服务均健康。
- 已在开发环境的 `demo` 配置停购连接 `paddle-sandbox` 和测试商品草稿 `sandbox-paddle-token-pack`。订单服务读取 6 个 Paddle 沙箱商品，核对测试 Price 属于选定 Product，并拒绝其他 Product 与该 Price 的绑定。测试渠道保持停用。Admin 登录后的目录验证仍待验收。
- Paddle 一次性沙箱预检使用已切换的 Mosaic 店铺域名，从同一笔 `billed` 交易恢复收银台。账单预览、Paddle.js 和交易 API 均显示 USD 7.00 小计、0.62 税、7.62 应付。提交测试卡后，`txn_01m9yx1ymhng9m7bwhbx2m7c0s` 经 API 证实为 `completed`，实收 USD 7.62。对该交易提交一笔 USD 2.00 的部分退款，Adjustment `adj_01m9yx5d2ny9qpfr536wb8rfj5` 经 API 回读从 `pending_approval` 更新为 `approved`。
- 历史预检只生成了 Paddle 沙箱交易。共享 Dev 已证明新 webhook 路径到达 Paddle handler，签名投递与 Mosaic 原单收退须在本期联验举证。已保存付款方式的买家不在首轮 Sandbox 范围内。2.4、5.1 和 5.3 保持待办。
