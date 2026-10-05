# Design

## Context

C 端是 `packages/optimus-next`（Next.js 16、App Router）。基线里它与数据层的关系是：

- 首页 `app/page.tsx` 是营销页：统计、三组功能卡片、CTA 全是字面量；唯一取数是服务端直连 `…/api/dictionary/site-features`，失败时逐组回退到字面量。
- 博客 `app/blog/*` 是 `'use client'` + `useEffect` 经 SDK 取数；`/news/*` 经 `services/ApiService.ts` 取同一批文章。
- `app/layout.tsx` 写死站点名 `Optimus`、`<html lang="en">`、OG `locale: 'en_US'`；`Header` 的导航链接写死。
- `src/proxy.ts`（Next 16 的 middleware 约定名）已存在，做调试路径 404 与 zone 路由，matcher 为排除式。
- `@optimus/site-contract` 已在 `package.json` 声明、`src/` 零引用。`client-sdk` 没有站点配置客户端，文章类型没有 `language`。

后端已具备：`GET /api/public/site?language=`、`GET /api/public/articles?language=`、`…/slug/:slug?language=`。公开文章接口的 `pageSize` 没有上限（仅 `@Min(1)`）。**公开文章的列表项与详情都不返回 `language`，也没有任何办法得知某篇文章在其他语言下对应哪篇**（实测，见 D11）。站点配置存于 `op_sys_site.config`（JSON 单列），契约里 `home.highlights` 是**不带图标的扁平列表**，而现有首页的每张功能卡片都有图标。

规格见 `specs/`。本变更不新增能力，主要让现有 C 端满足 `portal-content-rendering`、`dynamic-content-wiring`、`collection-admin-and-portal` 的既有要求，并补三处规格。

## Goals / Non-Goals

**Goals:**
- 现有 C 端的视觉、组件与样式类名保持不变，只替换数据来源与路由。
- 首屏 HTML 即含站点配置与已发布正文，语言标记、canonical、hreflang、sitemap 与 URL 一致。
- 取数失败与"不存在"可区分：404 是 404，服务故障是故障。

**Non-Goals:**
- 不翻译、不加语言前缀给营销静态页（`/products`、`/use-cases`、`/pricing`、`/docs/*`）；它们保持原样。
- 不动后台、不动对象存储；内部标识（包名、请求头、环境变量）不改名。
- 不为"首页统计"引入新的配置字段——该区块直接移除。

## Decisions

### D1：服务端取数用一个小的 server 模块，SDK 只服务客户端与外部接入者

C 端服务端组件通过 `src/lib/public-content.ts` 用 `fetch` 直连 Gateway（沿用首页现有做法），用 React `cache()` 在单次渲染内去重；`client-sdk` 的 `SiteSDK` 与 `ArticleSDK.language` 服务浏览器端与第三方接入（PB-13 开发者接入）。

- **为什么不让服务端也走 SDK**：SDK 基于 axios，不参与 Next 的 `fetch` 缓存与请求级去重，也不便区分 404 与故障。
- **代价**：URL 与参数在两处各拼一次。缓解：两处都从 `site-contract` 取类型与校验，并各有"请求带语言参数"的测试。
- **备选**：服务端也用 SDK，被否决（同上）。

### D2：语言用路径前缀，由 `proxy.ts` 做默认语言重定向

内容驱动页面移到 `app/[locale]/`（首页、`blog`、`blog/[slug]`）；无前缀的这类路径在 `proxy.ts` 里 301 到默认语言。**用白名单识别内容路径**（首页与 `blog`），而不是列举要豁免的路径：新增任何静态路由默认就不会被误重定向，漏登记的代价是少一个重定向而不是破坏一个页面。默认语言取自站点配置，`proxy.ts` 按 TTL 缓存（沿用 zone 路由的 stale-while-revalidate 做法），冷启动且取不到时回退到 `zh-CN`。`[locale]` 参数在服务端对照站点启用语言校验，不在其中则 `notFound()`。

