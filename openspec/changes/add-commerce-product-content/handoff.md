# Commerce 商品内容与履约交接

交接基线为 2026-12-22 的 P0–P4 实现。P4 Mock 验收与本地预览更新已完成。验收过程、订单和退款编号见 [任务记录](tasks.md#p4-补充回归)。这是接手入口，架构细节回到 [设计](design.md) 和 [公共内容引擎评审](content-engine-review.md)。

## 代码与职责

| 区域 | 接手入口 |
| --- | --- |
| 公共内容能力 | [content-contract](../../../packages/content-contract/src)、[content-engine](../../../packages/content-engine/src)、[content-ui](../../../packages/content-ui/src)。共享字段契约、校验规则和编辑组件。Core 管理 CMS 记录与共享元数据，Commerce 管理商品资料及发布。 |
| 商品及交易 | [目录服务](../../../packages/order-service/src/business/commerce/commerce-catalog.service.ts)、[发布快照迁移](../../../packages/order-service/src/migrations/1797382800015-CommercePublishedContent.ts)、[Commerce 集成测试](../../../packages/order-service/src/business/commerce/commerce.integration.spec.ts)。分类决定默认商品类型，商品保存实际类型。草稿和已发布内容独立。报价和订单保留交易条款及购买时的展示快照，扩展字段按消费者命名空间存储。 |
| 宿主与嵌入 | [Commerce 宿主路由](../../../packages/mosaic-admin/src/lib/commerce-route.ts)、[片段鉴权](../../../packages/order-service/src/business/commerce/commerce-admin-workspace.controller.ts)、[旧嵌入入口](../../../packages/mosaic-admin/src/components/embedded-service-page.tsx)。ESMApp beta.12 保留 Next 原生导航、共享 layout 与目标页鉴权。服务端片段提供启动数据和加载壳，Commerce 在浏览器渲染业务界面。预览使用 /commerce，旧 /embed/order-service 跳转到新路由，iframe 仍有独立接入分支。 |

商品页片段应要求商品读取权限。所有片段统一要求订单读取权限曾导致受限运营账号收到 403。修复按订单、商品、支付和设置路由分别授权，同时校验 App 归属。测试覆盖允许访问本 App 商品片段、拒绝跨 App 商品片段和拒绝订单片段。

## 预览与复验

- 本机 Admin 为 http://127.0.0.1:62227/commerce/product。店铺为 http://127.0.0.1:62226/shop，可加 `?app=market` 查看第二个 App。本次核对 Core、订单服务和 Admin 容器均健康。
- 验收镜像为 `mosaic/core:content-p4`（`e699f9102595`）、`mosaic/order-service:content-p4-scoped`（`7721598ab819`）及 `mosaic/admin-commerce:esmapp-beta12`。本地预览配置入口为 `.dev/commerce-admin-preview/images.json` 和 `compose.sh`。这些是本机地址及镜像标签，接手人在其他机器需要取得镜像或重新构建。
- 预览迁移保留原数据卷。验证记录为 14 个商品、14 笔订单、2 笔退款、3 个 App，7 个在售商品成功回填发布快照。后续更新继续在隔离环境运行交易，切换预览镜像前备份并核验 SQLite。发布快照存在时迁移会拒绝向下回退，恢复前应先确认备份时点之后是否有新写入。
- 预览只读冒烟已通过 Demo、Market 店铺卡片、轻量目录、商品详情及 Admin 登录入口。登录后冒烟由接手人使用已有的受限账号完成。旧临时验收凭据文件已不可用。分别进入商品目录，确认当前 App、已有已发布商品及预览入口可用。Market 账号还应确认 Demo 商品与订单页面权限拒绝。完整后台编辑及 Mock 交易已经在隔离环境验证。

运行本地测试和规范校验：

```sh
pnpm --filter @mosaic-base/order-service test
pnpm --filter @mosaic-base/commerce-web-sdk test
openspec validate add-commerce-product-content --strict
```

浏览器和交易联验入口是 [verify:closed-loop](../../../packages/order-service/scripts/verify-closed-loop.mjs)。具备本地 Docker 镜像和 Playwright Edge 后，以如下配置运行。每个场景使用独立 Compose 项目和临时账号：

```sh
export MOSAIC_COMMERCE_IMAGE=mosaic/order-service:content-p4-scoped
export MOSAIC_COMMERCE_MOCK_IMAGE=mosaic/commerce-provider-mock:mock-closeout
export MOSAIC_COMMERCE_TEST_IMAGE_CORE=mosaic/core:content-p4
export MOSAIC_COMMERCE_TEST_IMAGE_ADMIN=mosaic/admin-commerce:esmapp-beta12
export MOSAIC_COMMERCE_TEST_IMAGE_PORTAL=mosaic-base/portal:2b4f650d
export MOSAIC_COMMERCE_TEST_IMAGE_DEFAULT_SITE=mosaic-base/default-site:app-markets-auth
export MOSAIC_COMMERCE_TEST_PROVIDER=mf
MOSAIC_COMMERCE_TEST_APP_MARKETS=true MOSAIC_COMMERCE_TEST_ESMAPP_HISTORY=true pnpm --filter @mosaic-base/order-service run verify:closed-loop
MOSAIC_COMMERCE_TEST_STOREFRONT=true MOSAIC_COMMERCE_TEST_PRODUCT_CONTENT=true pnpm --filter @mosaic-base/order-service run verify:closed-loop
MOSAIC_COMMERCE_TEST_STOREFRONT=true pnpm --filter @mosaic-base/order-service run verify:closed-loop
MOSAIC_COMMERCE_TEST_TRANSACTION_ENGINE=true pnpm --filter @mosaic-base/order-service run verify:closed-loop
```

脚本留有等待 Core 认证限频恢复的间隔。多组并发前先确认 Docker 有足够的网络地址和资源。失败环境按脚本输出的项目名检查，避免误操作预览工程。

## 2026-12-24 Dev 与 Commerce 本地集成

Dev 首先合入本地 `main`（`9224332d`），Core、Admin、Site Kit 定向测试及四个生产构建通过，浏览器菜单验收覆盖三种权限场景。Commerce 在该基线上独立评审，冻结安装、权限对账和生产构建通过。Commerce 候选测试结果为 Core 278 项通过、7 项跳过，订单服务 72、Admin 141、Site Kit 182、买家 SDK 6、内容引擎 7 项通过。

隔离 Compose 验收记录（订单服务最终镜像补入默认 iframe 导航修复，双 App 和通用 MF 在最终镜像上复跑）：

| 场景 | 项目 | 结果 |
| --- | --- | --- |
| 自管业务交易 | `commerce-check-d24de163` | 付款、发券进程退出与恢复、并发重放幂等、退款及季度订阅通过 |
| P4 商品内容 | `commerce-check-de75916c` | 共享元数据、分类、洁牙卡支付与履约、双语发布、下架、原单部分退款通过 |
| 双 App | `commerce-check-435ca94a` | 最终订单镜像复跑，三币种原单退款、跨 App 隔离、续费恢复、受限运营、分类默认类型、双语发布与旧订单快照通过 |
| 买家店铺 | `commerce-check-6cab569e` | 登录返回、丢失建单响应、恢复结账、唯一交接、月/季/年订阅、主题与语言、店铺停用通过 |
| 通用 MF | `commerce-check-9e163cf1` | 买家网关故障恢复、独立 Node MF、原单付款与部分退款、默认 iframe 的连接诊断及价格复核、订阅取消重试、发行 1.0.0 → 1.0.1 → 1.0.0 与原交易一致性通过 |

本机 Linux ARM64 验收镜像标识（image ID 的前 12 位）如下。发布时需记录实际部署的镜像摘要和源码 SHA。

| 服务 | `mosaic-local/` 下的镜像标签 | Image ID |
| --- | --- | --- |
| Core | `core:final-dev-commerce-20261224` | `ee93c14b5832` |
| Admin | `admin:dev-commerce-20261224` | `79c9f47776a3` |
| Portal | `portal:dev-commerce-20261224` | `35e73f524ac9` |
| Default Site | `default-site:dev-commerce-20261224` | `e86e329a0072` |
| Order | `order-service:dev-commerce-20261224`（首次） | `788fa6c4a356` |
| Order | `order-service:final-dev-commerce-20261224` | `6632dc99bc9c` |
| Mock | `commerce-provider-mock:dev-commerce-20261224` | `6b33d990dca6` |

五项已完成 Commerce 变更已同步正式规范并归档。P4 保留 16/21，Paddle 保留 8/22，两项 strict 校验通过。全量 strict 的既有 `identity-source-method-application` 变更需要保留 Feishu Web 的两条邮箱授权场景，该问题已在 Dev 基线上复现。

## 接手待办

1. **部署并核对共享 Dev 的集成版本。** 在本地集成通过后按 [项目路线图](../../../ROADMAP.md#phases-and-completion-criteria) 验收共享 Dev，记录源码 SHA 与镜像摘要。上面的旧预览镜像来自 P4 原交付工作区。
2. **完成预览登录后冒烟。** 使用已有授权账号执行上面的只读清单，记录两种账号的 App 可见范围和页面结果。
3. **关闭 OpenSpec 原始条目后再归档。** 3.1、3.2 和 P0–P4 已记录验收。第 1、2 节的证据映射见 [验收对照](tasks.md#交接验收对照)。对剩余边界补专项证据，再同步正式 spec 并归档。
4. **独立后续工作。** Paddle 沙箱仍是支付供应商验收项。纯客户端挂载属于单独架构评估。网关断线恢复专项需要单独复验。三者不属于本轮 Mock 交付闭环。
