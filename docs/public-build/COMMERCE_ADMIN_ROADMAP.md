# Commerce 管理后台闭环路线图

本阶段沿用 Mosaic Admin 的 iframe 入口，用本地独立 Mock 打通供应商接入、商品运营、售后和异常处理。后台微前端的宿主路由和挂载方案留待 Commerce 验收后单独分析。Paddle 一次性支付已归档，固定月付已完成共享 Dev 买家验收并归档。 [管理后台实施规范](../../openspec/changes/archive/2026-12-24-complete-commerce-admin/proposal.md) · [现有 Mock 验收](../../openspec/changes/archive/2026-12-16-add-commerce-provider-mf-loop/tasks.md#验收证据) · [Paddle 一次性归档](../../openspec/changes/archive/2026-12-29-add-commerce-paddle-checkout/tasks.md) · [Paddle 月付归档](../../openspec/changes/archive/2026-12-30-add-commerce-paddle-subscriptions/tasks.md)

## 当前后台

Commerce 已有支付连接、商品目录、渠道绑定、订单、订阅账期、模拟退款和部分补查入口。商品运营可以从供应商读取 Product 和 Price，在现有 Mosaic 商品上配置渠道。后台由 iframe 承载，子应用使用 Ant Design。订单列表当前最多读取最新 100 条，已知订单号可以直接查单。服务端分页、组合筛选和独立原单时间线仍待补齐。 [后台实现](../../packages/order-service/admin-app/src/main.jsx) · [渠道配置](../../packages/order-service/admin-app/src/channels.jsx) · [订单查询](../../packages/order-service/src/business/commerce/commerce-order.service.ts)

平台 Services 已有应用发现、集成审批、服务授权、MF 激活和回滚。支付连接当前主要呈现可售或停购。后台还需要显示实载发行、商户和环境、能力和核验结果，并能从异常进入对应交易、退款或订阅处理页。 [Services 与 MF](../MF_REGISTRY.md#discover-and-enable-a-business-extension) · [启售核验](../../packages/order-service/src/business/commerce/commerce-channels.service.ts)

## 三类角色与完成条件

| 角色 | 需要的能力 | 可验收的结果 |
| --- | --- | --- |
| 平台运维 | 在 Services 登记供应商服务，审批路由及授权，激活或回滚发行。在 Commerce 查看连接使用的商户、环境、契约与实载版本。验证目录、结账和事件通路，启售、停购与恢复。按连接排查错误和待核对事件 | 运维从登记完成到可售能看到每项核验结果。停售拒绝新报价和新结账动作，原交易查证、订阅同步和退款仍能执行。回滚后可查证旧单，连接显示实际生效版本 |
| 业务运营与客服 | 创建 Mosaic 商品，配置本地价格或绑定外部 Product/Price，核价、上架、下架。按应用、连接、环境、订单号及状态查单，查看报价快照、支付尝试、审计时间线与履约交接。按权限发起原单退款、核对未知结果，查询订阅并处理期末取消 | 运营从商品上架到店铺可购。收到买家反馈后可定位原单，区分待付、已核验、待核对与交接状态。退款在原单可追溯，批准后业务方能续读退款变化。订阅详情能区分已付账期、已安排取消和已取消 |
| 供应商开发者 | 用公开契约声明目录、报价、结账、查证、退款和订阅能力。独立发布兼容发行，维护自己的商品、价格和凭据。在隔离环境查连接自检、事件接收结果和可复制的关联编号 | 开发者沿接入指南发布 Mock 参考发行，在受控环境查证一个商户和一笔测试交易。运维审批后，运营可读目录、绑定并购买。开发者可以定位错误，业务权限仍按应用分配 |

平台 Services 管应用注册、发行和平台授权。Commerce「供应商与连接」管本应用的支付连接、状态和诊断，链接回对应的 Services 详情。Commerce「商品」和「订单」分别处理售卖配置与售后。供应商开发者在自己的服务或测试工具维护上游目录。业务通过 Internal 接口消费履约和退款交接，权益发放由业务处理。

## 本期后台入口

Mosaic Admin 从服务目录生成 Commerce 菜单，点击后进入 `/embed/order-service`。宿主校验入口权限并加载 `/admin/commerce/` 下的 iframe，沿用短期身份和主题、语言握手。供应商连接、商品、订单及详情由 iframe 内的 Commerce 工作区组织。业务请求继续走 Admin Gateway，Commerce 按应用和操作授权。 [宿主入口](../../packages/mosaic-admin/src/components/workspace-shell.tsx) · [管理入口协议](../../openspec/specs/admin-embed-protocol/spec.md)

```mermaid
flowchart LR
    Directory[Services 服务目录] --> Host[Mosaic Admin 菜单与宿主路由]
    Host -->|iframe 及短期身份握手| CommerceUI[Commerce 管理界面]
    CommerceUI -->|商品、连接、订单、退款| Gateway[Admin Gateway]
    Gateway --> Commerce[Commerce 订单服务]
    Commerce -->|目录、报价、查证| Provider[已授权供应商服务]
```

### UI 统一

Commerce 采用 Mosaic Admin 已使用的 shadcn 组件和语义主题。优先对齐表格、表单、筛选、状态标签、对话框与空态。Commerce 在自己的 iframe 中构建样式，使用现有握手传入的主题和语言。验收深浅主题、键盘焦点、表单校验、窄屏可用性和中英文案。 [Admin 组件来源](../../packages/mosaic-admin/src/components/ui/SOURCE.md) · [平台样式规范](../../openspec/specs/platform-design-language/spec.md)

## 实施顺序及验收

1. **从订单列表进入原单详情。** 在现有 iframe 内用 shadcn 实现服务端筛选和分页、订单详情及事件时间线。验收从 Commerce 菜单进入、打开已有 Mock 订单、核对原付款和履约交接，以及主题切换和应用隔离。
2. **完成运维闭环。** 复用 Services 的发现、授权、激活和回滚，补 Commerce 的连接核验、可售状态、诊断和待核对入口。验收从注册 Mock 到验证商户并启售，再暂停该连接，验证其他渠道和原单售后。运营可看到实际原因和下一步操作。
3. **完成运营闭环。** 完善商品与渠道配置、退款与订阅操作。先补已发现的原退款恢复和事件核验结果问题，再验收从建商品到购买、履约交接、原单部分退款、月付和期末取消。运营、客服与运维的默认权限分别验证。 [退款恢复边界](../../packages/order-service/src/business/commerce/commerce-refunds.service.ts) · [事件处理](../../packages/order-service/src/business/commerce/commerce-notifications.ts)
4. **让供应商开发者可重复接入。** 用独立 Mock 再走一次发布、审批、连接核验和查错。将部署、授权和关联编号整理到现有接入指南，作为后续 Paddle 适配的验收入口。 [参考供应商指南](../../packages/commerce-provider-mock/README.md)

## 后续微前端分析

MF 负责发现、发布和加载模块制品。后台同页挂载需要 Admin 宿主定义服务目录入口与能力 ID 的映射，并为模块分配菜单和 URL 前缀。一个待评估的方向是宿主接收导航、先核验入口权限，再在页面容器内挂载对应发行。业务模块解析前缀下的相对路径，宿主处理刷新、深链、历史导航和离开时卸载。当前平台已有 iframe、C 端 Multi-Zones、Admin 原生页面及 Browser/Node 能力加载，后台同页契约待验证。 [MF 注册表](../MF_REGISTRY.md) · [平台微前端变更](../../openspec/changes/micro-frontend/tasks.md)
