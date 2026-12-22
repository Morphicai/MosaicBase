# Design

## Context

订单服务此前没有上线。本次是首次交付，使用空订单库和一套首版接口。可复用 `order-service` 已有的 Dockerfile、manifest、鉴权、商品后台、支付注册表、数据库审计及履约记录机制。源码中现有的 TypeORM `pessimistic_write` 在零配置 SQLite 驱动上会报 `LockNotSupportedOnGivenDriverError`，首版以条件写入和唯一约束校验状态。 [订单服务](../../../../packages/order-service/README.md) · [内置 Commerce 设计稿](../../../../docs/public-build/COMMERCE_BUILT_IN_DESIGN.md)

## Goals / Non-Goals

首期用一套可独立构建镜像的订单服务，跑通上架、可售商品展示、下单、Mock 付款、同单核实及样例履约。保留同一订单号作为购买、付款和交付的关联依据。订阅、真实支付渠道和业务权益的交付范围见 [提案](proposal.md)。

## Decisions

### 1. 契约包与服务模块

`@mosaic-base/commerce-contract` 参考 `content-contract` 的构建与导出方式。它提供商品、带应用信息的订单快照、金额、`PaymentRequest`、`PaymentResult` 和核单类型。`PaymentRequest` 使用已持久化付款 ID 以及原单的金额和币种。`PaymentResult` 以同一绑定返回 `pending`、`succeeded` 或 `failed`，可携带供应商的交易引用。Nest DTO、TypeORM 实体、运行配置和渠道 SDK 在服务或具体适配器内。

```mermaid
flowchart LR
    U["买家 / Mosaic Admin / 应用后端"] --> G["Mosaic Gateway"]
    G --> API
    subgraph OS["order-service 独立镜像"]
        API["按入口授权"] --> C["商品目录"]
        API --> O["订单与查单"]
        O --> C
        O --> P["付款记录与确认"]
        P --> M["供应商注册表 / Mock"]
        P -->|付款提交后| F["履约注册表 / 样例处理器"]
        O --> D[("订单数据库与审计")]
        P --> D
        F --> D
    end
    OS --> K["commerce-contract"]
```

商品、订单、付款与履约共享一个事务边界。样例处理器随镜像运行。真实业务可以根据已验证订单在自己的后端实现权益交付，外部投递和重试协议待真实消费者接入时定义。 [订单服务入口](../../../../packages/order-service/src/app.module.ts) · [内容契约包](../../../../packages/content-contract/package.json)

### 2. 首版数据模型

订单服务的首版初始化迁移从空数据库直接创建商品、订单、付款、履约和审计表。商品由 `(appKey, productCode)` 唯一确定，订单和付款记录均保存必填的应用归属。金额统一使用最小货币单位整数及币种。订单保存商品快照和购买请求 ID，首版订单状态为 `pending`、`paid`，付款与履约分别记录自身状态。服务端通过授权查得 `appKey`，买家标识由经验证的 `realmKey` 和 `userId` 组成。

在数据库上约束每个 `(appKey, buyer, requestId)` 一个订单。建单先查已有请求，重放同一商品时返回原订单快照。没有订单时，在事务内读取当前应用的上架商品，写入订单和事件。并发命中唯一键时重读原订单并核对商品，可避免客户端重试遇到当日改价、下架或重复订单。

### 3. API 与身份

在服务目录为 `scope=commerce` 配置 Public API、Admin 和 Internal 三个目标。首版业务路径均在各自目标内的 `v1` 下，分别绑定平面和服务 audience。编辑商品、重试履约、付款和核单各自有授权，订单状态由统一付款确认写入。健康和安装入口采用平台现有基础设施约定。

