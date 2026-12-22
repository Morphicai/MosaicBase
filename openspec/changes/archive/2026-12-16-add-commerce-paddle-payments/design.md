# 首期支付技术设计

> 已归档的独立 Paddle Provider 原型。当前开发以 [内置 Commerce 设计](../../../../docs/public-build/COMMERCE_BUILT_IN_DESIGN.md) 为准。 [原型与验收记录](verification.md)

## Context

[提案](proposal.md)将新 Commerce 能力交付到独立的 API 和数据边界。仓库的 order-service 使用在模块启动时装配的支付注册表、旧订单字段及进程内履约处理器。新协议在运行时登记远端 Provider，并向业务应用交付经核实的事实。两条链路在各自的路由、配置和数据存储范围运行，避免同一订单同时进入两套资金生命周期。

本变更以 [技术方案](../../../../docs/public-build/COMMERCE_PROVIDER_DESIGN.md) 和 [HTML 报告](../../../../docs/public-build/PADDLE_PAYMENT_DESIGN_REPORT.html) 的首期 Paddle 路径为基线。平台的应用与买家会话、服务身份和授权委托用于组装新商业宿主。跨服务授权按现有 [Server SDK 约定](../../../packages/server-sdk/README.md)集成。

## Goals / Non-Goals

**Goals**

- 在应用、商户连接和环境隔离下，把一次性 Token 包与单价格月订阅走到实收、交付回执、退款和逐笔对账。
- 保持 Provider 查询、Webhook 和客户端动作可通过版本化协议更换。网页和业务后端消费同一公共契约。
- 在渠道或业务临时失联时，沿原操作、资金标识及履约版本恢复，并追踪需人工处理的资金偏差。

**Non-Goals**

- 现有订单与订阅迁移、跨渠道转移订阅和流量切换。
- 其他真实渠道、原生内购、渠道动态最终定价、分次核销及通用权益账本。
- Portal 的多域名发布，商户结算的自动化和平台代收代付。

## Decisions

### 两个部署单元与四个可独立构建的 Package

Mosaic 商业服务持有商品、订单、账本、订阅、履约收件箱及待发事件。应用层组装对应领域规则和事务。宿主接入 HTTP、身份、路由、存储、可信证据及 Worker。独立 Paddle 服务持有渠道操作、原始通知、上游凭据和结账页面。业务后端使用已有可信业务服务实现 Token 或功能交付。

| Package | 公开入口与装配 |
| --- | --- |
| `commerce-contracts` | 分开导出业务 API 与 Provider 协议的类型和校验结构，包含统一查询、资源快照、标准事件、客户端动作和履约回执 |
| `commerce-core` | 商品、订单、资金、订阅、退款和履约规则，定义路由、事务、取证和投递接口，由 Mosaic 宿主装配 |
| `commerce-provider-paddle` | 服务端导出 Paddle 调用、状态和错误映射、原始 Webhook 验证；浏览器导出 Paddle 结账页集成，由独立 Provider 服务装配 |
| `commerce-web-sdk` | 通过可注入的 API 传输和会话查询商品、开结账、恢复订单及管理本人订阅，支持 Shell 和独立 Web 页面 |

内置适配器部署简单，新增渠道需要随宿主发版。独立服务支持后台注册，跨服务开销集中在操作恢复与事件投递。核心共享事务方便保证收款、订单和履约同时提交。

### Provider 输出统一候选事实，Mosaic 按证据策略确认

