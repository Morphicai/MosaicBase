# Proposal

## Why

进程内 Mock 已覆盖商品、一次性付款、订阅、履约和退款。下一步让同一套 Commerce 业务规则通过独立供应商服务工作，并用正常购买入口验证动态接入、故障恢复及旧单查证。

## What Changes

- 在 `packages/commerce-provider-mock` 维护长期使用的 Mock 供应商服务，独立构建镜像并管理持久卷。它面向开发、CI 和隔离验收，也作为新供应商接入的参考实现。Node 和 Browser MF 由 Mosaic 现有 Services 与 MF 注册表登记、授权及激活。
- Commerce 连接绑定已批准的供应商能力、契约主版本、商户和环境。订单服务动态解析 Node 能力，统一购买客户端根据结账动作加载 Browser 能力。商品、订单、付款确认、退款额度和履约交接沿用既有业务入口。
- 接入统一的内部供应商事件入口。服务端验明通知来源、持久化事件并查询原交易。商店回跳、通知、Admin 补查和自动付款使用同一套订单确认规则。
- 通过两种计价、人工与自动付款、固定月付和原单部分退款验证参考供应商。增加停售、发行切换、回滚及服务重启验收。真实供应商在独立 Mock 验收后按各自变更推进。

## Capabilities

### New Capabilities

### Modified Capabilities

- `commerce-contract` 定义可独立消费的分端供应商能力及通用结账动作。
- `payment-provider-registry` 补充按已授权 MF 能力和原连接解析，并区分新售与存量操作。
- `commerce-provider-integration` 补充独立 Mock 服务、受授权事件接收及业务入口验收。

## Impact

- 涉及 `packages/commerce-contract`、`packages/order-service` 的服务端、店铺与 Commerce Admin、`packages/commerce-provider-mock` 及 Compose 配置。
- 复用 Core 的应用声明发现、MF 发行、服务身份及 Gateway。增加独立供应商控制与事件入口所需的显式服务授权。
- 验收使用隔离数据卷与样例业务交付。动态连接使用新契约，历史原型订单迁移没有交付任务。 [MF 总体方案](../../../../docs/public-build/COMMERCE_PROVIDER_MF_DESIGN.md) · [现有 Mock 验收](../2026-12-16-strengthen-commerce-provider-foundation/tasks.md#验收证据)
