> 历史快照：文档治理前的原文件，不代表当前进度或待办。当前入口见根目录对应文档。

# Optimus CMS - Task Tracking

> 保持精简，定期清理，只留进行中的事。
> **全局路线图与阶段完成判据见根目录 `ROADMAP.md`**，本文件只记迭代流水。

## 待处理（2026-09-27）：PostgreSQL 服务运行时类型兼容

四服务的 TypeORM migration 类已在临时 PostgreSQL 空库执行通过；但主服务常规
`migration:run` 在加载当前 Entity 元数据时，首先遇到
`OperationLogEntity.createDate` 的 `datetime` 类型不受 PostgreSQL 驱动支持。
因此迁移类可移植不等于主服务可在 PostgreSQL 启动。后续需逐项审计 Entity
列类型并在真实 PostgreSQL 上验证 CLI、应用启动与业务路径；当前 MySQL、SQLite
迁移和本地 SQLite 数据库备份副本升级已验证，不应把 PostgreSQL 标成完成。

## 已完成（2026-09-23）：端口双槽位规范与全新库端到端验收

- 端口规范已从“按进程随手递增”收敛为“每应用连续双端口槽位”，机器可读权威为
  `config/port-allocation.json`，说明与本地 `.env` 迁移见
  `docs/PORT_ALLOCATION.md`。L2 为 partner `8100/8101`、marketing `8102/8103`、
  order `8104/8105`；demo 为 `8180/8182` 起；Adminer 为 `8200`。生产仍仅映射
  Caddy `8080` 和 C 端 `8086`，L2 不对宿主机公开。
- 新增 `check:ports` 与 GitHub Actions 检查，校验运行端口、Vite、Docker、Compose 与
  服务目录的地址不能偏离端口登记表。
- 真实浏览器验收：隔离 MySQL 空库跑完四服务 migration 后，以
  `synchronize:false` 启动 API 与三个 L2，执行 setup、管理员登录、动态服务菜单、
  Gateway Public/Admin/Internal、订单 iframe 与 Zone 路由；订单管理台真实加载且无
  500/页面异常。
- 验收顺带修复四个既有运行缺陷：三份 L2 baseline 重复创建共享
  `op_biz_service_install`；业务/API 的 `start:prod` 指向不存在的编译入口；
  L2 静态 admin 产物按错误路径查找；development Gateway 的 iframe frameguard 与
  `admin-embed.js` 路径使页面落到错误页。临时库已删除。

## 已修复（2026-09-21）：内置微服务走完 setup 后菜单不自动出现——三个架构问题的根因修复

上一轮（同日更早）记录了三个"待架构决策，不擅自改"的问题，用户明确要求
实际修复以打通业务闭环。修复方案与验证结果：

**修复 1+3（一起解决）**：`builtin-subapps.config.ts` 从只有 `key`+`baseUrl`
扩展为同时声明 `scope`/`menuTitle`/`menuIcon`/`permCode`/`permCodes`/
`gatewayTargets`（值与对应服务自己的 `optimus-manifest.json` 保持一致）。
`ServiceRegistryService.ensureBuiltinSubappsRegistered()` 插入占位行时直接
带上这些字段（`entryType` 直接落 `"embed"`，因为与自己 manifest 声明一致，
首次 manifest 拉取时 REVIEW_FIELDS 裁决 diff 会发现"当前值"与"声明值"相同，
不产生待审批变更，不影响第三方/动态接入服务仍然从 `"none"` 起步走审批流程）。
`seed-definitions.ts` 里 order-service 那条冗余种子行已删除（它此前从写下的
那一刻起就是死数据：`ensureBuiltinSubappsRegistered()` 在应用 bootstrap 阶段
运行，早于任何 HTTP 请求包括 setup 本身，`uniqueBy:["key"]` 幂等判断必然让
bootstrap 占位行抢先，种子行永远被跳过），三个内置微服务统一交给
`builtin-subapps.config.ts` 一处声明。