- 注册时固定服务标识、版本、账号、环境、客户端动作、收费能力和证据验证器。公开的网络 Schema 支持非 TypeScript 服务实现。兼容动作且具备取证能力的连接通过配置启用，缺少验证器时需单独部署或装配。
- Provider 在调用上游前保存操作意图。命令以稳定操作引用重试，统一查询区分找到、未知、未找到和不支持。Webhook 验签、持久化、归一化后从 Provider 待发队列送达 Mosaic。主动查询与事件共用渠道映射，标准状态及字段定义见 [Provider 协议](specs/commerce-provider-protocol/spec.md)。
- Mosaic 的标准事件入口验证发送者及授权范围。Webhook 与补查进入同一核验用例。首期由 Mosaic 自营的 Paddle 服务按原商户直查，受信验证器装配在 Mosaic 信任域。外部事件只提供候选事实及引用，正式入账另核实来源、实际金额与事先绑定的订单归属。临时查询失败和连接能力缺失保留不同错误语义。

### 先绑定报价再开放付款

1. 买家 SDK 以价格标识、预登记返回键和稳定购买请求标识建单。Mosaic 固定价格版本、交付引用、买家与原连接，保存活动尝试并签发短期票据。
2. Paddle 服务在自己获准的页面采集必要账单资料，创建 Transaction，首选锁为 `billed` 后读取明细和最终报价，提交 `checkout.prepared`。Mosaic 校验尝试的有效状态和原交易绑定，将批准记录和报价版本持久化。
3. 正常入口、默认付款链接及已发会话恢复都经过批准记录检查后打开 Paddle.js。用户回到业务页面时只查询服务器状态。网页关闭只结束本次交互。关单需确认渠道已不能收款，结果未知沿原尝试恢复。
4. 支付完成或补查时核对原交易、已批准报价和实收。已收但未匹配的事实先入差异记录。任何早于批准的扣款或已关闭尝试的迟到收款都保留证据，并使用授权补偿用例处理。

首期每单一项商品和一个完整扣款。Token 包与单价格月订阅使用固定最终报价。不支持的客户资料改项、结账中优惠或动态定价保持关闭。Paddle 锁价机制是否满足该顺序通过沙箱试验决定，候选实现必须通过同一验收条件。

### Paddle 文档核对

本轮的 Paddle 可行性结论基于官方文档。实现阶段先验证产品和 Provider 契约的 Mock 闭环，再使用相同业务接口完成真实 Paddle 沙箱联验。

