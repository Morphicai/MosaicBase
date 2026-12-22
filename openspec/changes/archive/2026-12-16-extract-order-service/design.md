## Context

order 模块是当前业务模块里体量最大、内部逻辑最复杂的一个：虚拟商品/角色转区/
建公会等多种"产品处理器/校验器"、支付回调（第三方网关）、订单状态机、mock
支付（测试用）。它目前没有与其它业务模块的实际耦合（`order.module.ts` 声明
导入了 `UserModule` 但全库搜索确认 `UserService` 在 order 模块内零调用点，
是历史遗留的多余 import），这一点和 partner-service 迁移前的
"零跨业务依赖"情况类似，属于适合独立拆分的信号。

本次复用 `extract-partner-service` 和 `extract-marketing-service` 已经验证过的
迁移路径，不重新设计方法论。

## Goals / Non-Goals

**Goals:**
- order 模块整体迁移为独立服务，功能行为不变（下单、支付回调、订单查询确认、
  各类产品处理器逻辑）
- 落地前清理 `UserModule` 死依赖
- 验证 SDK 强约束（决策④）在第二个真实迁移场景下依然可行

**Non-Goals:**
- 不在本次实现订单域"待补齐"清单里的能力（SKU 管理后台、退款售后、定价折扣
  联动、财务对账）——这些是后续独立的功能性变更
- 不实现订单域与营销域之间的优惠券/折扣规则联动。这是 design.md
  （中台分层架构文档）明确指出的"典型的不同团队但有真实依赖"案例，一旦要做，
  必须通过 HTTP 接口调用营销域（此时应已作为 `marketing-service` 独立存在），
  不能因为两个域关系近就开始互相读表——但具体怎么联动是另一个变更的范围，
  本次只是先把 order 拆成独立服务，为将来这个联动打好边界基础
- 不处理支付网关本身的账号/密钥迁移（沿用现状的第三方支付配置方式，不是
  本次迁移的范围）

## Decisions

**先做营销域，后做订单域**：`extract-marketing-service` 内部依赖更简单
（只有一处 reward-claim-record → activity 的调用需要清理），订单域内部逻辑
更复杂（多种产品处理器）、且是收入相关的关键路径，出问题的影响面更大。
用营销域先验证一遍"迁移路径 + SDK 强约束"组合在没有 partner-service 那种
`forwardRef` 循环依赖场景下是否顺畅，降低订单域迁移的不确定性。

**在迁出前保留 `UserModule` 的运行时依赖**：全库搜索确认 order 业务代码零调用
`UserService`，但真实启动验证发现 `AdminOrderController` 的旧
`JwtAuthGuard/RolesGuard` 仍需要该模块提供 `UserService`。因此单体阶段不能提前
删除导入；独立服务改用 introspect guard 后，`order-service` 不携带 `UserModule`，
再从 mosaic-core 删除整个 order 模块时一并消除这条依赖。

## Risks / Trade-offs

**[风险] order 模块的多种产品处理器（角色转区、建公会等）可能存在类似
partner-service 迁移中发现的历史遗留 bug（表名前缀、鉴权挂错类型等），
体量更大意味着排查面更大**
→ 缓解：沿用 `extract-partner-service`/`extract-marketing-service` 建立的
验证方法——迁移过程中发现的零风险历史缺陷可以顺手修复并记录，不视为迁移
引入的新问题，但要预留比营销域更多的验证时间，不按"纯搬运"估工时

**[风险] 支付回调是外部第三方网关发起的请求，迁移后回调地址（域名/路径）
如果发生变化，会导致线上支付回调失败**
→ 缓解：仓库内未发现第三方网关 URL 配置，当前公开路径固定为
`/api/biz/order/payment-callback`。迁移后保持该路径不变，并由 `mosaic-portal`
按 `/biz/order` 动态分流；正式切流前核对支付平台侧的 URL 指向 C 端入口，不能
指向管理后台 Caddy 的固定 `mosaic-core` 上游。

## Migration Plan

复用 `extract-partner-service`/`extract-marketing-service` 的迁移路径
（落地前修复 → 骨架搭建 → 业务搬迁 → 服务目录接入验证 → 删除原代码 →
存量单测迁移 → 验收），具体任务分解见 tasks.md，其中支付回调路径的验证是
本次特有的、需要额外关注的一步。

## Open Questions

- 支付网关的回调地址配置：仓库内未发现配置来源，按外部平台手动配置处理。
  正式切流前必须核对其仍指向 C 端入口的 `/api/biz/order/payment-callback`；
  如果当前公网域名仍指向管理后台 Caddy，则需要在切流窗口调整入口或 URL，不能
  把这件事假设为服务目录自动完成。
