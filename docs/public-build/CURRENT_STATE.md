# Public Build 现状总览

> 目的：在开始 T08–T12 之前，把「现在有什么、缺什么、哪些说法经不起核对」讲清楚。
> 本文只记录**核对过的事实**；未核实的写"未确认"，不用推测填补。
>
> 核对基准：tag `public-build/v2-baseline`。核对时间 2026-10-05。

## 0. 一句话结论

**后端是实的，前端是空的，文档有一部分在说已经不成立的话。**

- 数据与业务层：23 个迁移、分语言发布隔离、站点配置，全部实跑验证过。
- 界面层：**C 端与旧后台都没有接上本版数据层**。缺的不是后端能力，是界面那一层。
- 文档层：T01–T07 标了"已闭环"，但有 §4 列的四处缺口；其中一处是本文档体系自身的问题。

## 1. 仓库规模

| 项 | 数量 |
| --- | --- |
| `packages/` 下包 | 28 |
| TypeScript / TSX 文件 | 1028 |
| JS / JSX 文件 | 327 |
| `docs/` 下 Markdown | 140 |
| `openspec/specs/` 规格目录 | 68 |
| `optimus-api` 迁移 | 23 |
| `optimus-api` entity | 42 |
| controller 类 / 路由 | 43 / 约 280 |

## 2. 后端（`packages/optimus-api`）

### 2.1 模块分布

- `src/system/`：27 个模块，平台内建域
- `src/business/`：2 个模块（`client-user`、`contact`）
- `src/shared/`：21 个子目录，横切基础设施
- 无 HTTP 路由的内部模块：`gateway`、`schedule`、`ws`

### 2.2 数据模型

| 前缀 | 表数 | 含义 |
| --- | --- | --- |
| `op_sys_*` | 25 | 系统/平台能力 |
| `op_biz_*` | 3 | 业务数据 |
| `op_auth_*` | 15 | 认证控制面（最大建模投入） |

### 2.3 迁移

23 个，分两簇：`1733xxxxxxx`（18 个，认证控制面建设期）、`1791xxxxxxx`（5 个，公开发布期）。

本版新增 4 个：

| 迁移 | 做什么 |
| --- | --- |
| `1791150000000-ContentPublicationBoundary` | `article_version` 加 `publication_meta`；`oss` 加 `access_type` |
| `1791160000000-PublicSiteConfiguration` | 建 `op_sys_site` 表 |
| `1791170000000-ArticleLocalization` | 文章从全局唯一 slug 改为语言内唯一；既有行回填 `zh-CN`，各自成 group |
| `1791180000000-SiteConfigLocalization` | `op_sys_site.config` JSON 从扁平改为"语言中立字段 + 按语言 copy" |

### 2.4 认证与权限

**单一权限链**：`UnifiedAuthGuard` → `@Perm` / `@PermResource` → `matches()` → `op_sys_role_menu.permission_code`。

- `matches()` 在 `packages/permission/src/index.ts:115`，生产调用点 3 处
- 权限码在 `validateUser` 时一次性查好放进 `user.perms`，guard 内不再查库
- fail-closed（`unified-auth.guard.ts:359-380`）：无 `@Perm` 且无 `@PermResource` → 403
- 合法出口：`@AllowNoPerm`、`@RequireSuperAdmin`
- `@AllowAnonymous` 带 mode（`external`/`internal`），由 `assertAnonymousSource` 校验 Gateway Plane

**CASL 是死代码——已核实**：`@CheckPolicies`/`@UseAbility` 零使用、`PoliciesGuard` 零 `@UseGuards`、
`validateAbilityPermissions` 因无人挂 `@UseAbility` 每次立即返回、`generateCASLRules` 全仓零命中。

### 2.5 微服务基建