**修复 2**：`ServiceRegistryService.upsert()` 里 `entryType`/`embedUrl`/
`menuTitle`/`menuIcon`/`permCode`/`permCodes` 六个字段的省略处理，从"永远
回退硬编码默认值"改为"省略回退到 existing"，与 `scope`/`gatewayTargets`/
`trustLevel`/`grants` 四个字段语义一致。连带修复一个牵连问题：zone
`pathPrefix` 冲突检查原先只看 `entry.entryType`（请求体原始值），省略
`entryType` 更新一个已是 zone 的行会跳过这条检查——已改用解析后的
`resolvedEntryType`/`resolvedPathPrefix`。新增 6 个针对性单测钉住这些行为
（`service-registry.spec.ts`）。

**验证发现的第四个问题（环境配置缺口，非代码缺陷）**：修复后端到端验证时，
manifest 拉取全部失败（`HTTP 401`）。根因是 `ServiceManifestService.
manifestSource()` 只要 `row.scope` 非空就会改走 Gateway 签名的
`/internal/{scope}` plane（此前 `scope` 一直是空，从未走到这条路径），而
partner-service/marketing-service/order-service 三个微服务在本机都**没有
真实 `.env` 文件**（只有 `.env.example`），`SERVICE_TOKEN_SECRET`
是 `undefined`，Gateway 签名验证必然失败。已用 `deriveServiceSecret`
（`@optimus/server-sdk`）按各服务的 `serviceKey` 从 optimus-api 当前的
`SERVICE_TOKEN_SECRET` 派生出对应的每服务密钥，为三个服务分别创建了真实
`.env` 文件（已确认被 `.gitignore` 的 `*.env` 规则覆盖，不会被提交；生产
环境需要平台侧用真实高强度主密钥重新派生）。这不是这次改动引入的问题——
是本机环境此前从未真正触发这条鉴权路径，被我的修复第一次照到。

**真实端到端验证（不是单测断言）**：清空本机全部 sqlite 数据，用默认端口/
默认配置真实起 4 个服务（optimus-api + 3 个微服务），全新数据库走完整
`/api/setup/initialize` → 登录 → `GET /api/system/services/entries`，三个
内置微服务全部自动出现在返回结果里（`embedUrl` 正确指向 Gateway 路由
`http://localhost:8084/admin/{scope}/`），全程不需要任何管理员手动操作；
经 Gateway 访问三个 embed 页面均返回 200。DB 层确认 `install_status`
从 `not_declared` 变为 `installed`，`manifest_fetched_at` 有值且无
`manifest_error`。

测试结果：optimus-api 498/498、order-service 38/38、partner-service
128/128、marketing-service 30/30、optimus-ui 154/154，合计 848 个测试；
`check:perm-sync`/`check:perm-codes`/`check:sdk-usage`/种子 fixture 同步
检查全部通过。

## 待处理问题记录（2026-09-21，v0.0 里程碑：order-service 权限不对称与微服务缺 README）

**order-service 角色2（运营）权限码不对称**：对比仓库其它模块角色2的权限
模式（几乎全部 read/write 成对授予），`order-service:order:write`/
`order-service:product:read`/`order-service:product:write` 三个权限码
角色2（运营）都没有被授予（只有角色1/管理员持有，见
`seed-definitions.ts` 第 460-462 行一带的种子数据）。这是否是有意的业务
决策（运营只能查看订单不能改，商品目录完全不对运营开放），还是遗漏，
需要产品决策，不擅自加。

**三个微服务缺独立 README**：`packages/order-service/`、
`packages/partner-service/`、`packages/marketing-service/` 均无独立
`README.md`（新人或外部协作方无法从包目录本身了解这是什么服务、怎么单独
启动/测试）。是否纳入某个后续里程碑范围，待评估。

## 待处理问题记录（2026-09-21，v0.0 里程碑发现：MySQL 生产环境全新空库启动失败）

在 v0.0 里程碑（`openspec/changes/archive/2026-09-25-v0-closed-loop-milestone/`）验证"表结构
创建不依赖 MySQL 手动执行 SQL 文件"这个原定任务时，用真实临时 MySQL 库
（`synchronize:false`，模拟安全的生产环境默认值）验证，发现一个比预想严重
得多的问题：**应用在完全空的 MySQL 库上，启动阶段直接崩溃**——不是"setup
流程走不通"，是"连 HTTP 服务都起不来，`/api/setup/initialize` 这个端点
根本访问不到"。

