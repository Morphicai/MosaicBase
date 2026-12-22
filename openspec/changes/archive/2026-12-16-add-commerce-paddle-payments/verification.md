# 独立 Paddle 原型验收记录

2026-12-16 将旧变更归档。原实施清单记录 8/25 项完成，条目和勾选保留为当时的进度。后续开发以 [内置 Commerce 设计](../../../../docs/public-build/COMMERCE_BUILT_IN_DESIGN.md) 为准。

## Mock 联验

本地用独立 HTTP 入口运行 Commerce 宿主和 Mock Provider，并分别保存订单、渠道交易和业务记录。

- 从空目录发布一次性商品，经统一 SDK 下单和支付。核对原订单、模拟实收、部分退款及两版业务回执。
- 月付首购与下一账期各有付款订单。第二个应用用自己的规则交付，复用同一 SDK。切换新单路由后，旧订单仍由原 Provider 处理售后。
- 验证重复通知、旧票据、未知结果后的补查、关单后重开以及业务回执丢失后的重投。测试连接在正式收款环境被拒绝。

## Paddle 沙箱首笔一次性付款

2026-12-15 使用 Commerce 部署 `38` 和 Paddle Provider 部署 `35`。买家通过公网店铺购买 Mosaic Sandbox Token Pack，批准报价 USD 7.62，含 USD 0.62 税。

| 核对项 | 结果 |
| --- | --- |
| Mosaic 订单 `cc0a7d68-301c-4843-9c7b-127b9a12f949` | 买家订单页及买家、客服接口均显示 `paid` |
| Paddle 交易 `txn_01m9x21dwnrynbtt70ndn2brj3` | `completed`，绑定同一 Mosaic 订单 |
| 测试扣款 `2e76ba0b-5da7-4792-8994-c83eef87f2cb` | Paddle 返回 `captured` USD 7.62，Mosaic 对账记录为 `applied` |
| 通知 `ntf_01m9x23qa0w8gqkmcfj7jtgrzt` | `transaction.completed` 已投递，公网端点返回 HTTP 200 |

该订单生成了待处理的履约记录。权益交付、月付、关单和退款留在原清单的开放项中。联验后通知目标恢复为仅模拟，原 Commerce 沙箱部署的 Internal Gateway 接线需要在容器替换后重建。

## 原型代码与旧需求

本地 Git 分支 `archive/commerce-paddle-prototype-20261216`（提交 `3e612b9d`）保存四个 Commerce Package、三个联验示例、原实施清单、旧版需求全文和工作区依赖。可用以下命令读取该版本的文件。

```sh
git show archive/commerce-paddle-prototype-20261216:examples/commerce-sandbox/README.md
git show archive/commerce-paddle-prototype-20261216:docs/public-build/COMMERCE_AND_MULTI_DOMAIN_REQUIREMENTS.md
```
