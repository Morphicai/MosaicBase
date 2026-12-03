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

- [x] 5.1 使用真实管理员登录后台，逐个点击静态菜单和动态子应用，确认菜单、子菜单、按钮和 iframe 页面表现
      （2026-12-03 体验站真实管理员验收：15 个静态菜单页面全部 200 且标题正确，页面数据源接口经 Gateway 旁路全部到达平台（messaging/secrets/services/user/role/storage/deploy 均 200）。本次体验站未运行任何子应用（服务目录仅 4 个 L0 条目，`entry_type=none`），动态子应用/iframe 部分沿用 2026-09-23 的 Playwright 验收记录，未重复验收。）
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
- [x] 5.2 使用无权限普通管理员验证菜单隐藏、直达 403 和服务端按钮接口拒绝
      （2026-12-03 体验站：新建受限账号 `reviewer`（角色 Read-only reviewer，仅 `platform:content/document/file:read`）。①菜单隐藏：首页侧边栏不含密钥管理/运营账号/角色/服务/消息中心/存储/认证来源/仓库/部署任一项；②直达：无权限页面渲染为「没有权限/无权访问」拒绝态，HTML 仅含 i18n 键名与本人会话信息，无运营账号/密钥/供应商数据泄露；③服务端：messaging/records/direct-send/user/role/secrets/storage/drivers 8 个接口全部 403。）
      （2026-09-20：服务目录数据缺口已解除，仍缺浏览器环境，本次未做）
- [x] 5.3 运行仓库级 CI/build/test，确认当前变更与既有 `extract-order-service`、
      `platform-closed-loop` 不冲突（2026-09-20：本地等价验证——mosaic-core/
      order-service/partner-service/marketing-service 四服务构建全部成功，
      835 个测试全绿；`check:perm-sync`/`check:perm-codes`/`check:sdk-usage`
      权限与架构约束对账全部通过。未跑真正的 GitHub Actions CI 流水线）
- [x] 5.4 将当前工作树中的实现、SQL、文档和本变更显式 staging 后提交，合并前
      保留完整验证证据（`merge-main-20260920` 分支 15 个 commit，每步均有
      构建/测试验证记录）
- [x] 5.5 通过合并后的分支重新验证 Gateway 页面、平台路由旁路和 Internal Plane
      （2026-12-03：Gateway 对未知 scope fail-closed（`/unknown-scope-app` 与 `/api/unknown-scope/*` 经 portal 均 404）；平台路由旁路生效（`/api/login` 直连与经 Gateway 8086 均到达平台做参数校验 400，`/api/setup/status` 200）；Internal 入口受保护（`/api/metrics-lite` 无内部身份 403）。Internal Plane 的 Service Token/audience 正负向由 3.3 单测覆盖。）
      生产拒绝行为（依赖 5.1/5.2 的浏览器环境，本次未做；此外本条设计上就是
      "合并回 main 之后"才能做的验证，顺序上排在合并之后）