**根因**：`ServiceRegistryService.onApplicationBootstrap()`
（`packages/optimus-api/src/system/service-ops/service-registry.service.ts`）
是 NestJS 应用生命周期钩子，在 `NestFactory.create()` 之后、HTTP 服务器
开始监听之前执行，比任何 HTTP 请求（包括 setup 接口）都更早。这个钩子
内部的 `ensureBuiltinSubappsRegistered()` 会无条件 `this.repo.findOne(...)`
查询 `op_sys_service_registry` 表，且这次查询本身没有任何 try/catch 保护
（只有插入操作的异常被捕获），表不存在时直接抛出未捕获异常，导致整个应用
启动失败。

**为什么此前一直没暴露**：SQLite 零配置环境下 `synchronize` 固定为
`true`，这个假设一直成立；`dev.yml` 默认 `synchronize:true` 同样掩盖了
问题；只有 `prod.yml` 默认的 `synchronize:false`（安全默认值，正确行为）
才会真正暴露这个缺口，而"全新空库、真的走一遍生产环境启动流程"这条路径
此前从未被真实验证过。

**影响范围待查**：`ServiceManifestService`/`ServiceProbeService` 等还有
其它 `OnApplicationBootstrap`/`@Interval` 实现，是否有同样的"假设关键表
已存在、没有防御性处理"的问题，本次未逐一排查。

**处理方式**：这不是"表结构创建方案"这个技术细节能解决的，是一个更根本
的架构问题（需要系统排查全部同类钩子，决定统一的防御性处理方式或调整
应用启动顺序），已从 v0.0 里程碑移出，需要专门的 spec 处理，留待后续
排定优先级。

**已解决（2026-09-22，`openspec/changes/archive/2026-09-25-database-migration-mechanism/`）**：
专门的变更已完成两件事——① 止血：给 `onApplicationBootstrap()` 补
try/catch，表不存在时记录日志、应用继续启动，不再整体崩溃（该变更任务
1.1-1.3，含真实 mock 异常场景的单测钉住）；② 根本修复：四服务从
`synchronize:true` 切到 TypeORM migration 机制，`synchronize` 固定
`false`，全新空库通过 `migration:run` 建表而不是依赖自动同步（该变更
任务2-5）。真实端到端验证：全新 MySQL 空库跑 `migration:run` 建出全部
表、`synchronize:false` 启动服务成功，与本条记录描述的原始故障场景形成
对照。该变更还新增了两层 CI 检查防止未来 entity 改动漏配 migration
（任务6，`.github/workflows/migration-check.yml`）。此条问题记录关闭。

---

**历史流水已归档**：2026-09-17 ～ 2026-09-20 期间的迭代记录（数据库多引擎抽象、
SQLite零配置回退、entity列类型系统性改造、服务目录种子TypeORM化等）见
`docs/history/TASKS_ARCHIVE_2026-09-17-to-20.md`；2026-08-21～09-16 期间见
`docs/history/TASKS_ARCHIVE_2026-08-to-09.md`。两份均仅供历史考古，不代表当前状态。

---

## 待拍板

（暂无）

## 已明确推迟（闭环前不碰）

- antd v4→v5 弃用 API 清理
- dashboard 统计数据源
- **RolesGuard（旧守卫）清理（2026-09-22 部分处理）**：已删除内部一段
  引用不存在字段（`this.permService`）的死代码注释，不改变实际放行行为。
  guard 本身仍有 2 个真实调用点（`admin-order.controller.ts`/
  `database-backup.controller.ts`），权限判断逻辑主体仍是"整段跳过、等同
  永远放行"——`UnifiedAuthGuard` 全局先执行使其无害，但整体删除
  RolesGuard + 改这两个 controller 的 `@UseGuards` 仍是独立技术债，
  未处理，找机会删除
