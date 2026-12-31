# Commerce 交易治理验收

基线为 `95800ca6`。以下隔离验收使用独立数据库和本地夹具。Paddle Live 使用合成商户、凭据、API 响应和签名通知，Sandbox 回归使用独立的模拟账号。商户自有账户的实收及退款验证单独记录。

| 范围 | 核对结果 |
| --- | --- |
| 连接与启售 | 目录可读时仍能拒绝新购。动态发行切换后旧检查失效，迟到的检查不会覆盖暂停指令。Live 凭据文件原位轮换会使旧检查失效。 |
| Paddle 一次性交易 | 生产环境拒绝 Sandbox 启售。缺少商户配置、执行域未获批准、演示账单及错误通知签名均被拒绝。对照签名通知和原交易证据，暂停后仍能确认原付款和退款，履约和批准退款各交接一次。浏览器适配器只用 Live 令牌打开模拟 Live 动作。 |
| 隔离 HTTPS 回归 | 平台在未安装 Commerce 时可完成管理会话。未配置 Paddle 的 Commerce 实例不公开 Paddle 连接或可选能力，其余渠道继续工作。统一结账、旧版恢复和兼容回退通过。路径移交回归验证独立域的资源、登录、原付款、原订阅和新付款回跳，并在 B 接管后拒绝覆盖其根路径或深链。 |
| 待核工作台 | 覆盖未发送、发送后丢响应、分页不完整、证据冲突、迟到款项以及跨 App 和角色边界。未知退款保留占额，查证沿原记录并记录操作者与结果。 |
| 业务交接 | 五项参考消费者测试覆盖先退后发、先发后退、回执中断、独立游标和跨期部分退款。 |
| Commerce 纳管 | Core 的二到四项权限差异、服务 grants 与站点身份预览测试通过。候选或站点变化使旧指纹失效。直接审批也重新核对影响。Admin BFF 拒绝只读与跨 Origin 请求。 |
| 店铺移交准备 | 隔离 SQLite 验证预览后新增付款会阻止准备，以及已准备状态在重启后仍禁止新付款。临时 PostgreSQL 用三个连接验证正常写入的共享锁与准备阶段的排他锁。整个 Order Service 部署共用这一写入限制，管理员可用的库存接口为只读。 |

生产 Core 路由改绑、跨库中断恢复和两端修订核验后的解锁见下方 4.2 最终验收。

Core 与 Order Service 编译、Commerce Admin SSR 和浏览器构建、Admin 类型检查通过。Order Service 117 项、Paddle 服务端 7 项、浏览器 SDK 26 项、Core 声明发现 20 项、Admin BFF 8 项、双流消费者 5 项测试通过。

## 复测

```sh
pnpm --filter @mosaic-base/order-service run test
pnpm --filter @mosaic-base/commerce-provider-paddle run test
node --test --test-name-pattern='configured Live Paddle' packages/commerce-web-sdk/tests/browser-adapter.test.cjs
node --test examples/commerce-business-demo/handoff-consumer.test.mjs
pnpm --filter @mosaic-base/core run test --runTestsByPath src/system/service-ops/manifest/__tests__/application-discovery.sqlite.spec.ts
pnpm --filter @mosaic-base/admin exec tsx --test tests/federation.test.ts
node packages/order-service/scripts/verify-unified-v2-acceptance.mjs
node packages/order-service/scripts/verify-unified-v2-acceptance.mjs --path-handoff
```

运行浏览器和多服务脚本前构建对应 SDK 与本地服务。通知吞吐和 SQLite 等待见[容量基线](notification-replay.md)。


## 2026-12-31 共享 Dev 候选复验

候选 `txn-1468b3a982b8` 基于 `95800ca6` 与本地交易治理改动构建，更新 Core、Order Service 和 Admin。源差异的 SHA256 记录在候选镜像标签，发布目录为 `/opt/morphix-cms-dev/releases/txn-1468b3a982b8`。

- 发布前校验平台数据库备份、Commerce SQLite 备份和目录快照的 SHA256。候选镜像离线通过模块加载和 V2 声明解析。使用 SQLite 备份副本执行迁移 21/22，新旧 Order Service 均能读回同一笔原 Sandbox 付款和批准退款。保留旧镜像、回滚配置及发布脚本。
- 切换后三项候选及其余共享 Dev 服务健康。主站、Blog、两个 Shop 来源站、收银台与 Admin 探活通过。浏览器复验了首选 Shop 链接、原订单深链的登录发起、匿名 Checkout 和 Admin 登录保护。25 个静态资源的历史哈希保留，三个域名的九份 MF 注册表投影一致。
- 通过部署后的 Order Service 服务代码，在最新数据库只读备份上回读原 Sandbox 单及批准退款、付款与退款待核列表。使用当前候选的 Paddle 适配器向原 Sandbox 商户发出三次只读请求，核对原实收及已批准退款的金额与币种。公开目录仍返回 Sandbox 选项，Admin 待核路由拒绝匿名请求。
- 复核修正了重试成功后旧失败尝试的审计归类，以及同一商户将原退款通知送到另一连接时的反复补查。Order Service 117 项测试、Core 20 项声明测试、Admin BFF 8 项测试、Paddle 7 项测试、业务消费者 5 项测试和隔离 HTTPS 统一结账回归通过。
- 本轮共享 Dev 复用了既有 Sandbox 原单，浏览器覆盖公开入口与匿名边界。认证后的 Admin 操作、共享 Dev 新购和新退款没有复跑。Live 仅有隔离合成证据，商户实收另验。
- 发布前后目录、域名及菜单快照一致，Commerce 仍为原生效目录 revision 6。该候选记录时店铺移交表为空闲。4.2 后续在隔离环境完成验收。

