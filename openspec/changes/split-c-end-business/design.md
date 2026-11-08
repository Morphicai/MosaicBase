# Design

## Context

动机与范围见 proposal.md。现状四层与关键接缝(全部为本次调研核实):

- 服务入口:`@mosaic-base/portal`(packages/optimus-next)以 `next({dir: reference-site})` 托管 C 端 Next 应用(main.ts:25-27),服务层已按服务目录 zone-routes 动态分发——轮询 `/public/zone-routes`(TTL 60s),`pathPrefix` 命中即代理到 target,含 `pathPrefix-static/` 资产约定(server.ts:47-75)。**注册制代理的机制今天已在工作,只是 blog/docs 没用它**。
- 注册数据:服务目录 `service-registry` 的 `pathPrefix` 列化唯一(service-registry.entity.ts:9),校验 `PREFIX_RE = /^\/[a-z][a-z0-9-]{0,49}$/` 与 `RESERVED_PREFIXES = ["/api", "/auth", "/embed"]`(service-registry.service.ts:72-74);manifest 申请修改 pathPrefix 必须管理员裁决(service-manifest.service.ts:59,93);管理台服务管理已可编辑 entryType/pathPrefix(services-manager.tsx)。
- UI 壳:packages/mosaic-site 是编译为一体的应用——`app/[locale]/blog`、`app/docs/**`、products/use-cases/pricing/components 等与壳同构建;全局导航硬编码(primary-nav.ts:10)。
- 能力取数:4 能力名契约(site.config / content.articles / content.dynamic / i18n.messages,platform/contracts.ts)已收敛;浏览器侧经 MF(`mosaic_i18n` 单产物暴露 ./sdk ./site ./articles ./dynamic)。

既有 spec 约束:`openspec/specs/portal-content-rendering/spec.md` 要求内容页 `/{语言}/…` URL 契约、参考组合保留首页/博客/文档、"内核与 C 端基座不要求首页、博客、文档、登录面板、导航或主题 UI"、Portal 仅承担服务端接入。

已裁决的组合与范围(2026-11-07/08):基础镜像只装三件套;redis/RustFS 归 examples 演示;拆分的可选业务各自独立镜像;开发态 Node 直启;marketing/参考页迁出(Mosaic 自有业务);路由走注册制代理;`/*` 不设特殊类别、效果靠多条目组合。

## Goals / Non-Goals

**Goals:**

- 壳与内容页面集解耦:基座不含内容页面,可选业务按注册取舍、独立交付、随时启停。
- 命名空间注册从单段前缀升级为可表达组合的 pathPattern,优先级可预期、可解释(试配工具)。
- 保留路由与外部约定 callback 永不被业务抢占(清单单源)。
- 迁移不破坏既有 URL 与语言前缀契约;旧 pathPrefix 注册自动兼容。

**Non-Goals:**

- 不做 MF 页面拼装式路由(客户端路由统一壳)——SSR/SEO 与独立镜像交付都要求服务端分发。
- 不在本 change 内做 Notes/partner/marketing/order 服务的删除清理(波 C 另任务)。
- 不改能力取数契约(4 能力名)与 Gateway 四平面模型。
- 不定 sitemap/SEO 聚合方式与业务页布局一致性终案(见 Open Questions)。

## Decisions

**D1 页面挂载 = 注册制代理(推广 Zone pathPrefix 机制),否决 MF 页面拼装。**
zone-routes 机制已工作且数据驱动(启停=注册行变更),与"独立镜像"交付天然一致;MF 拼装 SSR/SEO 差、镜像难拆,重蹈 content MF 单产物覆辙。布局一致性用共享设计系统包解决,不用运行时拼装。

**D2 pathPattern 语法 = Next 语义子集;匹配内核用现成实现。**
语法支持静态段 `/blog`、`:param`、结尾 `*` 通配;不支持路由组/拦截路由(渲染层概念,与代理无关)。匹配内核首选 find-my-way(Fastify 同款,零依赖,radix 树内置 静态>参数>通配);备选 react-router `matchRoutes`(需要原版 ranking 评分时)。不依赖 `next/dist` 内部排序 API;不自造排序。佐证:Next 官方公开的 URL 匹配语法(Middleware matcher)本身就是 path-to-regexp。