- 服务目录 `op_sys_service_registry` 是唯一事实源；`service-registry.service.ts` 是全仓最大文件（39KB）
- Gateway 纯策略层，四 plane 分流；三类 fail-closed（scope 停用、internal 来源、签名按 serviceKey 派生 HMAC）
- `introspect` 两个入口：`POST /auth/introspect`（匿名，旧）+ `POST /auth/internal-introspect`（需 service token + grant）
- 已登记 9 个服务：4 core + 2 seed 动态 + 3 subapp

### 2.6 用户管理的现状缺口

| 面 | 现状 |
| --- | --- |
| 平台用户 | 11 个端点，含 `GET /user/list`、角色更新、超管切换、密码重置、导入 |
| 角色 | 完整（list、perms、grantable-catalog、CRUD、leaders） |
| **C 端用户** | **只有 2 个自我端点**（`profile`、`me`），**无列表、无禁用、无删除** |
| 权限码资源 | 只有 3 个只读/校验端点，**无 CRUD** |

对照 [T08 用户与认证管理](tasks/08-users-auth-management.md)，缺口主要在 C 端用户管理面。

### 2.7 媒体面

13 个端点，路由数第三多的 controller。4 个匿名，1 个 C 端专用（`client-upload`）。

## 3. 界面层

**两个前端都没有接上本版数据层。** 这是当前最大的缺口，也是 T01–T12 之外必须补的工作。

### 3.1 C 端 `packages/optimus-next`

**规模**：37 个 `page.tsx` + 1 个 `route.ts` + 2 个 `layout.tsx`；`src/components/` 58 个文件约 8500 行；`src/design-system/` 4 个文件 841 行（注意这是 **C 端自带的**，不是 `packages/design-system`——后者不在基线里）。

**页面构成**：

| 类别 | 数量 | 说明 |
| --- | --- | --- |
| 营销页 | 4 | `/`、`/pricing`、`/products`、`/use-cases`，**全部纯静态无取数** |
| 内容页 | 6 | `/blog`、`/blog/[id]` 走 SDK；`/news`、`/news/[slug]` 走另一套 ApiService |
| 认证 | 4 | `/auth`、`/auth/callback`、`/auth/login-embed`、`/profile` |
| 文档 | 16 | 6 个有真内容，**10 个是 10–11 行的 `ComingSoonDoc` stub** |
| Demo/调试 | 9 | 共 1944 行。**已在生产被硬隔离**：`src/proxy.ts:11-19` 的 `DEBUG_PREFIXES` 直接返 404，是代码拦的不是约定 |

**首页 `src/app/page.tsx`（384 行）的状态**：

- 统计数字 `:55-60`（`10K+ Developers`、`100+ Enterprise Clients`、`99.9% Service Availability`、`24/7 Technical Support`）**完全写死，无任何取数路径**，是首页唯一整块不可配置的内容
- `coreFeatures`(6) / `techFeatures`(4) / `futureFeatures`(6) 也是字面量
- 唯一取数 `loadSiteFeatures()` `:24-40`：服务端 RSC 直连 `${base}/api/dictionary/site-features`，期望 `data.items[].value`
- **兜底**：4 条失败路径任意一条命中即回退硬编码，按 `fid` 前缀分三组**独立回退**。注释写得很直白——「后端全灭时首页和写死的时代一模一样」
- **同一页面两套互不相通的配置机制**：Hero/CTASection 走 `DynamicText`（动态文案），stats/features 走 `site-features` **字典集合**。后者不是 `op_sys_site` 站点配置

**博客取数与 `/news` 重复**：`/blog` 用 `articleSDK`（`src/sdk/business/ArticleSDK.ts` 只有 4 行，re-export `@optimus/client-sdk`），`'use client'` + `useEffect` 客户端拉。`/news` 平行走 `src/services/ApiService.ts:262-279` + `src/lib/api.ts` 的 axios。**两套取数同一批数据。**

**API 代理已不分流**：`src/app/api/[...path]/route.ts:27-28` 注释明确「Next 只作为页面服务器，不再根据 target 自己分流；所有 API 交给 optimus-api Gateway」。单行拼接 `GATEWAY_URL + pathname + search`。真正做运行时分流的是 `src/proxy.ts`（zone 路由，60s TTL，`/api/public/zone-routes`，目录不可达沿用旧表）