| 路径 | 文档支持与首期实现 | 后续沙箱联验 |
| --- | --- | --- |
| 一次性首购与月付首购 | API 可创建 Transaction，`billed` 可锁定商品明细，Paddle.js 可按 `transactionId` 结账。Provider 专用页面先检查买家、活动尝试、原交易与批准报价，再初始化 Paddle.js。默认付款链接使用该专用页面及 `_ptxn` 参数。[已有交易结账](https://developer.paddle.com/build/transactions/pass-transaction-checkout/) · [默认付款链接](https://developer.paddle.com/build/transactions/default-payment-link/) | 检查锁定、普通结账、已有付款方式、默认付款链接与恢复会话在批准前的行为，并核实批准后的展示金额及实收 |
| 支付查询与通知 | Paddle 将实收后的交易从 `paid` 推进至 `completed`。适配器统一查询和 Webhook 的状态、金额及引用，按事件 ID 去重。首期 Mosaic 使用 `completed` 和原交易实收、金额、币种与归属证据确认资金。[交易生命周期](https://developer.paddle.com/build/transactions/create-transaction/) · [交易查询](https://developer.paddle.com/api-reference/transactions/get-transaction/) · [Webhook 投递](https://developer.paddle.com/webhooks/about/how-webhooks-work/) | 核对事件与查询结果，覆盖重复、乱序及遗漏通知 |
| 未知创建与关单 | 已知渠道交易 ID 时可直查。常规 `draft`、`ready`、`billed` 可申请取消。Paddle 为订阅生成的交易以及自动收款的 `past_due` 交易受 API 关单限制。缺少可信关闭结论时，Mosaic 保留原尝试。[更新 Transaction](https://developer.paddle.com/api-reference/transactions/update-transaction/) | 验证创建响应丢失时能否可靠关联，确认上游关单后的旧入口和关单不支持的分支 |
| 续费、换卡与退款 | Paddle 为订阅账期生成独立交易。欠费更新付款方式可返回欠费交易，正常订阅可返回用于换卡的零金额交易。全额或部分退款通过原交易创建 Adjustment，适配器同步退款审核结果。[创建交易](https://developer.paddle.com/build/transactions/create-transaction/) · [更新付款方式](https://developer.paddle.com/build/subscriptions/update-payment-details/) · [创建 Adjustment](https://developer.paddle.com/api-reference/adjustments/create-adjustment/) · [退款审核事件](https://developer.paddle.com/webhooks/adjustments/adjustment-updated/) | 核实原账期只能入账一次，零金额换卡无履约，部分退款的金额、审核结果及业务回执可追溯。生产结算另以报表及银行流水核对 |

### 资金与交付分别维护状态

| 持久化边界 | 唯一性与事务 |
| --- | --- |
| 建单与报价 | 买家与应用范围内的请求标识唯一；应用、环境与原购买人随订单固定；一个订单只有一个可能收款的尝试；原交易绑定和批准报价版本不可跨单复用 |
| 收款与账期 | 上游渠道、环境、原账号及资金标识构成资金键；原订阅和有效账期构成续费关联键；在锁定目标订单或账期的事务内提交账本、订单、事实版本和待发事件 |
| 退款与调整 | 在原付款锁内校验和预留；按原命名空间及调整键合并结果；已核实原操作未提交则释放，不确定则保留；同额主动退款独立入账并触发差异核对 |
| 业务履约 | 按订单明细或账期版本化；业务消费完整快照并在同一业务事务提交权益结果、处理版本及待发回执；平台保存送达、期限及实际完成证据 |

### 业务 API、权限与核对

- 买家 SDK 使用归属当前应用和会话的购买、查单、订阅接口。短期票据绑定订单、尝试及目标，是唯一允许传到自有跨域起始页的授权材料。渠道凭据只从服务端管理或使用。
- 业务服务端 API 以拟定的 `/commerce/v1` 为前缀。订单核实和时间线、原付款退款、原订阅取消、状态补查、履约快照及回执、操作状态与对账均由对应商业用例负责。默认和定制后台复用同一读写规则。
- 授权从服务能力、可信操作员、目标应用、原商户连接、环境、对象归属和字段范围判断。财务以资金键逐笔匹配，再用结算批次、币种和银行回单核对实际到账。首期允许经授权手工登记差异和证据。

## Risks / Trade-offs

- [报价批准顺序与上游行为] → Mock 先验证 Mosaic 的批准门槛及关闭和恢复规则，后续以 Paddle 沙箱验证默认链接、已有付款方式、月付首购及关单。若批准前出现付款能力，记录偏差并验证等效流程，再启用该路径。
- [未知操作会占用尝试或退款额度] → 保留原操作与已有证据，超过期限交授权人员处理。无上游结论时保留待核对。
- [外部 Provider 中断或吊销] → 停止新单和原服务授权，依原账号及资金引用通过批准的验证器与替代适配器接管。渠道后台处理结果回到同一核验入口。
- [商品、域名和结算的真实环境限制] → 分开记录沙箱流程、正式商户和 Token 商品准入、默认付款链接与获批域名、实际到账的验收证据。

## Migration Plan

1. 新增独立商业配置、存储与路由，在测试环境启用独立 Mock Provider。
2. 由 Morphix 和第二个测试应用使用空目录发布商品，复用 SDK 及业务 API，提交各自的履约回执。Mock 验收包括异常补偿和逐笔对账。
3. Mock 验收通过后，启用测试专用的 Paddle 连接和 Provider 结账页，按文档核对表完成后续沙箱联验。
4. 通过发布验收后，以独立开关开放首批应用、商户账号和商品。首次真实打款单独核对实际到账。
5. 暂停时关闭新订单路由并保留在途状态、核验入口、原订阅和退款处理。紧急撤销走独立接管流程。
