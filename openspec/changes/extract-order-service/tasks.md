## 1. 落地前修复（在 mosaic-core 里先做，验证后再随迁移带走）

- [x] 1.1 全库搜索确认 order 业务代码零调用 `UserService`；真实启动验证发现
      `AdminOrderController` 仍使用 `JwtAuthGuard/RolesGuard`，其 `UserService`
      依赖要求单体阶段保留 `UserModule`。迁入独立服务后以 introspect guard 替代，
      已确认 `order-service` 不携带该模块，并在删除 mosaic-core 原 order 模块时一并
      移除原导入。
- [x] 1.2 已确认仓库内没有第三方支付网关 URL 配置；当前公开路径固定为
      `/api/biz/order/payment-callback`。迁移后保持路径不变，由 `mosaic-portal`
      按 `/biz/order` 动态分流到 `order-service`；正式切流前仍需核对支付平台侧
      的回调地址指向 C 端入口，而不是管理后台 Caddy 的固定 `/api` 上游。
- [x] 1.3 API 全量单测 361/361 通过；使用合成请求完成不写库的 smoke：公开商品
      路由 200、无 C 端身份的订单查询 401、管理端订单查询 401、支付回调路径可达且
      过期时间戳拒绝。过程中修复平台 `TransformInterceptor` 对 `@Res()` undefined
      返回值的假设，避免支付回调错误响应被二次处理。下单与真实订单状态变更留到
      独立服务的多进程闭环验证，避免在开发库写入业务数据。

## 2. order-service 骨架

- [x] 2.1 建 `packages/order-service`（参照 `partner-service`/`marketing-service`
      项目结构），已能独立编译启动并暴露 manifest。
- [x] 2.2 数据库连接配置（同一 MySQL 实例，`synchronize:false`），并通过真实启动
      验证 TypeORM 连接与实体加载。
- [x] 2.3 IntrospectAuthGuard 本地实现，管理端接口无 token 返回 401，C 端接口无
      client token 返回 401。
- [x] 2.4 暴露 `/health` 与 `/metrics-lite`，真实启动 smoke 通过；manifest 固定
      路径 `/.well-known/mosaic-manifest` 同时返回 200。

## 3. 业务模块搬迁

- [x] 3.1 搬迁 order 模块（controller/service/entity/DTO，含各类产品处理器/
      校验器：角色转区、建公会等），独立服务已编译并启动加载全部路由。
- [x] 3.2 代码级确认支付回调路径保持 `/biz/order/payment-callback`，与原
      `/api/biz/order/payment-callback` 公共路径组合不变；支付平台最终指向与
      真实切流验证留在 7.2。
- [x] 3.3 管理页面实现（参照既有 embed 管理页模式），使用 admin-embed 握手、
      `order-service:order:read` 门禁，并完成 Vite production build。

## 4. 服务目录接入与验证分流

- [x] 4.1 服务目录新增 order-service 条目：`entryType=embed`，`apiPathPrefixes`
      为 `/biz/order`；seed 与开发库迁移脚本均已补齐，开发库真实拉取 manifest 后
      `manifest_version=1`、指纹与一条 applied history 已落库。
- [x] 4.2 `optimus-ui` 静态订单路由节点已下线，订单入口改由服务目录动态 embed
      提供；C 端 `/api/biz/order` 已通过 `mosaic-portal` 动态分流 smoke 验证。
- [~] 4.3 已新增 `scripts/verify-closed-loop.mjs`，真实多进程 smoke 已覆盖 health、
      manifest、embed 静态页、C 端 API 分流、旧 API 404、未认证边界与支付回调拒绝。
      带合成账号的下单→签名支付成功→管理查询状态闭环仍待最终验收环境执行。