- **为什么是路径前缀**：规格要求语言与 URL 一致，且各语言要有独立 canonical / hreflang / sitemap 条目，只有路径或子域能做到。路径前缀不需要 DNS 配置，自部署最友好。
- **备选**：Accept-Language / Cookie 协商——否决，同一 URL 返回不同内容，无法索引也破坏缓存；子域——否决，增加部署配置。
- **URL 里的语言段只支持带地区的写法**（`zh-CN`，不支持单独的 `zh`）：两个字母的单段容易与普通路由冲突。契约允许单独的 `zh`，但本变更的 URL 方案不支持，站点启用此类语言时前缀路由不会识别它。当前默认配置用 `zh-CN` / `en-US`，不受影响。

### D3：`<html lang>` 由请求头注入，客户端导航时用小组件同步

根布局保持唯一，`proxy.ts` 把当前语言写入请求头 `x-optimus-locale`，根布局读它设置 `<html lang>`；客户端软导航时根布局不重渲染，`lang` 会停在旧值，所以在 `[locale]/layout.tsx` 里放一个只做 `document.documentElement.lang = …` 的小客户端组件。

- **这是已知缺陷的预防**：上一版 T07 的运行态验收发现过"软导航后 `<html lang>` 不更新"，见 `docs/history/public-build/T07_LOCALIZATION_ACCEPTANCE.md`。本设计据此提前覆盖，并要求有测试。
- **备选**：路由分组各带自己的根布局，天然没有该问题。否决：两组根布局之间的导航会整页刷新，营销页与首页互相跳转体验变差，且要重复一遍 Providers。

### D4：首页功能卡片改由 `home.highlights` 表达，契约新增受限的 `icon`

给 `site-contract` 的 `highlights` 项增加可选 `icon`，取值限于一个固定集合（现有首页用到的 18 个 lucide 图标名）；前台把名字映射成组件，未指定或未知则用默认图标。保存时校验，未知值拒绝。可选字段，既有配置无需迁移。

- **备选 A**：自由文本图标名——否决，未经校验的输入，与前台映射表容易失配。
- **备选 B**：每项带图片 URL——否决，更重，且需要媒体管理参与。

默认站点配置（新安装）里的 `highlights` 取现有首页"核心功能"一组（6 项）与它们的图标，英文取现有文案，中文另写。**现有首页的另外两组（技术特性 4 项、"未来能力"6 项）不带入默认配置**：前者是平台技术栈宣传，后者是把规划能力写成已有功能，违反 PB-14。这会让默认首页从三个带标题的区块变为一个。是否保留，见 Open Questions。

### D5：统计区直接移除

规格禁止无来源的数字，契约也没有承载"统计"的字段。不加字段，直接去掉该区块；`StatsSection` 组件保留在 `components/marketing/` 里不删，以便日后有可信数据来源时复用。

### D6：404 与服务故障分开

`public-content.ts` 对 HTTP 404 返回 `null`（页面 `notFound()`），对网络错误与 5xx 抛出（落到错误边界，返回 5xx，不伪装成不存在）。列表接口在无结果时返回空数组，页面显示空状态。

### D7：缓存策略先取 `no-store`

沿用首页现有的 `cache: 'no-store'`：配置与内容变更刷新即生效，满足"60 秒内可见"且草稿隔离无需额外推理。语言作为 URL 查询参数进入请求，Next 的数据缓存即使日后启用也不会跨语言复用。**代价**：每次渲染都打后端。若压测显示问题，再改为 `revalidate`，不属于本变更。

### D8：sitemap 按语言遍历，自己分页

`sitemap.ts` 对每个启用语言：列出首页与博客列表，再分页取全部已发布文章（后端 `pageSize` 无上限，用固定页大小循环到取完）。每条目带 `alternates.languages`，只声明确实已发布的译文。robots 的 allow 列表按语言展开。

### D9：`/news` 移除，`ApiService` 只删 `articleService`