**D3 优先级 = 三层裁决 + 组合哲学,`/*` 与 home 都不设特殊类别。**
壳保留路由 > 注册 pattern(静态>参数>通配,同级段数多者优先;显式 priority 仅人工仲裁)> 壳兜底。`/*` 是普通通配条目:输给一切具体 pattern 与保留路由,想做"默认目标"就注册 `/*` 加若干具体条目切割命名空间。首页 = `/` 精确条目(可指业务镜像)或未注册时的壳兜底渲染器(site.config + content.dynamic 驱动内容)。同 pattern 拒绝(唯一索引),包含关系合法,管理台保存时给遮蔽警告。

**D4 壳保留路由清单单源,补 `/profile`。**
现有 `RESERVED_PREFIXES` 只有 3 个,`/profile` 可被注册抢占(分发是注册表优先)。升级为壳路由清单(至少 `/api /auth /embed /profile`),清单与壳路由同源维护;外部约定 callback(`/auth/**`)由清单保障不可抢占。

**D5 页面挂载与能力取数正交。**
业务镜像服务端走 server-sdk、浏览器侧走 MF/SDK 按能力名取数(契约不变);页面迁出独立镜像后,浏览器侧取数只剩壳与少量页面,`mosaic_i18n` 单产物问题随迁出自然消解,不需要先做痛苦的 MF 解捆。

**D6 语言前缀 URL 维持现行契约。**
`/{语言}/…` 与无前缀 307 行为不动(`openspec/specs/portal-content-rendering/spec.md`)。业务用组合 pattern 表达:`/blog`(无前缀入口,业务内跳转)+ `/:locale/blog/*`(内容页)。pathPattern 升级正好使这类注册可表达。

**D7 业务镜像独立交付(组合裁决③),开发态 Node 直启(裁决④)。**
blog/docs/marketing 各自 Dockerfile target + examples 叠加;compose 用官方 profiles/include 语义挂 `--with`。

## 与既有 spec 的边界

- `client-application-host`:壳的工程/运行/能力装配边界在彼处;本 change 只规定壳的职责清单与"不含内容页面集"的拆分结果,不重复其宿主契约。
- `zone-user-workflow`:业务挂在统一站点路径下面向真实用户的行为(登录续期、数据归属、故障与停用验收)归它;本 change 只管注册/分发/优先级的控制面,启停语义两边共享同一数据(注册行+启用位)。
- `gateway-route-declaration`:业务 API 路由仍禁止逐条登记(按 scope 通配转发);本 change 登记的是**页面命名空间一行一个业务**,两者不冲突也不合并。
- `portal-content-rendering`:语言前缀 URL、品牌与内容渲染契约保持;导航条款由本 change 的 delta 修改。

## Risks / Trade-offs

- [`/:locale/...` 类首段参数 pattern 与语言前缀顶层互抢] → 管理台遮蔽警告覆盖"命中保留语言空间"的情形,试配工具显式展示命中链;必要时把警告升为拒绝(留待实施校准)。
- [`/*` 误配吞掉未注册 URL] → 具体 pattern 全部优先 + 遮蔽警告 + 试配工具;默认组合里不应出现 `/*`,试配一眼可见。
- [拆分后 SSR/SEO 回归(语言跳转、metadata、sitemap)] → 双组合验收(带/不带可选业务)覆盖语言跳转与 metadata;sitemap 聚合未定前按现状各自产出。
- [pathPattern 迁移破坏既有注册] → 旧 pathPrefix 是新语法合法子集,读取侧兼容折算(`/blog` 同时匹配 `/blog` 与 `/blog/*` 语义按组合注册),一次性迁移后清理。
- [导航数据化改变 SEO/内链] → 导航项来源改为注册数据,URL 不变;语言前缀内链规则保持(portal-content-rendering 已约束)。

## Migration Plan

按 tasks.md 四波推进:① 路由与注册契约(清单单源、pathPattern、分发内核、管理台试配)→ ② 壳收敛(导航数据化、首页渲染器、空态)→ ③ 业务迁出(blog、docs、marketing,各自注册+镜像)→ ④ 收敛与双组合验收。回滚:任何业务只需停用注册行即回落壳;分发内核切换可按开关回退旧前缀匹配;DB 字段迁移保留旧列一个周期。

## Open Questions

- sitemap/SEO 聚合方式:各业务产出+壳聚合,还是 Core 统一出(待定项③)。
- 业务页布局一致性终案:倾向共享设计系统包(平台设计语言),是否需要壳层兜底骨架(待定项④)。
- 首段参数 pattern 与语言列表冲突的校验强度:警告 vs 拒绝(实施时按试配反馈校准)。
