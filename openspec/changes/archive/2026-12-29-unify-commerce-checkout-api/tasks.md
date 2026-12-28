# Tasks

## 1. 统一契约与存储

- [x] 1.1 在 commerce-contract 定义三个起点、Checkout 快照、允许操作、受限投影、错误及支付动作。用独立 TypeScript 消费项目验证类型可用，覆盖无订单移交和不含执行数据的只读结果。
- [x] 1.2 扩展 Checkout 来源、修订、移交绑定、连接获准来源和付款执行记录。用当前迁移 18 的 SQLite 与 PostgreSQL 夹具验证升级、兼容读取和重复部署，保留历史订单、唯一约束和在途付款。
- [x] 1.3 将稳定购买键与报价、原单认领集中在订单服务，先接入旧建单入口。用并发测试证明相同意向返回一个 checkoutId、一张订单，不同意向冲突，旧请求重放不新增记录。
- [x] 1.4 在订单服务说明记录状态、幂等键、版本切换、历史冲突处置和回滚步骤。用迁移夹具核对每条恢复路径。

## 2. 交易资格和执行授权

- [x] 2.1 解开 Core、CommerceAccess 与 Admin 对至少一个官方页面的要求。用管理端和 Core 用例验证无页面主站、仅 Shop、仅托管、同时开通及拒绝错误身份绑定。
- [x] 2.2 让 Core 校验 v2 的精确方法、App、Realm、来源、挂载版本、委托步骤与连接范围。以真实 Gateway 测试起点类型限制、仅发起、仅查本次、撤销再登记、跨 App 和跨买家均不扩权。
- [x] 2.3 按连接保存执行域及合法恢复地址，区分主域移交、供应商目标和业务回单。用管理端测试验证旧单域默认值、第二执行域显式批准、未批准来源拒绝和回单被接管。
- [x] 2.4 更新管理员开通指南与权限示例。分别按说明建一个无官方页面的主站应用和一个只可移交的站点，核对最终生效范围。

## 3. 统一 Checkout API 和支付执行

- [x] 3.1 注册 v2 结账路由和精确公共平面白名单，实现创建、按权限读取、商品换价与确认。用 HTTP 用例验证三个起点、无登录、错误平面、旧选择晚到、确认丢包及已建单过期重放。
- [x] 3.2 实现显式移交、主站恢复和受限原站查单。用双来源测试验证可在确认前后继续、链接不能代替登录、无读取权仍能恢复丢失的移交链接、冷缓存读取无供应商外呼、授权失效不泄露状态。
- [x] 3.3 实现同页优先、托管、供应商外跳与服务端自动执行。用连接夹具验证无可执行路径不调用供应商，预留后不能换域，同域移交无循环，并发进入托管页只提交一次。
- [x] 3.4 复用核单和通知事务接入 refresh、显式失败重试、人工 Mock 完成及受控取消。用丢响应、进程退出、重复通知、过期、错金额和多窗口重试证明一笔成功、一次入账。
- [x] 3.5 将旧付款与托管入口转交统一服务，按 App 控制旧版新购。补充 API 样例，用旧链接、旧直接报价和待付单验证升级后恢复，订阅首购与续费路由不变。

## 4. 公开 SDK 与官方界面

- [x] 4.1 提供无 UI 的 CheckoutFlow 以及创建、恢复、订阅、报价、确认、支付、移交和补查。更新 SDK 指南，以无 React、无浏览器执行器的测试验证状态、错误、并发及身份切换。
- [x] 4.2 将 Paddle、Browser MF、外跳和手动 Mock 的动作校验与执行移入可选浏览器适配器。测试过期、错 Origin、错付款、未知版本、释放组件和失效回调。
- [x] 4.3 实现新窗口打开、拦截降级、有限次查询和手动刷新。用真实浏览器验证弹窗被阻止、提前关窗、伪造或丢失消息均只恢复原交易。
- [x] 4.4 提取可选的默认面板与弹窗，迁移 Shop 和独立页。通过依赖检查证明界面不直接请求交易接口或导入供应商，浏览器覆盖确认前不建单、税费、键盘、窄屏、回焦、重载、过期未付单恢复与独立页登录态监听。（默认面板当前暂置于 `packages/order-service/storefront-app` 供官方双入口复用；拆出独立可选 npm 包 `@mosaic-base/commerce-ui` 对标 `@mosaic-base/auth-ui` 已记入 `design.md` 与 `TASKS.md` 后续项。）
- [x] 4.5 交付纯公开 SDK 自定义页面样例。与两个官方入口使用同一套契约测试，核对同授权下的可用渠道、报价、确认、执行和结果恢复能力。

## 5. 联验与发布判据