`/news` 与 `/blog` 取的是同一批文章。保留 `/blog`（导航所指），删除 `app/news/*`；页脚的 News 链接改指博客；sitemap 去掉 `/news`。`services/ApiService.ts` **不能整体删**——个人中心（`ProfileClient.tsx`）与示例页仍在用其中的其他服务，只移除不再有调用方的 `articleService`。项目处于迭代期，不留 `/news` 重定向别名。

### D10：站点名与元信息取自站点配置

`layout.tsx` 的 `metadata` 改为按请求语言由站点配置生成（名称、描述、`metadataBase` 取公开 URL、OG 图取 `seo.imageUrl`）。`Header` 的站点名与 `Footer` 的页脚文案同样取自配置。

### D11：详情内嵌"已发布译文"，而不是暴露译文组

hreflang 与文章页的语言切换需要知道"这篇文章在别的语言下是哪篇、有没有发布"。译文的 slug **不要求相同**，所以不能靠"同 slug 探测各语言"。

选择：公开详情返回 `translations: [{ language, slug }]`，只含其他语言下已发布的译文；列表项与详情都返回自身的 `language`。可见性判据复用公开详情的判据（已发布、未删除、有已发布版本）。

- **备选 A**：暴露 `translationGroup`，另开一个"按组列译文"的端点——否决：多一个端点与一个内部标识外露，C 端只需要结果。
- **备选 B**：C 端对每个启用语言按同 slug 各请求一次——否决：slug 可以不同；且是 N 次请求。
- **代价**：详情多一次按译文组的查询（有 `idx_article_translation_group` 索引，译文数≤启用语言数）。
- **安全**：只列已发布译文的语言与 slug，这些本来就能被公开访问；不泄露草稿存在性。

## Risks / Trade-offs

- **营销静态页没有语言版本** → 在 `/en-US` 的导航里点到 `/products` 会进入无前缀、仅英文（部分中文）的页面。缓解：这是明确的非目标，写进 proposal；导航项指向这些页面时保持原样不加前缀。
- **默认首页比现在"少"**（三组变一组，统计去掉）→ 违背"现有的很好"的字面意思。缓解：只去掉了违反规格的两部分；实施时对首页前后各截图比对，差异逐项确认。
- **`no-store` 的性能代价** → 见 D7，已知并推迟。
- **公开文章接口 `pageSize` 无上限** → 匿名调用者可请求超大页。这是既有问题，不在本变更修复，但 sitemap 遍历用固定页大小，不依赖该行为；单独记入 T10 的安全复核。
- **dev 数据库里的站点配置是上一版写入的**（中文、博客风格文案）→ 验证时看到的首页不是新默认配置。缓解：验证用全新库，或经 CLI 写入配置；任务里明确这一点，避免把"旧数据"误判为"新代码的问题"。
- **默认中文文案由我另写**，翻译质量需要使用者审阅。

## Migration Plan

- 无数据库迁移：新增的 `icon` 是可选字段。
- 部署顺序：先发 `site-contract` 与 API（接受 `icon`），再发 C 端。反向则前台读到不认识的字段时应忽略它——契约解析对未知字段是白名单严格校验（`record()` 拒绝未知字段），所以**顺序必须是 API 在前**。
- 回滚：C 端与契约分开回滚；回滚 C 端不需要动数据。

## Open Questions

1. **产品名待定**：`Morphix CMS` 已被用户否决（CMS 表达不了 Auth、微服务底座、微前端底座）。任务 5.6 在名字确定后再实施，**其余任务不依赖它**；显示名集中在单一常量，确定后改一处。站点名本身取自站点配置，不受影响。
2. ~~默认首页保留几组~~ **已决定（2026-10-05，在"自主决定"授权内）：只带入"核心功能"一组。** 技术特性一组是平台技术栈宣传，"未来能力"一组把规划写成已有功能（违反 PB-14），都不进默认配置；因此 `highlights` 不增加分组字段，契约形状只加可选的 `icon`。运营者想要更多区块，日后另议分组字段，不属于本变更。
