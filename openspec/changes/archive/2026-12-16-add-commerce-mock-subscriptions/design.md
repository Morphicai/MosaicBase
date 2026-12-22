# Design

## Context

现有订单服务先保存订单和付款 ID，再调用供应商完成一次性付款。付款确认会在一个事务内提交订单、付款、审计和待履约记录。阶段二保留这条首购链路，并复用付款确认逻辑处理供应商已经执行的续费。 [订单服务](../../../../packages/order-service/README.md) · [阶段一验收](../2026-12-16-revise-order-service-for-commerce/tasks.md#首期验收记录)

## Goals / Non-Goals

Mosaic 在同一订单服务内维护商品、订阅绑定、账期、每期订单及履约回执。支付供应商管理自动扣款时间、账期边界和扣款重试。阶段二从 Mock 查询这些事实，生产 Paddle 和渠道 Webhook 接线进入阶段三。Mosaic 当前不配置扣款任务、定时轮询或自动对账任务。 [提案](proposal.md)

## Decisions

### 商品、订阅和交易的对应关系

| 数据 | 职责与约束 |
| --- | --- |
| 商品 | 目录支持一次性购买与固定月付。首购保存当前目录快照，当前固定月付 Mock 续费按首购的商品版本、金额、币种和周期核对。 |
| 订阅 | 保存 Mosaic 订阅号、应用、买家、首购订单号、条款快照、供应商连接及外部订阅号。每张首购单及每个供应商连接下的外部订阅号分别唯一。 |
| 账期 | 保存 Mosaic 账期号、所属订阅、供应商区间和关联订单。阶段二用订阅与规范化的账期起止标识一期。一期绑定一张订单。 |
| 订单 | 保存用途 `one_time` / `subscription_initial` / `subscription_renewal`。首购用原订单号。核实一笔供应商续费交易时创建或读回该交易对应的 Mosaic 续费单。供应商连接下的外部交易标识唯一。 |
| 付款尝试 | 一张续费单可关联多次供应商扣款尝试。以供应商连接、交易及外部尝试标识去重。付款失败记录可查询，首笔核实成功后按现有规则入账及履约。 |

Paddle 的 `sub_…` 标识整份订阅。首购与每期常规续费各有自己的 `txn_…`。同一交易可带多条 `payments` 记录。接 Paddle 时由适配器把 `subscription_recurring` 交易与其 `billing_period` 归一化，Mosaic 保留自己的订单号和账期号。 [Paddle 续费交易](https://developer.paddle.com/webhooks/simulator/subscription-renewed/) · [Paddle 付款尝试](https://developer.paddle.com/api-reference/transactions/get-transaction/)

### 供应商时间与本地查询

在独立契约中为支持自动续费的适配器定义订阅能力，提供订阅查询、续费交易及尝试查询、申请期末取消。一次性付款和首购仍走现有支付合同。能够执行自动续费的供应商在首购时创建外部订阅，并提供所需引用。Mosaic 从该订阅查询已生成的续费交易。首次同步所需的供应商资料若尚未完整，按原首购订单和外部引用补查。

供应商查询返回订阅状态、下次扣款时间、取消安排、续费交易账期和实收状态。时间戳归一化为 UTC。下次扣款时间是供应商排期，已付区间是经过付款核实的账期，两者分别保存与展示。交易迟付时记录实际付款时间与原账期，系统不移动供应商提供的账期。请求到达时可比较当前时间与已付区间以显示覆盖状态，该比较只读。

### 首购与续费同步

```mermaid
sequenceDiagram
    actor Buyer as 买家
    actor Admin as 授权管理员
    participant Order as Mosaic 订单服务
    participant Provider as Mock 供应商
    Buyer->>Order: 下单并确认首购
    Order->>Provider: 请求首购付款
    Provider-->>Order: 成功付款、订阅与首期账期
    Order->>Order: 提交原订单和首个已付账期
    Provider->>Provider: 模拟到期生成续费交易并尝试扣款
    Admin->>Order: 查询并同步续费状态
    Order->>Provider: 读取已绑定订阅的交易与尝试
    Provider-->>Order: 续费交易与失败尝试
    Order-->>Admin: 同一订阅下的续费单与付款失败
    Provider->>Provider: 模拟重试原交易并收款成功
    Admin->>Order: 再次查询并同步
    Order->>Provider: 查询原交易
    Provider-->>Order: 同一交易与成功尝试
    Order->>Order: 确认原续费单和供应商账期
```

```text
syncSubscription(app, subscriptionId):
    binding = requireAuthorizedBinding(app, subscriptionId)
    snapshot, transactions = readProviderFacts(binding)
    for transaction in verifiedRecurringTransactions(transactions):
        in transaction:
            validateBindingPeriodMoneyAndMode(binding, transaction)
            upsertPeriodAndOrderByProviderTransaction(transaction)
            mergePaymentAttemptsByProviderReference(transaction)
            confirmPaidOnceWithAuditAndPendingFulfillment(transaction)
    mergeCurrentProviderSubscriptionState(snapshot)
    return persistedSubscriptionAndOrders()
```

调用供应商查询在数据库事务外。每笔交易的付款确认使用现有事务和唯一约束。按供应商连接区分交易 ID。对同一账期的不同交易、已绑定交易的区间漂移和金额冲突，记录异常并保留原绑定。历史查询可补齐漏单，已确认的付款与已付区间保持原值。供应商状态按可核实的新旧顺序更新，失败或过时的结果不能回写成未付。Mock 回执在付款确认提交后执行，应对重复同步与进程重启。

取消时，订单服务转交供应商的期末取消请求，存储供应商确认的生效时间。响应中断时按原订阅查询状态。即使取消和某笔已生成交易交错，该交易也独立核查和保留，已付区间继续由核实后的账期决定。

### Gateway、页面和验收环境

以下业务入口基于各平面的 `/commerce/v1/apps/:appKey`。各入口复用签名 Gateway、应用授权与会话隔离。

| 平面 | 增量入口与界面 | 授权 |
| --- | --- | --- |
| Public API | `GET /subscriptions/:subscriptionId` 和 `POST /subscriptions/:subscriptionId/cancel`。C 端从首购订单查看订阅、已付区间和下次扣款时间，并可申请期末取消。 | 买家会话、Realm、应用与归属校验。取消执行同源检查。 |
| Admin | `GET /subscriptions/:subscriptionId` 和 `POST /subscriptions/:subscriptionId/sync`。后台查看各期交易核对结果，并可对该订阅按需补查。 | 读取用 `order-service:order:read`，同步用 `order-service:order:write`。两者均校验应用范围。 |
| Internal | `GET /subscriptions/:subscriptionId`。已有 `GET /orders/:orderNo` 增加订单用途、所属订阅与对应账期。 | 调用服务身份、`order:verify` 和应用绑定。 |

所有读取接口返回已核实的本地事实。同步入口按已绑定的供应商订阅查得交易，公开及管理请求只可定位本地订阅，不可提供扣款时间、金额或成功状态。测试夹具在 Mock 供应商侧推进场景，生成续费交易和失败、重试结果。测试环境的 Commerce API 读取这些结果，应用及平台鉴权均使用各自正常的时间与凭据。业务可按稳定账期号和订单号核实交付，Mock 只生成样例回执。

## Risks / Trade-offs

- **订阅排期推进早于扣款成功** · 保留供应商状态与已付区间两套可核对事实。入账和履约以已核实的成功付款为依据。
- **重放和多次扣款尝试** · 按连接及外部交易去重订单，按外部尝试标识保留付款历史。
- **查询暂时失败** · 保留上次核实的事实，授权管理员可按原订阅再次补查。
- **取消与续费交错** · 以供应商确认的生效时间和交易状态分别记账。

## Migration Plan

在独立订单镜像中通过订单服务迁移建立本阶段模型。隔离验收使用空订单库和 Mock 供应商夹具，先复验一次性商品，再执行订阅链路。在恢复阶段一验收时使用其镜像和独立测试库。
