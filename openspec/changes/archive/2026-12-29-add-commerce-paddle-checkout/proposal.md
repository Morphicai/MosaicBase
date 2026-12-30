# Proposal

## Why

阶段三已在本地验收多渠道定价、订单快照、一次性与订阅 Mock 购买、履约交接和原单退款。Mock 异步核单及退款已完成本地验收。Paddle 接入仍待单独安排。恢复后先实现 Paddle 一次性购买与原单退款，经正常店铺、Admin 和 Internal 入口统一验收，再接固定月付。 [供应商底座](../2026-12-16-strengthen-commerce-provider-foundation/proposal.md) · [实施顺序与验收证据](tasks.md)

## What Changes

- Mosaic Admin 维护应用商品和上架状态。一个商品可以独立启停多条渠道绑定，每条绑定选择一个供应商连接，并采用该连接支持的供应商定价或 Mosaic 定价。Mock 验证 Mosaic 定价。
- 买家从 Mosaic 店铺或统一 SDK 查看商品和可用渠道，确认所选报价后下单。订单保存商品、报价和单一渠道连接的快照，供应商适配器提供服务端能力及该渠道的收银台启动能力。
- 阶段三由获授权的运营从 Admin 对已确认的 Mock 原单申请退款。Mock 同步确认退款，订单服务同事务保存退款及变化位置。买家、运营和业务服务核对同一原单，业务按独立游标发现已批准退款并决定权益变更。
- 目录价格移至渠道绑定或供应商报价，下单使用渠道绑定和服务端报价标识。公开核单区分报价快照、供应商资金事实与本地确认结果。当前开发验收从空订单库建立模型。

### 后续真实支付

- Paddle 适配器可按连接分页查询外部商品与价格、逐项按标识读取详情，并生成买家适用的报价。Admin 使用实时查询选品、核对绑定及复查供应商变更，C 端通过 Mosaic 商品的绑定取得报价。
- Paddle 接入一次性购买。订单服务将签名通知和授权补查汇入同一核单流程，分别保存供应商资金事实与本地订单确认状态。归属或金额冲突进入待核对。由业务负责的已确认订单同时生成可续读的交付记录，由获授权的业务服务读取并自行交付。
- 受授权的运营可对原交易发起全额或部分退款，查询供应商审批和退款记录。指定业务服务可以按独立游标发现已批准退款并回查原订单。Paddle 固定月付首购、自动续费与期末取消已拆至独立变更 [add-commerce-paddle-subscriptions](../2026-12-30-add-commerce-paddle-subscriptions/proposal.md)。

## Capabilities

### New Capabilities

- `commerce-provider-webhooks` · 供应商通知接收、验签、持久化和按原交易补查。

### Modified Capabilities

- `order-product-catalog` · Mosaic 商品关联多条渠道销售配置，并按每条绑定的价格来源出价。
- `order-purchase-lifecycle` · 通过报价与渠道快照建单，将供应商收款与订单确认分别记录。
- `payment-provider-registry` · 通过应用和环境范围内的连接分发目录查询、定价、结账和核单能力。
- `commerce-contract` · 公开供应商目录读取、渠道报价、收银台结果、资金核对、履约交接和退款的共用数据结构。
- `order-fulfillment` · 以可续读的交付记录将已确认订单交给业务，隔离环境只生成样例回执。
- `order-refunds` · 将既有原单退款扩展到 Paddle 申请、额度控制、审批同步与授权核对。

## Impact

- 变更涉及独立 Commerce 契约、Paddle 适配器、订单服务数据模型、Admin 及 C 端 SDK。Commerce 由平台运维作为 Mosaic 内置服务发布。Paddle 沙箱首轮使用独立订单镜像，随平台 Compose 部署并接入现有 Gateway。
- 首个真实适配器为 Paddle，Mosaic 定价由 Mock 验收。阶段三提供业务按游标读取的履约交接。微信真实接入、动态安装适配器、自动路由切换、订阅升降级及主动推送业务事件留给独立变更。
- 阶段三使用本地 Gateway、独立订单镜像、空订单库、Mock 和供应商响应夹具验收。业务逻辑接通并通过本地回归后，使用批准的公网 HTTPS 路由，从店铺创建 Mosaic 原单并验证 Paddle 沙箱付款及其部分退款。供应商探针仅作为已有技术证据。正式环境单独审批。