**与 `site-contract` 的关系：声明了但零引用——空转依赖。**

### 3.2 旧后台 `packages/optimus-ui`

**规模**：33 个页面目录 + 2 个 `.bak` 脏文件；`routes.js` **1185 行**（不是 1187）。

**页面构成**（按文件数降序）：

| 目录 | 文件 | 用途 |
| --- | --- | --- |
| `document/` | 22 | 文案管理 + 可视化编辑器 |
| `auth-console/` | 20 | **供应商面板**：SourceManager、PublishDrawer、providers/{BetterAuth,Supabase,Oidc}Connect |
| `articles/` | 18 | 文章管理：ProTable、Form、QuillEditor、VersionPanel |
| `system/` | 15 | 字典四件套 + Setting + PartnerDataManagement（已下线留文件） |
| `categories/` | 7 | 分类树 + 表单 |
| `role/` | 5 | 角色 + PermissionModal |
| **`embed/`** | 1 | 服务目录子应用宿主 `/embed/:serviceKey` |
| **`service-ops/`** | 1 | 服务状态面板（登记+探测+manifest，10s 轮询） |
| 其余 | 各 1–3 | order、news、i18n、help、data-collection、dashboard、agent、activity、备份、表单、短链等 |

**路由与权限**：

- 单棵常量树 `SYSTEM_ROUTES` + 纯函数区，无运行时注册
- `requires` 是权限码字符串数组，共 **45 处**，判定为**任一命中即可**（`canAny`）
- `requires` 为空/缺失 → **返回 `false`**（"没声明要求"必须是"无人可见"）
- `getReactRoutes()` **全量注册路由、不按权限过滤**，访问控制交给 `<RequirePerm>` 守卫。注释解释了原因：不生成 `<Route>` 会让无权限用户吃 404「既误导又没法自助排查」，且前端路由本就不是安全边界
- `validateRouteConfig()` 会把「既没 `requires` 也没标 `public`」的路由报错，防漏配

**`<PermButton>` 用在 30 个文件**（27 业务 + 自身 + 2 测试）。它的实现不是简单隐藏——无权限时渲染 disabled 按钮 + Tooltip 说明缺哪个权限。文件头 37 行注释记录了三个决策：为什么不隐藏（「按钮全没了看起来像数据坏了」）、为什么收进组件（antd disabled 按钮不触发 Popconfirm 却仍抢 hover，每颗删除按钮都会踩）、以及明确声明**这不是安全边界**。

**手写 `perms.includes(code)` 现行代码里没有**。唯一命中在 `src/pages/routes.bak.new.js:153`——废弃备份文件；另一处 `role/components/PermissionModal.jsx:134-135` 是搜索关键词过滤，不是权限判定。`embed/index.jsx:44` 手写 `codes.includes` 属运行时目录数据，非违规。

**一个埋着的坑**：`PermButton.jsx:24-28` 注释预警——库里 42 个授权码目前**全是资源级通配**，挂在不存在具体码上的按钮**今天是亮的**，等通配展开成具体码之后才永久置灰，「那时症状离原因隔着一次迁移」。

**它连的后端**：`REACT_APP_API_BASE_URL=/api`；代理在 `src/setupProxy.js`（CRA 约定路径），`/api` → `http://localhost:8084`（**硬编码，不读环境变量**）、`/agent-api` → `:8088`。`package.json` 依赖里**没有** `client-sdk`、**没有** `site-contract`——走自己 `src/apis/*.js` 的老式 axios 层。

### 3.3 数据层能力的三处接入状态

