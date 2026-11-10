# Verification — split-c-end-business(4.2 双组合联测记录)

日期:2026-11-08。拓扑:Core 8084 + Portal 8086 + 壳 8184 + Admin 8090 + zone-blog 8108 + zone-docs 8110 + zone-marketing 8112 + node MF 源(serve-node-mf,固定 53005),全部 Node 直启(组合裁决④)。既有开发库保留未重置(probe `needsSetup=false`,P0 8/8)。

## 过程中发现并修复的三个真实缺口

1. **Gateway 页面路由不认 pathPattern(波 1 遗留,本次修复)**:页面面是"首段=scope"模型(gateway.service.ts `parse()`),`/products` 会被解析成 scope `products`(实为 `marketing-products`)→ 解析空 → 落 main.ts 的 uiProxy 回退 → **代理回自身 PORT 打环挂起**;`/:locale/blog/*` 更无法命中(首段是语言)。修复:GatewayService 新增 `matchZonePage`(复用 @mosaic-base/common 同一 pattern 引擎,注册表自判定、不信任门面),pattern 优先、scope 模型兜底;Location 回写用 `externalPrefix`(pattern 静态头)替代 scope 前缀;gateway.service.spec 新增 4 用例,**13/13 绿**。
2. **注册行缺 `gatewayTargets.page.basePath` 约定**:joinPath 契约(zone-activity 全路径 / notes 去前缀)按 pattern 静态头折算 basePath(`/blog/*`→`/blog`,`/:locale/blog/*`→`""`),已补进注册配方(examples/zone-businesses 待回写精确语义)。
3. **开发态环境链缺口(不动仓库代码,启动器桥接)**:portal 的 `.env.local` 仍用旧名 `OPTIMUS_API_URL`(main.ts 只读 `MOSAIC_API_URL`)→ 用桥接启动器(旧名→新名,值不回显)拉起;node MF 源需固定端口 `MOSAIC_SHELL_NODE_MF_PORT=53005` 匹配既有模块行。

另记录两个**遗留怪癖(波 C 清理材料,未改)**:main.ts 的 uiProxy 回退读 `PORT||8082`,Core 的 PORT=8084 时回环打挂且 onError 不回包;`scope=docs` 在 RESERVED_SCOPES,业务 docs 的 scope 改用 `docs-zone`。

## Phase 2 最小组合(不带可选业务)

| 检查 | 结果 |
|---|---|
| probe P0 | **8/8,p0Closed=true** |
| `/` | 307 → `/en-US`(语言契约)→ 200,首页 = home.* 引导态渲染器("Configure the home.* dynamic entries…") |
| `/blog/x` | 307 → `/en-US/blog/x` → **404 落壳**(本地化 not-found,"404/Back to") |
| `/products`、`/zh/blog` | 404 落壳 |
| 导航 | 注册前 **0 个业务链接** |

## Phase 3 接线(参考组合)

服务行 9(blog 3 行含 preview/docs 1/marketing 4 行 + `zone-marketing` 身份行)+ federation 模块/应用(每 zone 一套,owner=自身,浏览器 MF 由各包 public/mf 自供)。身份 = 主密钥 HKDF 派生(`optimus-service-token-v1`,值只落 gitignored .env.local)。保留域冲突实证:scope `docs` 被拒(400),改 `docs-zone`。注册幂等(POST 仅创建/PUT 带乐观锁,复跑全绿)。

## Phase 4 参考组合取证

| 检查 | 结果 |
|---|---|
| 分发矩阵 | `/en-US/blog`、`/zh-CN/blog`、`/docs(/getting-started)`、`/products`、`/use-cases`、`/pricing`、`/components` 全 **200** |
| bare-path 307(经 Portal) | `/blog` → **307 `http://127.0.0.1:8086/en-US/blog`**、`/blog/hello` → 同构——**Location 还原外部来源(8086,非 8108)** ✓ x-forwarded-host 语义正确 |
| 导航(注册后) | Blog/Docs/Products/Use Cases/Pricing/Components 全部出现,双语标签保持,Docs 的 `?locale=` 特例保持 |
| hreflang/canonical | `/en-US/blog`:canonical + en-US/zh-CN alternate + x-default 齐全 |
| sitemap | 壳聚合枚举 blog 文章 URL(en-US/zh-CN),URL 与拆分前一致 |
| **启停联动** | 停用 `zone-marketing-pricing` → TTL 过期后 `/pricing` **404 落壳**(无代理错误)、**导航失去 Pricing 入口**;对照 `/products` 不受影响;再启用恢复 200。全程仅数据变更 |
| 保留路由 | 注册 `/profile/*` → **400 拒绝** |
| preview 路由 | `/en-US/preview/zz` 经 Portal 与 zone-blog 直打同响应(zone-blog 自己的 404)——**`/:locale/preview/*` 行分发归 zone-blog ✓**(归属裁决见下) |