| 入口 | 提供的操作 | 授权依据 |
| --- | --- | --- |
| `/api/commerce/v1/apps/:appKey` | `GET /products`，`POST /orders`，`GET /orders/:orderNo`，`POST /orders/:orderNo/pay` | 目录只返回已启用应用的上架商品。建单、查单和付款要求真实的签名 Gateway 上下文和已验证的客户会话，并核对该应用允许的 Realm 与买家。Cookie 写入检查同源。 |
| `/admin/commerce/` 和 `/admin/commerce/v1/apps/:appKey` | 现有嵌入式后台，商品维护、订单查询、授权履约重试 | 复用 Admin 委托身份与 `order-service:product:*`、`order-service:order:*` 权限检查，再校验应用授权。 |
| `/internal/commerce/v1/apps/:appKey/orders/:orderNo` | 核实订单归属、商品快照、付款状态、金额、币种和支付模式 | `order:verify` grant、已验证的调用服务身份与应用绑定。返回稳定的买家标识，排除无关的联系方式、原始渠道请求和密钥。 |

首期在平台受控配置里显式绑定启用的 `appKey`、允许的 Realm、管理账号和核单服务身份。路由里的 `appKey` 用于选择目标，授权取自经过验证的身份及配置。配置缺失或不匹配时拒绝访问。买家使用可验证 Realm 的 Mosaic 会话 API 与 Auth SDK。Admin 和服务端使用现有守卫与 ServerSDK。在平台 grant 目录登记 `order:verify` 并设为仅显式可授予，沿用服务目录的授权和撤销机制。业务入口都要求有效 Gateway 上下文。 [Gateway 约定](../../../../docs/GATEWAY_SCOPE_ROUTING.md) · [Realm 会话入口](../../../../packages/core/src/system/client-auth/auth-provider.controller.ts) · [平台 grant 目录](../../../../packages/core/src/system/service-ops/service-trust.constants.ts)

### 4. 付款确认与重试

`POST /pay` 请求由路径提供订单号。第一次调用预留付款记录，后续在未知或待确认时复用该记录。若上次已明确失败，买家用服务端返回的失败付款 ID 作为 `retryOf` 重新发起，重复提交同一个 `retryOf` 返回该次重试已经创建的付款记录或其结果。客户端只能引用原付款记录。服务端从订单快照和已绑定渠道生成付款请求。

```text
reservation = transaction:
    requireOwnedOrder(application, buyer, orderNo)
    return existingPaidResultOrReservePayment(orderNo, retryOf)

if reservation needs provider work:
    result = provider.pay(reservation.paymentId, reservation.orderSnapshot)
    transaction:
        confirmBindingAndMoney(result, reservation)
        applyResultOnce(result)
        if firstSuccessfulPayment:
            commitPaidOrderAndAudit()
            createPendingFulfillment(orderNo)

return persistedOrderAndPayment()
```

供应商调用在数据库事务外。同一付款 ID 是适配器重试的稳定键。Mock 根据服务端测试场景和付款 ID 生成可重放结果，故障场景由隔离测试配置注入。正式部署拒绝 Mock。付款确认按照付款记录校验结果，绑定不一致或终态冲突只记录失败。成功重复结果返回现有订单并留痕。待确认或调用未知时保留原记录，确定失败才能重试新付款，订单成功后后续支付请求直接读已有结果。

SQLite、MySQL 和 PostgreSQL 共用以写入条件和唯一约束兜底的实现。用原状态作为 `UPDATE` 条件，以受影响行数识别并发胜者。待确认付款使用按订单唯一的占用键，终态释放；重试来源也有唯一约束。首次成功以订单仍为待支付且付款记录匹配为条件，在同一事务确认付款、更新订单、写审计并登记待履约，失败全部回滚。并发冲突后以数据库中的状态为准。

### 5. 履约与部署

复用已有履约注册机制和按订单号唯一的履约表。样例处理器绑定到一次性商品，在付款事务提交后以原订单号执行。样例回执、履约成功状态和事件由订单服务同事务保存。异常写入失败原因，授权管理员可按原单重试待处理或失败记录。进程中断后保留待处理记录，重试原订单可恢复。模拟付款和演示回执向买家、管理员和业务端明确标识测试模式。