### 订单候选收口复验

- 本地复跑通过 Order Service 117 项、Core 声明发现 20 项、Admin BFF 8 项、Paddle 服务端 7 项、模拟 Live 浏览器动作 1 项及双流消费者 5 项。隔离 HTTPS 复验覆盖购买、托管回跳、原单保留和兼容回退。另用隔离夹具复验路径移交前阻挡在途付款、移交前可回退、接管后保护现有路由所有者。权限快照一致。
- 共享 Dev 补做只读回归。主站收银台、两个 Shop 来源站的订单页、Blog 和 Admin 登录均返回 HTTP 200，Admin 管理页跳转登录。历史静态资源 25 个哈希和三个域名的九份 MF 注册表投影一致。
- 订单超时关单与删除后置。部署方自有商户的 Live 实收待其独立验收。

## 4.2 生产店铺迁域隔离验收

使用最终 Core 和 Order 构建，通过生产管理 HTTP 路由跑完 `--path-handoff`。Core、Portal、Order Service、HTTPS 入口和持久化 SQLite 均实际运行，支付使用隔离 Mock。

- 缺少完整 App 读取范围、预览后新增付款、域修订变化和目标订单深链遮蔽均阻挡执行。过期预览取消后，重复请求读回同一取消结果。
- 注入 Core 已提交后响应丢失。Order Service 重启后仍拦截写入且可读取原已付订单。重试同一 ID 未重复改绑，错误确认指纹被拒。独立审批目标域身份后使用当前指纹完成确认，Order 再核对本地修订与 App 身份并解除写入限制。
- 迁出后，新付订单回到 A 的独立域。其原订单、月付订阅、登录和三项静态资源响应通过，内部路径返回 404。B 接管前可回退，接管后其主路径和订单深链受到保护。
- 普通统一结账 HTTPS 回归另行通过。Order 117 项、Core 定向 32 项、Admin BFF 8 项、Paddle 7 项与参考消费者 5 项通过。Core 新迁移在 SQLite 验证了建表、索引、回执读写与回滚。
- 本节结果来自隔离环境。共享 Dev 的既有 Sandbox 付款与退款验收见上文，店铺迁域未在共享 Dev 执行。

## 2026-12-31 共享 Dev 最终复验

发布提交 `1ebd8b1a`。Core 和 Order Service 更新为 `main-1ebd8b1a`，Admin、Order 前端与 Paddle 适配器沿用 `txn-1468b3a982b8` 的构建产物。全部共享 Dev 服务健康。

- 发布前校验 PostgreSQL、SQLite 备份和目录快照的 SHA256。候选离线加载通过。独立 PostgreSQL 恢复副本应用迁移 `1799200000000`，新旧 Core 均能读取副本。新旧 Order 在 SQLite 副本上读回同一笔原 Sandbox 付款和批准退款。
- 发布后确认迁移已登记、回执表为空、索引已建立、Order 移交状态空闲。目录、域名、菜单与应用声明修订前后一致。
- 浏览器确认主站导航到首选 Shop、订单深链发起登录、Blog 深链、匿名收银台和 Admin 登录跳转。25 个历史静态资源哈希及三个域名的 9 份 MF 投影与基线一致。
- Core 和 Order 的迁域入口拒绝匿名请求，Core 预检拒绝仅持服务身份的请求。Core 确认原订单的主站店铺归属，并拒绝无关签名 scope。
- 通过部署后的 Order 服务发出三次 Paddle Sandbox 只读请求，核对原付款已入账、原退款已批准，金额与币种一致。
- 备份、上一版 Core 和 Order 镜像、回滚配置及发布脚本保留在共享 Dev 发布目录 `/opt/morphix-cms-dev/releases/main-1ebd8b1a`。新旧版本的读取兼容性在备份副本上验证。共享 Dev 未切回旧镜像。

共享 Dev 使用既有 Sandbox 原单，店铺路径保持原状。登录后执行迁域、新购和新退款未在共享 Dev 重跑。实际迁域、中断恢复和回退保护见 [4.2 隔离验收](#42-生产店铺迁域隔离验收)。Paddle Live 实收由部署方在自身商户上线时验证。