| 能力 | 后端 | C 端 | 旧后台 |
| --- | --- | --- | --- |
| 分语言文章 `language`/`translationGroup` | ✅ 有（双字段 + 唯一约束 + 索引 + 三个公开端点收 `?language=`） | ❌ 未接 | ❌ 未接 |
| 站点配置 `op_sys_site` 新嵌套结构 | ✅ 有 | ❌ 未接 | ❌ 未接 |
| 公开站点端点 `/api/public/site` | ✅ 有 | ❌ 未接 | ❌ 未接 |

**C 端缺口的具体位置**：

1. `site-contract` 空转依赖——`client-sdk` 侧 `SiteSDK.getConfig(language?)` **已写好可用**，C 端从没调过
2. **`ArticleSDK` 类型层没开语言口子**——`client-sdk/src/business/ArticleSDK.ts` 的 `Article` 与 `ArticleListQuery` 都无 `language`/`translationGroup`。后端收 `?language=` 但 SDK 类型不允许传。**这是三层缺口里最靠底层的一个，改页面前得先动它**
3. 首页 stats 完全写死（见 3.1）
4. 同页两套配置机制（见 3.1）
5. `/blog` 与 `/news` 两套并行取数（见 3.1）
6. 无语言路由；`layout.tsx:57` 的 `locale: 'en_US'` 是写死的 OG metadata，与内容语言无关

**旧后台缺口的具体位置**：

1. 连的是同一个 API，但**界面不认识新字段**——`articles/components/ArticleProTable.jsx:110-208` 列定义里无 language 列，`grep language|translationGroup` 在 `src/pages/articles` 与 `src/pages/categories` **零命中**
2. 文章 API 层是最老的 `apiFactory('/article')`，跟 SDK 体系无关
3. **没有站点配置编辑页**——`grep public/site|siteConfig|op_sys_site` 在 `src/pages` + `src/apis` 零命中。后端 `SiteController` 就是给那个还不存在的页面用的
4. `Contact` 页（配置中心）**不是** `op_sys_site`，它是动态文档菜单的父级

### 3.4 一个容易串味的环境事实

`/private/tmp/t07-base` 是一个 worktree，停在 `dfbef92`，里面**有一套已完成的 C 端接入**：`src/lib/public-content.ts`、`src/app/[locale]/blog/[slug]/page.tsx`、`LayoutClient.tsx` 传 `site` 给 Header/Footer，全部 import `@optimus/site-contract`。

**这套东西不在基线里**（[BASELINE.md](BASELINE.md) §5 明确排除）。在仓库父目录做 `grep` 会把它搜出来，误当成现状。要重做还是取用，是需要显式决定的事。

## 4. 与"已闭环"标签不符的缺口

以下都是可核查的事实，不是判断。

### 4.1 T06 引入了 4 个未同步的测试回归（**已修复**）

`setup.service.ts:377` 新增 `queryRunner.manager.save(SiteEntity, ...)` 写站点配置，但三处测试没同步：

| 受影响 suite | 缺什么 | 后果 |
| --- | --- | --- |
| `setup-onboard-integration.sqlite-integration.spec.ts` | `runMigrations` + `CACHE_PROVIDER`/`STORAGE_PROVIDER` | 库是空的，Setup 返回 400 |
| `setup-onboard-timing.spec.ts` | mock 的 `manager.save` | `save is not a function` |
| `setup-onboard-best-effort.property.spec.ts` | 同上 | 同上 |
| `initialize-system-rollback.property.spec.ts` | entity 白名单缺 `SiteEntity` | `EntityMetadataNotFoundError` |

**证据**：`manager.save` 调用数在 T06 之前为 **0**、之后为 **1**；四个 suite 在 T06 之前的分支上与之后同样失败；三个 mock 类 suite 从未 stub `save`。

**修法已实施**：四处全部修复，`setup` + `site` + `article` 范围现为 10 suite / 36 测试全通过。
全量 119 个 spec 下，通过测试从 911 升到 917，失败从 23 降到 17。

