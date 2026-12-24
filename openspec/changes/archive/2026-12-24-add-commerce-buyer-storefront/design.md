# Design

## Context

当前验收店铺由订单服务的买家 API 控制器返回 HTML 和脚本。脚本同时持有商品渲染、同源 HTTP、确认报价、恢复购买及动态收银台逻辑。商品、支付、订阅和交付已有可复用的服务端契约，后台闭环已在独立 Mock 上验收。 [验收店铺](../../../../packages/order-service/public/storefront/storefront.js) · [后台验收](../2026-12-24-complete-commerce-admin/tasks.md#评审修复复验)

## Goals / Non-Goals

正式店铺是买家 SDK 的首个完整消费方。另一个业务页面可以独立加载同一能力，自定义付费墙及购买后操作。订单服务继续确认交易与交接，业务服务保有自己的权益账本。真实供应商、业务侧 Token 账本、跨域会话和完整买家订单列表按各自后续需求推进。

## Decisions

### 1. 同一服务承载独立页面和 API 入口

将店铺构建为订单镜像中的独立 React 浏览器制品。首版用 `/shop` 展示目录，`/shop?product=<商品代码>` 支持商品直达，`/shop/orders/<订单号>` 打开原单。通过服务目录为现有 `order-service` 批准归属明确的 `/shop/*` Page Zone。页面使用部署配置绑定到一个 Commerce 应用，目录、报价与订单访问继续由买家 API 校验应用、Realm 和会话。

| 入口 | 用途 | 运行时约束 |
| --- | --- | --- |
| `/shop/*` | 目录、报价确认页、原单视图和页面制品 | Portal Page Gateway 签名，上游仅接收允许的页面路径和 GET/HEAD |
| `/api/commerce/v1/apps/:appKey/*` | 买家 SDK 请求 | 既有 Public API Gateway 和买家身份校验 |
| `/embed/order-service` → `/admin/commerce/*` | 商品、渠道、订单及售后管理 | 既有 Admin iframe、应用和资源权限 |
| `/internal/commerce/*` | 核单、交付和退款交接 | 既有服务身份及应用绑定 |

当前订单服务入口校验仅接受已配置的 API 和管理平面。新增页面时将允许的 `page` 平面、站点命名空间、签名受众和店铺制品前缀加入校验。使用包含前缀的资源链接和明确的深链入口，确保直接打开和刷新沿相同路由到达。使用平台登录回跳，业务返回路径由宿主按同源配置校验。独立的 Morphix 页面可以走自己的 Zone 并直接调用 SDK，首版店铺随已有 Commerce 镜像交付。 [现有入口校验](../../../../packages/order-service/src/main.ts) · [Portal 页面命名空间](../../../specs/c-end-page-namespace/spec.md)

### 2. 买家 SDK 与供应商 SDK 各自发布

买家 SDK 使用独立的工作区包，复用 `commerce-contract` 的公开类型与 Shell 的 HTTP 和 Auth 接入。首版建议包名 `@mosaic-base/commerce-web-sdk`，在平台的版本化 Browser MF 发布流程中注册独立能力 `commerce.buyer`。参考 `content.articles` 的发现和实例化方式，将 Commerce SDK 的发行与内容发布解耦。运行时在宿主注入买家同源请求策略及受控 `appKey`。 [内容 SDK](../../../../packages/client-sdk/README.md) · [独立供应商能力](../../../specs/commerce-contract/spec.md)

SDK 提供商品目录、报价、建单、发起支付、执行结账、查询原订单和读取关联订阅。宿主负责布局、确认动作和回跳展示。SDK 从付款响应取得结账动作，读取已批准的 Browser MF 或打开经核验的 HTTPS 跳转，完成或关闭交互后读取原单。没有结账动作时直接按服务端状态显示。SDK 交给页面的是买家所需的字段和可处理的错误类型，票据只在当前结账交互中使用。

### 3. 购买意图可恢复，付款和交付按各自事实展示

商品价格由目录和报价驱动。页面展示未结算价格、税费与最终金额的差异，订阅商品标示购买周期。保存待恢复的最小标识，包括应用、Realm、买家范围、报价 ID、请求 ID 和已知订单号。重新打开页面优先读原单。未知结果沿原付款继续查证；明确失败后由买家确认重试。浏览器临时状态随账号切换清理，付款事实保存在订单服务。

```mermaid
sequenceDiagram
    actor Buyer as 买家
    participant Page as 店铺与买家 SDK
    participant Commerce as Commerce
    participant Provider as 独立 Mock
    participant Business as 获授权的业务后端
    Buyer->>Page: 浏览商品，登录并确认报价
    Page->>Commerce: 以报价和请求 ID 建单
    Page->>Commerce: 发起或恢复原单付款
    Commerce->>Provider: 使用原付款标识发起结账
    Commerce-->>Page: 返回结账动作或当前状态
    Page->>Provider: 需要交互时打开收银台
    Provider->>Commerce: 投递归一化事件
    Commerce->>Provider: 查询并核实原交易
    Page->>Commerce: 返回或刷新后查询原单
    Commerce-->>Page: 已核实付款与交付进度
    Business->>Commerce: 读取同一订单的交接记录
```

付款与交付分别渲染。业务交接进度来自 Commerce 原单，具体 Token 到账由业务后端确认。验收中使用一次性 Token 包展示交接进度，另一个订阅商品可以使用本地样例凭据展示模拟交付。独立 Mock 的手动和自动模式均使用同一付款入口。 [交付和退款交接](../../../../packages/order-service/README.md#business-delivery-and-refunds)

### 4. 使用 Mosaic 的站点设计系统

从 `site.config` 读取品牌与站点文案，复用平台导航、语言和登录入口，使用 `@mosaic-base/site-kit/styles.css`、同一主题偏好和适合浏览器的共享组件原语。复用 SiteKit 的按钮、对话框、表单与状态样式，必要时为复用的原语提供窄导出。现有 `SiteLayout` 和 `SiteRuntime` 依赖 Next 路由，本期由店铺适配站点页头、内容容器和页脚数据，在现有订单镜像内运行。 [站点布局](../../../../packages/default-site/README.md) · [Mosaic 主题规范](../../../specs/platform-design-language/spec.md)

视觉验收以当前站点为参照。目录用商品卡片突出商品名称、金额、账期与购买操作。确认界面明确展示金额与币种，结果界面突出付款进度及下一步。用桌面和 360 CSS 像素窄屏记录目录、确认、收银台和结果，覆盖深浅主题、语言切换、键盘焦点和长错误信息。

## Risks / Trade-offs

| 风险 | 处理 |
| --- | --- |
| 页面路由命中，但新平面在订单服务被拒绝 | 从 Portal 验证签名上下文与资源路径，并覆盖深链刷新、直接访问服务端口以及停用页面入口 |
| 业务页面将收银台返回解释为已支付 | 从原订单读取已核实状态。查证尚未完成时显示处理中，提供手动刷新 |
| 正式店铺实际加载了不支持的 SDK 或供应商发行 | 校验能力主版本及所选结账动作。显示可恢复的不可用状态，并沿原单查询 |
| 店铺与站点视觉随主题改变而分离 | 复用主题变量和偏好，使用首页与店铺的桌面、移动端对照截图验收 |

## Migration Plan

1. 构建 SDK 包和 Browser MF，接入平台发布流程。在本地先由独立业务页面验证消费。
2. 将店铺制品构建进现有订单镜像，批准本地页面入口。复用已有数据卷、应用绑定、Admin 入口及独立 Mock 发行。
3. 从正式店铺路由执行验收，并检查原 API 路由上的既有验收入口。回退时可以停用店铺页面入口或选择旧 SDK 发行，已有订单继续按原入口查询。