使用可选 Compose 部署订单镜像，沿用 Core、Gateway、Admin 和现有服务身份机制。镜像从干净上下文构建契约包、订单服务和 Admin 嵌入资源。订单库初始化成功后通过业务就绪检查。管理员先配置 Internal Gateway 目标以读取并审批服务声明，再启用买家及 Admin 路由。 [订单镜像](../../../../packages/order-service/Dockerfile) · [Commerce Compose](../../../../docker-compose.commerce.yml)

## Risks / Trade-offs

- **确认中断后误发起新付款** · 未确认结果保留同一付款 ID。测试应覆盖并发确认、丢失响应、终态冲突和确认事务失败。
- **开发态结果被业务误用** · 显式启用 Mock，保持环境和存储隔离，三个查单视角均携带测试模式。样例处理器仅在隔离环境生成回执。
- **SQLite 锁行为和镜像构建偏差** · 验收在干净镜像与空 SQLite 卷上运行，验证初始 schema 与带状态条件的写入。MySQL 和 PostgreSQL 的初始 schema 走仓库已有检查矩阵。

## Deployment Plan

1. 构建契约与订单镜像，在隔离环境为订单服务创建空数据库，运行首版初始化迁移并验证业务就绪。
2. 启用可选组合，设置示例应用授权，登记服务与 Internal Gateway 目标。批准声明后配置 Public API 和 Admin 目标，从 Portal 验收模拟购买。
3. 暂停服务时关闭 Commerce 路由和后台入口，保留已创建的订单数据供核查和恢复。 [平台自托管](../../../../docs/SELF_HOSTING.md)

## 后续路线

首期用 Mock 的直接结果和重放用例验证统一付款确认，业务后端通过核单接口确认订单事实。后续能力沿用同一个订单服务，各阶段单独定义 Spec 和验收。

| 阶段 | 能力 | 验收边界 |
| --- | --- | --- |
| **二 · 订阅与账期** | 在商品上配置周期价格。首购复用购买流程，首期付款确认后建立订阅和首个账期。每次续费按订阅 ID 和账期关联一张续费订单，付款失败时保留原账期及可重试的付款记录。 | 用模拟首购、一次续费、续费失败后恢复和停止下一期续费验证。重复账期结果只确认一次。订阅状态、当期有效期和付款状态各自记录。 |
| **三 · 真实支付与渠道 Webhook** | 首选 Paddle。渠道 Webhook 经 Mosaic Gateway 到适配器，由适配器验证来源，统一 Webhook 和主动查询的结果。订单服务按渠道连接、环境、事件 ID 去重，核对原付款绑定后使用统一确认路径入账。 | 核对同一 Mosaic 订单、外部交易和付款记录。重复、乱序、缺失通知经去重和补查后保持一致，旧通知不能覆盖已确认结果。既有沙箱证据供复用，验收聚焦新订单服务的接线和账务提交。 |
| **三 · 退款** | 退款关联原始成功付款，拥有自己的请求 ID、金额、币种及状态。订单服务在发起前核对权限和可退余额，并以渠道核实结果记录成功退款。付款记录保留实际发生的收款事实。 | 先用 Mock 验证全退、部分退款、重试及并发金额限制，再验收真实渠道退款。核算可退余额时同时扣除已成功及仍待确认的退款金额。买家和后台按原订单查到退款明细，退款申请和退款成功分别显示。 |

**供应商 Webhook** 将渠道事实送进订单服务，验签、事实归一化和必要补查由适配器负责，应用、订单、付款和金额的归属由订单服务核实。**业务 Webhook** 在付款、续费或退款事实提交后，把已核实事件推给授权业务应用。后续接入时约定稳定事件 ID、签名、重试和业务端幂等，业务也可以通过核单接口补查。Morphix 仍在自己的系统中按账期发放 Token，并根据已确认退款和实际用量决定权益调整。 [原型验收证据](../2026-12-16-add-commerce-paddle-payments/verification.md)
