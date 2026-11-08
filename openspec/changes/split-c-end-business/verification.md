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

## 待补(本记录未完项)

- [ ] 四个 Playwright 验收(acceptance / locale-navigation / documentation / mosaic-blog):chromium 下载中,注册后应从 SKIP 转全量;
- [ ] 4.2 裁决项:`zone-blog-preview`(`/:locale/preview/*`)是否进默认组合(现证据:功能归 zone-blog,一行启停可控);
- [ ] examples/zone-businesses README 回写 basePath 约定与 `docs-zone` scope 修正;
- [ ] 三业务 Dockerfile 真实构建(镜像链路);
- [ ] 公开文档 prose 同步(4.3)与 spec 归档。