- i18n-platform 迁移为内部模块（现阶段 iframe 引用）
- optimus-next 的 ComingSoon 文档页补全与文档搜索后端
- **GameWemade 收尾**（原 GAMEWEMADE_DEPENDENCY_REMOVAL_PLAN.md 的唯一未完成项，
  该方案已执行完，文档已删）：清掉 `packages/optimus-api/.env` 与 `.env.example`
  第 39-40 行的 `GAMEWEMADE_SDK_OPEN_KEY` / `GAMEWEMADE_SDK_CALLBACK_KEY`
  两个已废弃变量；顺带 `CLIENT_USER_SIGN_KEY`（.env.example:36）也已标注"旧版本兼容"
- **optimus-api 侧死代码清理**：`ClientUserAuthGuard`（HMAC 签名鉴权）在 optimus-api
  已无任何 `@UseGuards()` 调用点，只剩自己的 docstring——真实使用方是 partner-service
  且用的是它自己的装饰器。连带 `require-client-user-auth.decorator.ts` 一起评估删除
- **optimus-ui 迁移残留清理**：`src/pages/{partner,partner-management}`、
  `src/pages/external-task-review`、`src/pages/system/views/PartnerDataManagement.jsx`、
  `src/services/{AdminPartnerService,PartnerService,ExternalTaskService}.js` 均已无
  import 引用（唯一提及是 routes.js 的一行注释），属 extract-partner-service 计划中
  的待清理残留
- **`batchTransformUrls` 尾斜杠 bug**（整理 oss 组件文档时发现，未擅自改）：
  `optimus-next/src/components/oss/utils.ts:325` 直接用 `getCdnPrefix()` 的原始值做
  `.replace(OSS_FILE_PROXY, ...)`，而 `OSS_FILE_PROXY` 常量是 `/OSS_FILE_PROXY/`
  自带尾斜杠。同文件的 `OssImage.tsx:23-26` 有补尾斜杠的归一化，这里没有——
  env 配成 `https://cdn.example.com`（无尾斜杠，正是文档推荐写法）时会拼出
  `https://cdn.example.comimg1.jpg`。两处行为应统一
- ~~**`orderNum` 是死字段**（整理菜单文档时发现）：`routes.js` 和
  `ConstantSiderMenus.jsx` 里没有任何 sort，`orderNum` 完全不生效~~
  **已修**：拍板保留字段，做法是把当时实际可见的顺序固化进 `orderNum`
  （每层 10 起、步长 10），再在 `filterMenus` 每层启用稳定排序——视觉零变化，
  字段从此是权威。动态项统一落在 `DYNAMIC_ORDER_BASE`（10000）之上，
  「静态在前、动态在后」不再依赖数组拼接顺序。
  顺带修掉服务条目写死 `50`、动态文档用 `parseInt(doc.id)` 两处。
  钉桩：`src/constants/routes.order.test.js`（21 条），
  另在 `validateRouteConfig` 加了重号/越段/漏写自检
- **缺口⑧ 按钮级权限已铺开**：`<PermButton code>` 用在 19 个文件 / 50 颗写按钮上，
  `check-perm-codes` 加了三道检查（存在 / 对位 / 字面量）。剩余未覆盖的是编辑器
  弹窗内部少数按钮（轮播图/URL/schema 编辑器，只能从已置灰的入口打开）与
  共享的 `SchemaEditor`/`JsonTreeNode`（跨资源复用，要由调用方传码）
- **活动管理页有 3 颗按钮指向不存在的接口**（铺按钮级权限时发现）：
  `pages/activity-center` 的 编辑/删除/新建 调 `ActivityService` 的
  `create` / `update` / `delete`（`POST|PUT|DELETE /biz/activity`），
  但 `activity.controller.ts` **只有一个 `@Get()`**——点了就是 404。
  权限目录里 `platform:activity` 也只有 `read`，与后端一致。
  所以这三颗不能挂 `platform:activity:write`（那个码不存在），
  要么补后端，要么删按钮。**别为了"能挂上"去给目录加一个假动作**