## 4.1 content MF 评估(初判)

页面迁出后浏览器侧取数消费面收缩到壳 chrome(动态词条/auth);MF 三件(shell/content/auth)由各应用 `/mf` 自供(browser 模块行按应用注册)。**保留现状不拆分**;最终结论待 Playwright 验收组的真实浏览器回归补齐。

## 客户端交互层排查(2026-11-08 补记)

浏览器自动化取证过程中发现并定界一个**工作区级预存缺陷**(与拆分无关,拆分前未做浏览器级回归):

- **现象**:所有 Next 应用(壳/zone/admin)在 **dev 模式**下水合不启动——页面 SSR 文本正常但点击零反应、零 console 错误、零异常;`@harness-fe` 的 `data-morphix-loc` 注入(dev jsx 运行时)为首要嫌疑。
- **对照**:同代码 **production 构建水合正常**(ThemeProvider 揭示门打开、文本可见)——交付目标(生产镜像/`next start`)不受影响;acceptance 验收脚本走的也是 production。
- **连带发现并修复**:migrate 期 tailwind tokens require 断链(site tailwind.config 仍指 `./src/design-system/tokens.ts`,已改指 `../site-kit/...`);浏览器 MF 命名错位(旧模块行 `/mf/i18n` vs 资产 `/mf/content`,已修正 browser 行、node 行还原 `/mf/i18n`);dev 经 Portal 的 HMR WebSocket 不通(遗留怪癖,dev-only)。
- **验收脚本残留卡点**:acceptance.mjs 的登录 UI 断言等待 `Username` 标签,而其 fixture 创建的 username-only 身源在 UI 上渲染为 email 形态表单——auth 方法形态与断言假设不符,待 auth-ui/验收夹具侧跟进(平台级 admin API 登录已冒烟通过)。

## 待补清单处置 + 4.1/4.2 收口(2026-11-10)

原待补项逐条处置,并补齐 4.1 浏览器取数回归与 4.2 双组合联测,完成收口。拓扑同 11-08(`pnpm dev:c-end`,Core 8084 + Portal 8086 + Admin 8090 + 壳 8184 + zone-content 8108 + zone-marketing 8112 + node MF 53005;开发库 13/13 启用,未重置、未做启停变更)。

### 待补项处置

| 原待补 | 处置 |
|---|---|
| 四个 Playwright 验收 | **本次全量执行**(见下);mosaic-blog 受环境阻塞(见媒体段) |
| `/:locale/preview/*` 是否进默认组合 | **裁决:不进默认种子**(可选业务,按需登记一行启停)——已固化在 [zone-businesses 注册清单](../../../../examples/zone-businesses/README.md)"CMS 草稿预览(需经 Portal 可达时登记)"行 |
| README 回写 basePath 约定与 `docs-zone` scope | consolidate 归档时已完成(commits e9ee6982/fc2d7464) |
| 三业务 Dockerfile 真实构建 | **仍开放**,移交 TASKS 行(zone 镜像未构建,含默认 compose 无 zone 目标的关联事实) |
| 公开文档 prose 同步 + 归档 | 本次完成(见 4.3) |

### 4.1 content MF 最终结论:保留 `mosaic_i18n` 单产物,不拆分

11-08 初判的补验(真实浏览器取数回归):

- **消费面复核**(rg 全仓):`mosaic_i18n` 构建仅 `client-sdk/scripts/build-mf.mjs` 一处;浏览器侧暴露 `./sdk ./site ./articles ./dynamic` 四个入口,消费方 = 壳 chrome(动态词条/auth)与各 zone 应用的能力取数;三个 C 端应用(default-site/zone-content/zone-marketing)自供 `/mf/{shell,content,auth}` 货架,消费面与拆分设计一致,无新增捆绑压力。
- **真实浏览器回归**(Playwright/Chromium,经 Portal):`/zh-CN/blog/why-mosaic-base` 页面实际拉取 `/mf/shell/mf-manifest.json + remoteEntry + runtime/http/storage exposes` 与 `/mf/content/mf-manifest.json + site expose` 全 200,零 pageerror、零 MF 加载失败;页面由 MF 提供的能力 SDK 驱动渲染(header 六项导航齐)。登录面板的 `discover` 探查流(标识优先)在货架重建后 200 且表单正常出现。
- **结论**:保留单产物。页面迁出后浏览器取数消费面已收缩到壳 chrome 与能力 SDK,拆分不产生收益;真实加载证据在案。

### 4.2 双组合联测(参考组合本次取证 + 最小组合引用同日 consolidate 记录)