**另发现 11 个从未被覆盖的失败 suite**：`jest.unit.config.js` 用白名单模式只跑 104 个 spec，
`system/oss/`（6 个）、`system/document/`（2 个）、`business/contact/`（2 个）、
`shared/decorators/`（1 个）共 11 个 suite / 17 个测试**在基线上同样失败且从未进入默认测试范围**。
根因未查。推进 T02 与 T10 之前应先判定这些文件是「测试过时」还是「实现有问题」。
详见 [基线文档 §6.2](BASELINE.md)。

**影响**：T06 的验收记录未提及这 4 个失败。[BASELINE.md](BASELINE.md) §6 已如实记录，但当时归因「倾向与 onboard 阶段的 mock 服务未启动有关」——**该归因是错的**，真实根因如上。

### 4.2 T02 的 Docker 交付物在基线上不完整

| 文件 | 基线 | v1 分支 | 文档引用处 |
| --- | --- | --- | --- |
| `docker-compose.cms.yml` | ❌ 缺失 | 存在（146 行，8 服务） | `SELF_HOSTING.md:33`（已移入历史区）、`02-runtime-install.md:33` |
| `docker/Caddyfile.cms` | ❌ 缺失 | 存在 | — |
| `docker/minio.Dockerfile` | ❌ 缺失 | 存在 | compose 引用 |
| `docker/runtime-entrypoint.sh` | ❌ 缺失 | 存在 | — |
| `docker/validate-runtime.mjs` | ❌ 缺失 | 存在 | — |
| `Dockerfile` | 66 行，**1 个 target** | 60 行，**7 个 target** | compose 按 target 构建 |

T02 声称交付了「默认 CMS 部署组合」，但 compose 文件、Dockerfile 多 target 结构、Caddy 配置在基线上都不存在。

### 4.3 T07 的语言路由未纳入基线

C 端 `[locale]/` 语言前缀（301、`html lang`、hreflang、sitemap 分语言）全部缺失，`src/app/` 下无 `[locale]` 目录。T07 验收记录描述的能力在基线上不存在。

同时 T07 验收记录**头部仍写「状态：进行中」**，与归档变更的 31/31 勾选矛盾——那是在 v1 上写的、没随归档更新。

### 4.4 文档层自身的断链（本次核对发现，由我造成）

三处文档引用一个**已不存在的**「总进度表」：

| 位置 | 原文 |
| --- | --- |
| `docs/README.md:7` | 「以及 12 个首版任务和 1 个发布后……任务的状态、依赖和说明入口」 |
| `docs/DOCUMENTATION.md:8,19` | 「唯一维护本次发布的任务包状态、依赖与证据/提交/归档链接」「发布总需求按用户要求维护整体任务进度」 |
| `tasks/05-...md:11`、`tasks/06-...md:11` | 「执行与归档入口见**总进度表**」 |
| `tasks/12-...md:23` | 验收标准第 4 条「全部任务包的证据和收尾链接写入**总进度表**」 |

**该表原先存在**——就是主需求文档的 §10「整体任务进度」。上一轮按要求把主文档裁剪为「只留需求、去掉实施阶段」时删掉了 §10–§12，但只检查了章节锚点是否失效，**没检查正文里的文字引用**，于是留下这些悬空指向。

**这是需要决策的**：要么恢复一个精简的进度表，要么把这些引用改掉。T12 的验收标准依赖它，不处理的话 T12 无法按字面执行。

## 5. T08–T13 的支撑现状

| 任务 | 验收记录 | 归档 OpenSpec | 备注 |
| --- | --- | --- | --- |
| T01–T07 | ✅ 7 份，539 行 | ✅ 7 个，72 项全勾选 | 质量较高，T02/T03/T04/T05/T06 含真实失败—修复对照 |
| **T08–T13** | ❌ 无 | ❌ 无 | 与"未开始"一致，但 T09/T10 承载发布门槛级要求，当前零证据 |

**支撑强度**：T01–T06 有「验收记录 + OpenSpec spec + 100% 勾选归档」三层支撑；
T07 实现与规格已完成但验收文档头部未更新，且遗留 8 项具名未决项（含**10 个后台页面文案未迁移**）。

