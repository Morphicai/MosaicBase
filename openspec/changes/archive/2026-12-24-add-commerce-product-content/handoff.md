# Commerce 商品内容与履约交接

交接基线为 2026-12-22 的 P0–P4 实现。P4 Mock 验收与本地预览更新已完成。验收过程、订单和退款编号见 [任务记录](tasks.md#p4-补充回归)。这是接手入口，架构细节回到 [设计](design.md) 和 [公共内容引擎评审](content-engine-review.md)。

## 代码与职责

| 区域 | 接手入口 |
| --- | --- |
| 公共内容能力 | [content-contract](../../../../packages/content-contract/src)、[content-engine](../../../../packages/content-engine/src)、[content-ui](../../../../packages/content-ui/src)。共享字段契约、校验规则和编辑组件。Core 管理 CMS 记录与共享元数据，Commerce 管理商品资料及发布。 |
| 商品及交易 | [目录服务](../../../../packages/order-service/src/business/commerce/commerce-catalog.service.ts)、[发布快照迁移](../../../../packages/order-service/src/migrations/1797382800015-CommercePublishedContent.ts)、[Commerce 集成测试](../../../../packages/order-service/src/business/commerce/commerce.integration.spec.ts)。分类决定默认商品类型，商品保存实际类型。草稿和已发布内容独立。报价和订单保留交易条款及购买时的展示快照，扩展字段按消费者命名空间存储。 |
| 宿主与嵌入 | [Commerce 宿主路由](../../../../packages/mosaic-admin/src/lib/commerce-route.ts)、[片段鉴权](../../../../packages/order-service/src/business/commerce/commerce-admin-workspace.controller.ts)、[旧嵌入入口](../../../../packages/mosaic-admin/src/components/embedded-service-page.tsx)。ESMApp beta.12 保留 Next 原生导航、共享 layout 与目标页鉴权。服务端片段提供启动数据和加载壳，Commerce 在浏览器渲染业务界面。预览使用 /commerce，旧 /embed/order-service 跳转到新路由，iframe 仍有独立接入分支。 |

商品页片段应要求商品读取权限。所有片段统一要求订单读取权限曾导致受限运营账号收到 403。修复按订单、商品、支付和设置路由分别授权，同时校验 App 归属。测试覆盖允许访问本 App 商品片段、拒绝跨 App 商品片段和拒绝订单片段。

## 原预览记录与复验

- 原预览 Admin 使用本机 62227 端口，店铺使用 62226 端口。原实例当前停用。重新验收使用隔离 Compose 预览及临时账号。
- 验收镜像为 `mosaic/core:content-p4`（`e699f9102595`）、`mosaic/order-service:content-p4-scoped`（`7721598ab819`）及 `mosaic/admin-commerce:esmapp-beta12`。本地预览配置入口为 `.dev/commerce-admin-preview/images.json` 和 `compose.sh`。这些是本机地址及镜像标签，接手人在其他机器需要取得镜像或重新构建。
- 预览迁移保留原数据卷。验证记录为 14 个商品、14 笔订单、2 笔退款、3 个 App，7 个在售商品成功回填发布快照。后续更新继续在隔离环境运行交易，切换预览镜像前备份并核验 SQLite。发布快照存在时迁移会拒绝向下回退，恢复前应先确认备份时点之后是否有新写入。
- 原预览只读冒烟已通过 Demo、Market 店铺卡片、轻量目录、商品详情及 Admin 登录入口。新版隔离预览可单独验收商品表单错误定位、两 App 登录后的目录和预览权限。

运行本地测试和规范校验：

```sh
pnpm --filter @mosaic-base/order-service test
pnpm --filter @mosaic-base/commerce-web-sdk test
openspec validate commerce-product-content --type spec --strict
```

浏览器和交易联验入口是 [verify:closed-loop](../../../../packages/order-service/scripts/verify-closed-loop.mjs)。具备本地 Docker 镜像和 Playwright Edge 后，以如下配置运行。每个场景使用独立 Compose 项目和临时账号：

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

商品表单和预览权限可使用同步构建的 Core、Admin、Portal、Default Site 及订单镜像单独验证：

```sh
MOSAIC_COMMERCE_TEST_ADMIN_PREVIEW=true pnpm --filter @mosaic-base/order-service run verify:closed-loop
```

测试镜像通过 `MOSAIC_COMMERCE_IMAGE` 和四个 `MOSAIC_COMMERCE_TEST_IMAGE_*` 变量指定。这个场景使用订单服务内置 Mock 销售方案，验证商品预览和发布，同一轮覆盖两个 App 的隔离边界。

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

五项已完成 Commerce 变更已同步正式规范并归档。P4 验收为 21/21，Paddle 为 8/22。全量 strict 的既有 `identity-source-method-application` 变更需要保留 Feishu Web 的两条邮箱授权场景，该问题已在 Dev 基线上复现。[P4 验收对照](tasks.md#交接验收对照)。

Admin 最后两项在独立 Compose 预览 `commerce-check-39d555f3` 通过。订单服务使用既有 ARM64 候选镜像及本轮编译产物，验收镜像 ID 为 `sha256:adec60743e7c081013f69516c10f6607e8314d22c3c10c8ab38ce47e33e18a7e`。浏览器通过真实 Admin 登录建立两个受限账号的会话。各账号只能读取和预览本 App 商品，跨 App 页面及无权接口拒绝。ESMApp 的真实发布校验把错误带回对应语言的输入框，保留另一种语言并可修正后发布。iframe 另验证了模拟保存失败时的富文本定位。

## 2026-12-24 共享 Dev 验收

共享 Dev 运行 `bfc2ec7d2db440966dc7569b712a6f9235f8fb51`。部署侧 7 个容器健康，9 项基础探测通过。部署所用 Linux AMD64 镜像 ID：

| 镜像 | Image ID |
| --- | --- |
| CMS 单镜像 | `sha256:19b03911cd921ebca19f87477e072961fe27f61bb5069e7eff7e4487b93fab5d` |
| 订单服务 | `sha256:90b9febfc3290678a4e77c4bae759e63e42783a6eacacb4f307534d0adea7ec3` |

| 环境 | 已验证 |
| --- | --- |
| 共享 Dev，实际管理员只读 | 用户确认登录后打开「导航菜单」，已有条目正常显示。匿名菜单管理 API 返回 401。Portal 的中英文菜单 API 与首页 HTML 均包含 `/blog` 和 `/marketing`。 |
| 同宿主、同版镜像的隔离实例 | 菜单写入和 Portal 渲染，受限账号拒绝，应用登记与读回，草稿隐藏，发布内容经 Portal Gateway 读回。 |
| 部署数据和隔离恢复 | 订单 SQLite 迁移 2 → 16，完整性通过且原商品保留。两个 PostgreSQL 库与订单数据已在隔离副本恢复验证。 |

## 接手待办

Paddle 继续验证 Mosaic 原单结账、Webhook 和退款。纯客户端挂载仍是独立架构评估。
