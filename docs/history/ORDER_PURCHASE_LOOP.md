# 商品到购买闭环

> 本文描述当前一方订单服务的可用范围。真实微信/支付宝、聚合支付、营销活动和二方/三方远程履约不在本次闭环内。

产品状态：订单业务暂不开放，默认平台不登记，也不在后台展示。以下为保留实现的开发能力与验收边界，后续完成业务验收后再接入。

## 结论

当前已经可以完成：

```text
管理员维护商品
    ↓
商品目录(op_biz_product)决定可售状态和价格
    ↓
C端读取上架商品并创建 pending 订单
    ↓
订单服务创建统一支付凭证(Mock provider)
    ↓
支付确认：pending → paid
    ↓
按 fulfillmentKey 执行履约
    ↓
履约记录 succeeded + 订单事件可追踪
```

当前两个内置履约 handler 是 **demo 实现**：它们会写入履约记录和事件，但不会真的给游戏账号发放角色/公会权益。这个边界在返回消息、履约 payload 和 `fulfillment_succeeded` 事件中都有明确标记。

## 1. 谁是真实来源

| 事实 | 唯一来源 | 说明 |
| --- | --- | --- |
| 商品名称、售价、货币、上下架 | `op_biz_product` | 前端和 TypeScript 常量不能决定售价 |
| 下单时的商品含义 | `op_biz_order.product_snapshot` | 改价、改名、下架不影响历史订单 |
| 订单支付状态 | `op_biz_order` | 只有订单服务确认后才能变为 `paid` |
| 发生过什么 | `op_biz_order_event` | 不可变事件链，支付和履约都由订单系统留痕 |
| 当前履约到哪一步 | `op_biz_order_fulfillment` | 每个订单唯一一条，支持失败重试 |
| 支付渠道实现 | `PaymentProviderRegistry` | provider 只返回凭证/验证结果，不能直接写订单 |
| 商品履约实现 | `ProductFulfillmentRegistry` | 通过 `fulfillmentKey` 分发，不按商品代码写死流程 |

## 2. 后台如何维护商品

管理台入口仍是一个 `order-service` 应用，内部通过 Tab 区分：

- **订单管理**：需要 `order-service:order:read`；重试履约需要 `order-service:order:write`。
- **商品目录**：需要 `order-service:product:read`；创建、编辑、上下架需要 `order-service:product:write`。

接口：

```text
GET    /admin/products
POST   /admin/products
PUT    /admin/products/:id
PATCH  /admin/products/:id/status
```

规则：

1. `productCode` 创建后不可修改，数据库唯一；不提供物理删除，只能下架。
2. 商品可以先保存为 `inactive` 草稿；上架时必须存在对应的履约 handler。
3. 售价和原价只能是非负的两位小数，原价不能低于售价。
4. 商品入口的顶层服务菜单使用多个权限码 OR 语义；商品管理员可以进入商品页，不会因此获得订单数据权限。

## 3. C端如何购买

公开读取：

```text
GET /biz/order/products
GET /biz/order/products/:productId/params
```

创建订单：

```text
POST /biz/order/create-with-auth
Authorization: Bearer <client-user-token>
{
  "productId": "CHARACTER_ALL_SERVER",
  "amount": 999999,
  "provider": "mock",
  "roleName": "测试角色",
  "serverName": "测试服"
}
```

`amount` 可以省略，也可以作为展示值提交，但服务端永远读取 `op_biz_product.price`。上例最终订单金额仍是目录价格，而不是 `999999`。

发起支付和开发环境确认：

```text
POST /biz/order/:orderNo/pay
Authorization: Bearer <client-user-token>

POST /biz/order/:orderNo/mock-payment
Authorization: Bearer <client-user-token>
```

第一步只返回 `status=pending` 的统一支付凭证；第二步仅 development 可用，用于模拟渠道确认。真实 provider 接入时仍复用同一个 `/pay`、回调校验和订单状态机，不允许 provider 自己改订单。

## 4. 安全与可追踪性

- **不能伪造价格**：金额从数据库商品目录读取，客户端的金额、名称、履约 key 都不可信。
- **不能支付他人的订单**：创建支付和 Mock 确认都按 `orderNo + uid` 校验归属。
- **不能伪造支付成功**：回调必须由 provider 验证原始请求、签名、时间戳、用户、金额和渠道；只有 `pending → paid` 被允许。
- **不能重复发放**：`op_biz_order_fulfillment.order_no` 唯一，成功后重复支付回调只增加 `payment_duplicate` 事件。
- **履约失败不掩盖收款**：已核实的 `paid` 订单保持 `paid`，履约进入 `failed`，后台可以受控重试。
- **全链路留痕**：订单创建、发起支付、支付确认、重复通知、履约成功/失败和确认收货均由订单系统写事件。

## 5. 已验证场景

在开发环境真实进程和真实 MySQL 上已验证：

- 管理端 API 创建 inactive 商品、编辑商品、保持商品代码不可变、上架、下架。
- 只读商品角色可读不可写；无商品权限角色不能读取商品管理接口。
- C端读取 3 个 active 商品；篡改客户端金额仍使用服务端价格。
- Mock 发起支付返回 pending，确认后订单为 paid，履约为 succeeded。
- 履约 payload 标记 `demo=true`，事件链包含 `order_created`、`payment_requested`、`mock_payment`、`fulfillment_succeeded`。
- 重复签名回调只增加一条 `payment_duplicate`，履约 attempts 仍为 1。
- 商品改价后，新订单使用新价格，旧订单金额和商品快照不变。
- 商品下架后不再出现在公开目录，新订单被拒绝，历史订单仍可查询。
- 免费商品直接进入 paid 并完成 demo 履约。

验证命令：

```bash
pnpm --filter @mosaic-base/order-service test
pnpm --filter @mosaic-base/order-service build
pnpm --filter @mosaic-base/order-service verify:closed-loop
pnpm --filter @mosaic-base/core test
pnpm --filter @mosaic-base/legacy-admin test -- --runTestsByPath src/constants/routes.service-menu.test.js --watchAll=false
```

## 6. 后续扩展边界

### 支付

新增微信、支付宝、Stripe 或聚合支付时，实现 `IPaymentProvider` 并注册到 `PaymentProviderRegistry`。provider 只负责渠道协议和验签；订单状态、事件和履约仍由 order-service 负责。

### 二方/三方活动

营销活动不能直接写订单表或订单库。后续通过规范化订单事件、最小权限的 adapter 和幂等订单号接入。三方代码只接受源码，由平台审计、构建、注入密钥和部署；不把数据库凭据交给合作方。本期没有实现远程履约运行时，不把 demo handler 冒充成三方能力。

## 7. 开发数据

本轮验证产生的开发用户、订单、事件和测试商品保留在开发库，作为可追踪记录；未执行删除或清理，避免在没有明确授权时破坏验证证据。
