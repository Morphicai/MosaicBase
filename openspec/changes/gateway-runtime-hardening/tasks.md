## 1. 平台路由所有权

- [x] 1.1 审计 `mosaic-core` 的平台 Controller 一级路径，补齐 `login`、`register`、`captcha`、`update`、`m` 和 `metrics-lite` 的 Gateway 旁路规则
- [x] 1.2 为平台路由旁路、未知 scope fail-closed 和代表性平台接口补充 Gateway 单元测试

## 2. Admin embed 运行时挂载

- [x] 2.1 确认 order-service 的本地 Admin API/静态资源均使用 `/admin` target basePath
- [x] 2.2 调整 partner-service、marketing-service 的静态 admin 产物挂载，使根路径 API 与 embed 资源可同时工作
- [x] 2.3 修正服务注册表初始化 SQL 和当前开发库的 `gatewayTargets.admin.basePath`
- [x] 2.4 通过 Gateway 验证 order、partner、marketing、demo 页面及 HTML 引用的 JS/CSS/admin-embed 资源

## 3. Internal Plane 入口安全

- [x] 3.1 Gateway 在生产环境校验目标 audience 匹配的 Service Token 或内部共享密钥后再签发 Internal Context
- [x] 3.2 保留仅限 development loopback 的本地探测便利，生产环境拒绝无身份 Internal 请求
- [x] 3.3 补充无身份、错误 audience、管理员 Token 和合法 Service Token 的正负向测试

## 4. 演示应用与启动环境

- [x] 4.1 修正 demo-activity 的重复 `/api` 路径，确保通过 Gateway 读取平台字典
- [x] 4.2 启动并验证 mosaic-core、optimus-ui、mosaic-portal、agent-service、zone-activity、order-service、partner-service、marketing-service 和 demo-activity
- [x] 4.3 在不执行写入/支付/导出/删除的前提下，完成平台与子应用安全 GET smoke

## 5. 人工验收与发布收口

- [ ] 5.1 使用真实管理员登录后台，逐个点击静态菜单和动态子应用，确认菜单、子菜单、按钮和 iframe 页面表现
      （2026-09-20：真实 HTTP 请求验证了登录/系统初始化/子应用自动 install
      全流程成功。服务目录种子数据缺口已修复（见 TASKS.md），
      `/api/system/services/entries` 真实返回 demo-activity/order-service
      两个 embed 入口。此机器仍无 Chrome 可用，真正的浏览器点击操作留待下次）
      （2026-09-23 端口规范 E2E：Playwright 真实管理员登录后点击订单管理，
      iframe 的 Gateway 请求返回 200 但浏览器落到 `chrome-error://`；根因是
      Gateway Helmet 在 development 仍发 `X-Frame-Options: SAMEORIGIN`，而
      UI :8082 与 Gateway :8084 是跨 origin。已改为仅 development 禁用
      frameguard，生产保留 SAMEORIGIN；待重启后复测 iframe 内容）
      （同次复测发现三个 admin-app 把 `admin-embed.js` 写成绝对 `/admin-embed.js`，
      Gateway 因此丢失 scope；已改为相对路径并补业务服务本地 `/admin` 静态映射，
      待重新构建后复测握手）
      （2026-09-23 完成：Playwright 真实登录隔离 MySQL 管理员，四项动态菜单
      均出现；点击订单管理后路由为 `#/embed/order-service`，iframe 通过
      Gateway 加载订单总数/商品目录/订单列表，相关动态菜单、iframe 和订单
      请求均无 500 或页面异常）
- [ ] 5.2 使用无权限普通管理员验证菜单隐藏、直达 403 和服务端按钮接口拒绝
      （2026-09-20：服务目录数据缺口已解除，仍缺浏览器环境，本次未做）
- [x] 5.3 运行仓库级 CI/build/test，确认当前变更与既有 `extract-order-service`、
      `platform-closed-loop` 不冲突（2026-09-20：本地等价验证——mosaic-core/
      order-service/partner-service/marketing-service 四服务构建全部成功，
      835 个测试全绿；`check:perm-sync`/`check:perm-codes`/`check:sdk-usage`
      权限与架构约束对账全部通过。未跑真正的 GitHub Actions CI 流水线）
- [x] 5.4 将当前工作树中的实现、SQL、文档和本变更显式 staging 后提交，合并前
      保留完整验证证据（`merge-main-20260920` 分支 15 个 commit，每步均有
      构建/测试验证记录）
- [ ] 5.5 通过合并后的分支重新验证 Gateway 页面、平台路由旁路和 Internal Plane
      生产拒绝行为（依赖 5.1/5.2 的浏览器环境，本次未做；此外本条设计上就是
      "合并回 main 之后"才能做的验证，顺序上排在合并之后）