**P0**:`deploy/probe.mjs` 8/8(needsSetup=false)。**参考组合 HTTP**(driver:临时脚本,凭据经环境注入):SDK 双语已发布 6/6(标题/状态/译文对全对);SSR HTML 双语经 Portal 200 + canonical + `lang`;hreflang 集合 {en-US, zh-CN, x-default};sitemap 聚合含 blog 双语 URL、无 preview/debug 泄漏。**浏览器套件**:locale-navigation 3/3(按新语言切换契约重写,见下)、documentation 6/6(21 文档 × 双语 = 42 次真实读取,SSR/CSR 一致、键盘/TOC/移动/暗色全过)。**隔离验收**(P4,独立 Core+库+构建):16 检查 = 7 PASS + 9 SKIP(可选业务检查按设计归本联测,见前表)。**最小组合**(13 行停用 → 404 落壳/导航清空/恢复 13/13):引用同日 consolidate 归档记录(同库同日执行,证据 [2026-11-10-consolidate-c-end-apps/verification](../2026-11-10-consolidate-c-end-apps/verification.md)),不重复启停。

**媒体(环境阻塞,如实记录)**:dev 栈上传 503 `STORAGE_SETUP_REQUIRED`(存储连接未提交配置,storage-cloud 变更遗留环境状态);`op_media_object` 空表而文章正文仍引用旧 URL、文件实体在 `data/media/e2e/mosaic-editorial/` 盘上(12/12 URL 404,Core 直打同 404)——属开发库陈旧数据,非拆分回归。字节级媒体经 Portal 的验证由隔离验收的可选检查承担(需组合内注册 zone-content,本隔离形态不含);mosaic-blog 全量验收同样被此环境阻塞。处置建议(不在本 change 内执行):dev 栈提交 local 存储连接后重发布博客媒体,或重跑带 zone 注册的隔离形态。
> 2026-11-10 追记:上述环境阻塞当日已由部署者流程解除——dev 栈提交 local-default 连接为默认,16 行 unbound 旧媒体经 `storage-inventory.cjs` 映射(字节校验 16/16),博客 12 URL 恢复 200;ref driver 媒体段(上传→经 Portal sha256 一致→私有拒绝→删除复核)与 mosaic-blog 全量验收("All twelve diagram/cover URLs anonymously return exact source PNG bytes")当日全绿,4.2 媒体缺口就此闭合。

### 联测中发现并修复的真实缺口(本次提交)

1. **跨语言软导航留旧语言铬(产品 bug,根修)**:共享铬(导航/页脚/文案)由根布局按 `x-mosaic-locale` 请求头本地化,客户端软导航不重渲根布局——从 `/en-US` 切 `/zh-CN` 后 URL/lang 变了,header 导航 30 秒后仍是英文。根修:`isAppLocal` 增加跨语言前缀规则(跨语言 = 跨文档边界,退回原生 `<a>` 整页加载;与跨应用同性质)。修复后浏览器实证:切换后 5 秒内 header 全中文。site-kit 181/181(新增跨语言用例);HtmlLangSync 保留(同应用无前缀↔有前缀过渡仍需同步 lang 属性)。
2. **locale-navigation 套件编码的是拆分前契约**:"语言切换不产生文档请求"(soft-nav)与两个 route 竞态测试(客户端更新铬)正是产生上述 bug 的契约,且该套件自 2026-10-16 后从未在注册组合下跑绿(split 期一直在 SKIP)。按新契约重写:每语言切换断言一次文档请求 + 目标语言铬由服务端给出;竞态测试随客户端铬更新面消失而退役(注释说明);移动菜单段适配新流程。H1 断言按壳兜底首页渲染器契约修正(heroTitle 词条或站点名兜底)。
3. **acceptance.mjs 暂存缺 `tailwind.config.js`**(波 2 引入 Tailwind v4 `@config` 后成为构建必需):隔离站点构建必败,补进拷贝清单。
4. **acceptance.mjs 登录断言停在 10-17 形态**:11-03 起登录面板标识优先(先 Email 探查),旧断言直接等 `Username` 标签必超时;补探查步骤。
5. **auth-sdk 浏览器 MF 货架陈旧(环境根因)**:货架停在 10-17,`discover`(11-03 加入)不在产物里 → 浏览器报 `client.discover is not a function`;`build:mf` + `prepare:mf` 重建后标识优先面板全链路通(含隔离验收登录回环)。教训已固化:货架与 dist/federation 是两条构建产物线,验证浏览器行为前确认货架新鲜。
6. **default-site jest 27 exports 解析缺口(既有,被新 dist 暴露)**:site-kit dist 的 `platform/browser` 链引入 `@mosaic-base/shell/bootstrap` 与 `@module-federation/enhanced/runtime` 子路径导入,jest 27 不解析 package.json exports(旧 dist 未含该链路,故此前绿)。补 moduleNameMapper(shell/bootstrap 直指 dist)+ MF 运行时桩(`mf-runtime.stub.cjs`,单元测试不启动真实 MF 宿主,真实加载由浏览器验收覆盖);47/47 恢复。