- **`pages/perm` 是不可达的死页**（同上发现）：`pages/perm/index.jsx` 渲染
  `MenuManagement`（菜单还存在库里那个时代的产物，至今有 orderNum 列），
  但它不在 `COMPONENT_MAP` 里、也没有任何地方 import 它。
  同类还有 `pages/routes.bak.js` / `pages/routes.bak.new.js` /
  `utils/menuMigration.js`——后两个 import 的 `constants/menus` **文件根本不存在**，
  所以它们必然不在构建图里。清理时一并处理
- **CI 不跑 optimus-ui 的测试**（做 orderNum 钉桩时发现）：只有 `perm-codes.yml`
  和 `sdk-usage.yml` 两条流水线，前者故意只 `pnpm install --filter
  @optimus/platform-permissions...`（注释：全量 install 纯属浪费），后者是零依赖 diff 检查。
  于是 optimus-ui 的 13 个 suite / 127 条断言**只在本地跑**——包括菜单顺序钉桩、
  按钮级权限、`RequirePerm`、`PermissionModal` 锁定这几组防回归的。
  「写了但从不执行」是这个仓库栽过的坑（`perm-codes.yml` 自己就一次都没跑过），
  要么加一条前端测试流水线，要么明确承认这些断言只是本地开发辅助
- ~~**测试 helper 表名过期**：`database-test.helper.ts` 209/288/297/433 行硬编码
  `sys_user`（应为 `op_sys_user`）~~ **记录有误（2026-09-22 核实）**：实际代码这
  四行查的已经是 `op_sys_user`，不是 `sys_user`，此问题不存在，移除该记录

## Completed

- [x] service-registry（服务目录：注册即接入，探测/菜单/工具统一事实源；demo-activity 零代码迁移实证）
- [x] service-ops（事件 outbox + 探测面板 + metrics-lite + dev:all；微服务生态调研结论存档于其 proposal）
- [x] 菜单收敛（下线翻译管理，多语言单入口）
- [x] 单测基线（public-article 修复 + 失衡测试屏蔽，全量 148/148 绿）
- [x] entity-schema-crud（schema 驱动数据集合：管理端 CRUD + C 端首页数据源切换，浏览器全流程验收通过）
- [x] optimus-next 闭环（认证单链路/DynamicContent/清理/隔离，全链路浏览器验收通过）
  - 遗留小项：ArticleSDK 双实现合并、profile 页用户ID `#` 占位、LoginForm caret-color hydration 警告
- [x] 权限码漂移修复（以 routes.js 为准，NewsArticles/ActivityArticles，seed SQL + 存量库同步改名）
- [x] mysql2 2.2.5 → 3.23.4（驱动现代化保留；idleTimeout 方案证伪，池医生回归）
- [x] harness-fe 运行时观测集成（optimus-ui，projectId=optimus-admin）
- [x] 数据库连接稳定性（容器域名直连，见 CLAUDE.md 启动要点 3）
- [x] 数据库失联不再误跳安装页（App.js）
- [x] extract-partner-service（第一个真实业务子服务迁移：partner/points-engine/
      external-task 拆出为独立 partner-service，验证服务目录+embed+introspect+
      API 代理这套基建；`verify-closed-loop.mjs` 33 项断言 + 全量单测 132+110 全绿）
  - 遗留小项：embed 端 React 集成胶水代码待抽进 `@optimus/admin-embed` 包
- [x] `@optimus/common` 未导出文件清理（2026-09-22）：确认 `constants/menus.js`、
      `utils/permission.js`、`utils/images.js`、`utils/transformTree.js`、
      `hooks/useMount.js` 五个文件在包外均不可达（`index.ts` 导出被注释、`dist/`
      里也没有），菜单实际在 optimus-ui 的 `routes.js`、权限实际是 `@Perm` 权限码，
      已删除全部 5 个文件

## harness-fe 上游待修（本项目已用显式配置绕过）

- `@harness-fe/react-jsx@4.0.0` 的 .d.ts 漏导出 JSX namespace，jsxImportSource
  下 TS 全量报错——本项目用 `src/types/harness-react-jsx.d.ts` augmentation 兜住
- webpack/next 插件注入的默认 mcpUrl 不带 `/ws` 路径，与 daemon WS 端点对不上，
  不显式配 mcpUrl 就静默连不上（runtime-client 自己的默认值反而是对的）