- [x] 5.1 用隔离 Portal、Core、订单服务和 Mock 跑单域无页面、同域两种 UI、多域仅移交、已批准同页、独立 MF 和业务草稿。核对跨版本并发、重放和错误授权，保存同一订单及唯一成功付款的脱敏证据。（隔离联验 `2026-12-28T01:46:21Z`：`headless` `cbd7f7c5-93e6-4617-95ae-1c22adf024cc`、Shop 弹窗 `4263d8f1-6d44-425e-9072-a691d118b1d6`、独立页 `53553f34-3074-4a72-a0ae-ae17b2ef5bd5`、多域仅移交 `57655762-2ad6-45b6-975c-01fb3d7e7144`、已批准同页 `cdfbe5bb-cee8-4573-914b-be0715a974dc`、独立 MF `872966d9-7679-43e1-8b40-459086695205`、业务草稿 `f21c1045-9da3-489b-b26d-9fed60662343`、跨版本并发同 `checkoutId` 单 `2678c1f9-5020-4a9f-ace4-e7e193042a55`，均为 `paid` 且 `1/1` 唯一成功付款。）
- [x] 5.2 在隔离环境演练按 App 切换和回滚，验证新旧链接、在途付款查证、故障降级和无重复扣款。核对过期清理不影响已关联资金记录。（隔离演练 `2026-12-28T01:46:21Z`：`demo` 关闭旧版新购返回 `409/409`、`headless` 不受影响 `201`、旧链接恢复 `869f8c8d-b445-4b43-8a92-d5fb0a626c59`、在途旧直连 `97913e21-4556-4f13-ae80-95731dc1de78` 与映射站旧版 v1 托管在途单 `b3e5a36c-8983-4b45-b3e5-39affdca9be4` 均 `paid 1/1`、撤销执行域降级 `handoff`、回滚恢复 `201`、`order-service` 运行时定时清理自动清除过期未建单 `quoteId`/`handoff`/`source.checkoutPath` 且保留防重键与已付单 `53553f34-3074-4a72-a0ae-ae17b2ef5bd5` 完好。）
- [x] 5.3 共享 Dev 仅用 Paddle Sandbox 补验获准域同页付款与受限来源经主域付款，确认浏览器实际返回、原页状态更新、供应商交易与 Mosaic 订单一一对应。复用已验收的退款和订阅证据，无需新增退款。（共享 Dev 实测 `2026-12-28T22:56Z`，镜像 `order-service:tree-80b8a0000a49` / `core+admin:tree-93f916ca255d`：① 获准域同页 `https://shop.dev.morphix.app/`（v6，`handoff=null`）：`checkoutId` `4d6af2cb-8b24-4af0-8225-b00a3b3bd48e` → `quoteId` `fc745a9a-e144-4346-a841-9547a3c7c459` → `orderNo` `72962090-9578-4968-8b0c-764a8eba75f2`（`paid`，`paid_at 22:56:25.290Z`），唯一付款 `2e8d9262-dbc9-4f99-bf1a-c867df867ed4`（`1/1 succeeded`，`mode=same_page`，`executionOrigin=https://shop.dev.morphix.app`，`recoveryUrl=https://shop.dev.morphix.app/orders/72962090-9578-4968-8b0c-764a8eba75f2`），3 条 Paddle Webhook 全部 `verified`，Paddle API 实查 `txn_01mazdwkhdz09f4sqps6ngpgyt` 为 `completed`、实收 USD 7.62（小计 7.00 + 税 0.62）且 `custom_data.mosaic` 1:1 一致；② 受限来源经主域托管 `https://checkout-source.dev.morphix.app/`（v3，无同页执行权）→ `https://cms.dev.morphix.app/checkout/9f955e47-73b9-40a6-b15c-8ba447c595d2`：`checkoutId` `9f955e47-73b9-40a6-b15c-8ba447c595d2`（`handoff.originProtocol=v2`）→ `quoteId` `97d52141-9a0c-47eb-be03-db556c41542c` → `orderNo` `969aa56d-0db1-492c-91e0-9e7305e29ac8`（`paid`，`paid_at 22:56:56.603Z`），唯一付款 `5d5cef97-9ce4-4f35-bbdc-d6c55b6cfbb8`（`1/1 succeeded`，`executionOrigin=https://cms.dev.morphix.app`），3 条 Paddle Webhook 全部 `verified`，Paddle API 实查 `txn_01mazdxpxwg1a83yyq8hpsk937` 为 `completed`、实收 USD 7.62 且 `custom_data.mosaic` 1:1 一致；主域与原页双次 `POST .../refresh` 均 `200` 更新原页为已支付，点击返回订单经 `GET /storefront/orders/969aa56d-0db1-492c-91e0-9e7305e29ac8`（`200`）正常回跳。退款复用 `b43b9be0-cf65-4c6d-90e7-feaae86fd8ad` / `adj_01manfe046exzm8wmxvjs2e7ny`，订阅复用已有 Mock 验收。）