- [x] 4.4 浏览器验证管理端 embed 页操作正常
      （2026-09-20：服务目录种子数据缺口已修复（见 TASKS.md），
      `/api/system/services/entries` 真实返回 order-service embed 入口验证
      通过；此机器仍无 Chrome 可用，真正的浏览器点击操作留待下次）
      （2026-09-21 补充：真实多进程闭环验证发现"scope/gatewayTargets 需要
      管理员手动登记"这个前提本身不合理，已实际修复（见
      `v0-closed-loop-milestone/tasks.md` 第 5 节）——`builtin-subapps.
      config.ts` 现在直接声明这些字段，`ensureBuiltinSubappsRegistered()`
      在应用启动时自动写入，不再需要管理员任何手动操作。清空全部本机
      sqlite 数据后真实起 4 个服务（默认端口/默认配置）从零验证：新环境
      走完 `/api/setup/initialize` → 登录 → `GET
      /api/system/services/entries`，order-service 自动出现，`embedUrl`
      为 `http://localhost:8084/admin/order/`，经 Gateway 访问该地址返回
      200。验证过程中还发现并修复了一个连带的环境配置缺口：manifest 拉取
      因为 Gateway 签名校验失败一度报 401，根因是本机三个微服务都没有真实
      `.env`（`SERVICE_TOKEN_SECRET` 为 `undefined`），已用
      `deriveServiceSecret` 派生正确密钥补齐）
      （2026-09-21 完成：用 harness-fe 驱动真实 Chrome 浏览器，从零走完整
      流程——填表单点击"开始初始化"→ 登录（账号密码+验证码）→ 用
      `pageEvaluate` 读取左侧菜单真实渲染出的文案，确认"合伙人服务"/
      "营销服务"/"订单管理"/"演示活动"四项全部出现，全程零手动登记 →
      点击"订单管理"，路由正确跳转 `#/embed/order-service`，`<iframe>`
      的 `src` 正确指向 Gateway 路由 `http://localhost:8084/admin/order/`，
      控制台无任何 error 级别日志。浏览器点击验证补齐，本项完成）

## 5. 收尾：确认分流生效后删除 mosaic-core 侧代码

- [x] 5.1 mosaic-core 里 order 目录整体删除，`app.module.ts` 移除注册；原模块路由
      不再出现在 API build 的路由表中。
- [x] 5.2 `jest.unit.config.js` 未发现 order 模块屏蔽条目，无需修改。
- [~] 5.3 删除后已重跑多进程 smoke：order-service 接管 C 端路径、mosaic-core 原路由
      404、管理与 C 端未认证边界正确；支付回调成功更新订单的有状态场景仍待 7.2。

## 6. 存量单测迁移

- [x] 6.1 order 模块没有存量 `*.spec.ts`；新增支付回调服务测试覆盖有效签名、无效签名、
      过期时间戳与缺字段四个分支。
- [x] 6.2 order-service 单测 4/4 通过，Nest build 与 admin-app production build 通过。

## 7. 验收

- [ ] 7.1 功能等价性：下单、支付回调、订单查询确认、各产品处理器逻辑，
      经 embed 页与真实调用与迁移前行为一致
      （2026-09-20：需要真实业务数据与前置状态，本次合并验证环境是全新初始化
      的空库，不具备条件；单元测试层面的功能等价性已由 6.1/6.2 覆盖）
- [ ] 7.2 支付回调专项验证：真实（或沙箱）支付网关回调能正确送达并处理
      （2026-09-20：需要真实/沙箱支付网关，本次未接入，留待后续）
- [x] 7.3 SDK 强约束检查通过；order-service 当前无平台 HTTP 调用，未引入裸写 introspect。
- [x] 7.4 api + order-service 全量单测跑绿（2026-09-20 合并会话：mosaic-core
      49/49 套件 492/492 测试，order-service 8/8 套件 31/31 测试，另
      partner-service 14/14、marketing-service 2/2、optimus-ui 17/17 均绿，
      合计 835 个测试）；提交已完成（`merge-main-20260920` 分支 15 个 commit），
      合 main 与推送见本变更所属的悬空分支合并记录
      （2026-09-21 更新：补齐 order-service 自治能力（install 实体/
      controller、builtin-subapps 注册、manifest install 字段）后，
      order-service 增至 9/9 套件 38/38 测试，全量合计 842 个测试，见
      `v0-closed-loop-milestone/tasks.md` 3.2；同日第二轮修复
      scope/gatewayTargets 自动填充 + upsert() partial update 后新增 6 个
      单测，mosaic-core 增至 498 测试，全量合计 848 个测试，见
      `v0-closed-loop-milestone/tasks.md` 5.6）