**T07 遗留的未决项**（如实记录，未关闭）：MySQL 同组重复语言约束未独立验证；`op_sys_service_registry.scope`
UNIQUE 冲突成因未判定（本次核对确认是既有问题：`seed-definitions.ts` 有 `activity` 与 `demo-activity`
共享 scope 语义）；任务 5.1/5.2/5.5 的运行态 `curl` 未执行；场景 3 判「部分通过」；场景 4 长文案溢出未走查；
10 个后台页面文件文案未迁移。

## 6. T10–T12 的前置条件

| 任务 | 前置 | 现状 |
| --- | --- | --- |
| T10 开源安全与使用文档 | `LICENSE`、`SECURITY.md`、`CONTRIBUTING.md` | 三个都**缺失** |
| T11 官方演示部署 | 演示域名/服务器（D-06） | 仅 `.env.docker-e2e.local`，无演示环境配置 |
| T12 整版验收与公开发布 | 版本号、CHANGELOG | 根 `version: 0.0.1`，无 `CHANGELOG`；目标 `v0.1.0-alpha` |

## 7. 待决定事项

| 编号 | 决策 | 状态 | 阻塞 |
| --- | --- | --- | --- |
| D-01 | 对外名称与品牌资产 | 已定（Morphix） | — |
| **D-02** | 开源许可证与资产许可 | **未定** | **T10**，需求文档明示「发布源码前必须明确」 |
| D-03 | 后台技术方案 | 已定（Next App Router） | 需与 §3.2 的现状对齐 |
| D-04 | Docker 支持组合 | 已定 | 交付物缺失见 §4.2 |
| D-05 | 语言与缺失译文语义 | 已定（中/英，60 秒） | — |
| **D-06** | 官方演示是否允许编辑 | **未定** | T11 |
| D-07 | 首版版本 | 已定（`v0.1.0-alpha`） | — |
| **D-08** | 商业计划原稿与受众 | **未定**（原稿未定位） | T13 |

## 8. 下一步：三件该先做的事

按依赖排序，不是按任务编号。

### 第一步：补界面层（不在 T01–T12 里，但为闭环必需）

后端能力齐了、SDK 也基本就绪，缺口全在界面。顺序应该从底层往上：

1. **先动 `client-sdk` 的类型**——`ArticleSDK` 的 `Article`/`ArticleListQuery` 加 `language`/`translationGroup`。这是 C 端一切语言能力的地基，不改它后面都传不了参数
2. **C 端接站点点配置与语言**——`SiteSDK.getConfig()` 已经能用，接上 `site-contract`，补语言路由
3. **后台补站点配置页与语言列**——`SiteController` 已存在但没有对应页面；文章表格加 language 列

### 第二步：修文档体系的缺口

§4.4 的悬空引用必须处理，因为 T12 的验收标准按字面依赖它。两个选项：

- **恢复精简进度表**——只保留任务、状态、依赖、证据链接，不含实施步骤（与"只留需求"不冲突）
- **改掉引用**——把三处「见总进度表」删掉，T12 验收标准改写为指向别处

同时 T07 验收记录头部的「进行中」应更新，或明确标注那是 v1 上的历史状态。

### 第三步：处理 §4.1–§4.3 的四处缺口

- **§4.1 测试回归**：三处修法已验证，第四处需确认。改完 `setup` 系列应全绿
- **§4.2 Docker 交付物**：要么从 v1 取回（`docker-compose.cms.yml` + `docker/` 目录 + 多 target Dockerfile），要么重做。取回的话要核对该 compose 与基线 Dockerfile 的兼容性
- **§4.3 语言路由**：属于第一步的范围，一并做

### 之后才轮到 T08

T08（用户与认证管理）的后端缺口是 C 端用户管理面（§2.6），前端缺口是界面。它依赖 T04 的后台，
而 T04 的产物（`optimus-admin`）已不在基线里——**所以 T08 的前置需要重新界定**。
