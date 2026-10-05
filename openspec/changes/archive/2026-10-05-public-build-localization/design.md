# Design

## Context

T01–T06 已把「公开内容」这条链路做成：`op_sys_article`（加版本表）承载文章，
`op_sys_site` 用一列 `simple-json` 存整份 `SiteConfig`，`optimus-next` 在服务端
渲染并对外暴露 `/api/public/*`。T07 要在这条链路上加语言维度，因此先记录约束：

- **文章 slug 目前全局唯一。** `article.entity.ts` 的 `slug` 是
  `varchar(200) unique: true`，与语言无关；表上既无 `language` 也无译文组列。
  两个语言若想各用 `hello-world`，现状会直接撞唯一键。
- **站点配置是一份扁平 JSON。** `SiteEntity.config: SiteConfig` 由
  `@optimus/site-contract` 的 `parseSiteConfig()` 校验；它逐个字段走 `record()`
  的白名单，**任何未知字段一律抛错**，`text()` 限制长度，`safeSiteUrl()` 限制
  协议与形态。加语言维度必须扩白名单，不能放宽校验。
- **首页取数是 `cache()` 包裹且无语言参数。** `optimus-next/src/lib/public-content.ts`
  的 `getSite()` / `getArticle(slug)` / `getArticles(page, keyword, category, pageSize)`
  都是无参缓存版本；`getSite()` 的 catch 会静默回退到 `defaultSiteConfig()`。
  这是 PB-05「缓存不能串用语言」的直接风险点：`cache()` 以参数为键，不传语言
  就必然复用。
- **路由树没有语言段。** `app/layout.tsx` 硬编码 `<html lang="en">`；
  `sitemap.ts` 是平铺的、只列一种语言的 URL，且不含 hreflang。
- **后台没有任何 i18n 基建。** `optimus-admin/src` 30 个文件里界面文案直接写在
  JSX 中（`SiteSettings.tsx` 607 行、`ContentList.tsx` 216 行均为中文硬编码）。
- **已有两条 i18n 能力不能混为一谈。** `i18n-management` / `i18n-public-read`
  服务的是业务方运行时下发的运营文案（命名空间 + key + `translations` json，
  带 AI 补全与公开读接口）；T07 要求的后台界面文案必须留在仓库内 JSON，因为
  CMS 不可用时登录页与导航仍要能显示。本变更不改这两个能力。

既有内容的语言归属是本次迁移的起点：现网全部文章按 D-05 视为 `zh-CN`。

## Goals / Non-Goals

**Goals:**

- 文章按语言归属并成组，译文各自独立编辑、发布、撤下，互不牵连。
- 站点可运营文案按语言保存，公开接口按请求语言返回，未声明语言被拒绝而非静默接受。
- 公开站在每种语言下自洽：`<html lang>`、正文、文案、URL、canonical、hreflang、
  sitemap 与该语言一致；缺译文返回 404 而不是拿另一种语言充数。
- 后台界面语言与内容语言解耦；CMS 不可达时登录、导航、错误提示仍然可用。
- 语言进入缓存键，不同语言的响应互不污染。

**Non-Goals:**

- 不做自动翻译、不做超过两种语言的扩展位、不做地区分站（geo-partitioning）、
  不做按语言的多租户账号策略（与 proposal 的排除项一致）。
- 不把后台界面文案迁进 CMS，也不改 `i18n-management` / `i18n-public-read` 的语义。
- 不为旧的无语言前缀 URL 长期维护双份路由——只做一次性 301。
- 不引入第三方 i18n 运行时库；Next 16 的 App Router 段已足够，后台用一个
  约百行的自研取词模块，避免为两种语言吞下一整套框架。

## Decisions

### D1. 译文模型：同表加列，译文即行

在 `op_sys_article` 增两列：`language varchar(16)` 与
`translation_group varchar(36)`；`slug` 的唯一约束从**全局**改为**语言内复合唯一**
`(language, slug)`，并对 `(translation_group, language)` 建唯一索引。

译文是同一张表里的另一行，共享 `translation_group`，各自持有自己的
`status` / `publishedVersionId` / `publishedAt`。版本表 `op_sys_article_version`
不加语言列——版本属于某一篇译文，语言由文章行决定，加进去只会制造
「版本语言与文章语言不一致」这种无法判定的状态。

**备选方案：**（a）建 `op_sys_article_translation` 关联表，文章为主、译文为从。
被否，因为它把「一篇译文」和「一篇文章」拆成两种实体，而实际上译文本身就有
标题、正文、slug、发布状态，是一篇完整的文章；拆开后 `publishedVersionId`
要往关联行上挂，版本表的关系也要跟着改，收益只有「组有主记录」这一点面子。
（b）`translation_group` 指向某篇「主译文」而不是独立 id。被否，因为删除主译文
会让整组失去锚点，而独立 uuid 让删任意一篇都不影响其余。

`translation_group` 用 `varchar(36)` 的 uuid 而非自增 id：组 id 会出现在
跨行引用里，uuid 便于将来跨服务搬运，且不需要为此单开一张组表。

### D2. slug 唯一性是语言内的，跨语言相同 slug 是正常情形

`(language, slug)` 复合唯一替代原全局唯一。冲突判定发生在保存与发布两个点上，
且**只在本语言内比较**。软删除的行仍占用 `(language, slug)`——这是现状
（`isDeleted` 行一直占着全局唯一键）的延续，不因本变更放宽或收紧。

**权衡：** 复合唯一让两个语言可以互为对应地使用同一个 slug，这对 SEO 与
人工维护都更省心；代价是「某 slug 在全站唯一」这个曾经的隐含保证不再成立。
由于 slug 从不出现在无语言前缀的 URL 中（见 D5），该保证没有消费者。

### D3. `SiteConfig` 拆成语言中立字段 + `copy` 映射，公开面仍是扁平结构

存储结构：

- 语言中立（顶层）：`publicUrl`、`logoUrl`、`seo.imageUrl`、
  `defaultLanguage`、`enabledLanguages`、`copy`。
- `copy: Record<LanguageCode, LocalizedCopy>`，其中 `LocalizedCopy` 含
  `name`、`description`、`home`、`navigation`、`footer`、`seo.title/description`。

公开面**不把嵌套结构直接吐给前端**。新增
`resolveSiteConfig(config, language): ResolvedSiteConfig`，把
`copy[language]`（缺失则 `copy[defaultLanguage]`）摊平，返回与原 `SiteConfig`
同形的扁平对象，外加两个字段：`language`（实际采用的语言）与 `copyMissing`
（本次是否为回退）。门户组件继续读 `site.name`，一行都不用改。

`navigation` / `footer.links` **不做跨语言合并**：整个数组按语言各存一份。
「href 共用、label 分语言」在长度不一致时会索引错位，而按语言各存一份的代价
只是运营者在两种语言里各维护一遍链接。

**校验必须收紧而不是放宽。** `record()` 的白名单加上新字段；`copy` 的每个值
仍走同一套 `text()` / `safeSiteUrl()`；`localizedCopy()` 同样拒绝未知字段，
并对 `copy` 的键做**已声明语言的校验**——`enabledLanguages` 之外的键直接抛错
（对应 site-configuration delta 的「未声明的语言」场景）。`defaultLanguage`
必须 ∈ `enabledLanguages`，`enabledLanguages` 非空且元素合法。

**备选方案：** 保持 `SiteConfig` 不变，另建 `op_sys_site_copy` 表按语言存行。
被否，因为配置是**整份读写**的（管理员一次保存整套设置），拆表后每次保存都要
做多行事务与一致性校验，而它的体量根本不需要行级存储。另一备选是把语言塞进
URL（`config[name][zh-CN]`）——被否，同一份数据两种形状读起来更绕。

### D4. 回退只适用于短文案，正文一律不回退

这是本次最容易写错的一条。规则：

- **界面短文案**（站点名称、首页标题、导航标签、页脚文案、SEO 标题）：目标语言
  缺失时回退到 `defaultLanguage`，并在解析结果上标 `copyMissing: true`。
- **文章正文**：目标语言无译文或未发布 → 该语言的公开详情返回 **404**，
  绝不用另一种语言填充。

公开接口通过 `?language=` 查询参数收语言；**不传则取 `defaultLanguage`**，
与显式传默认语言的结果完全一致（`article-localization` 的「语言参数缺省」场景）。
取值不在 `enabledLanguages` 内直接 400，而不是静默降级——静默降级会让
「搜索索引里出现 zh-CN 页面的 en-US URL」这种错误无声发生。

后台另有一处提示需求：运营者在某语言下没填文案时，要在**当前界面语言**里
显示「该语言缺失文案」，而不是把内部键名（`site.home.title`）暴露给运营者。

### D5. 路由：`/[locale]/...` 段 + middleware 301，canonical 指向自身语言

`optimus-next` 的公开页面移入 `app/[locale]/`（`blog`、`blog/[slug]`、首页），
`layout.tsx` 由 `params.locale` 决定 `<html lang>`。根 `middleware.ts` 把无语言
前缀的公开路径 301 到默认语言，**排除** `/api`、`/auth`、`/profile`、
`/console-*`、静态资源与 `sitemap.xml` / `robots.txt`。

canonical 指向该语言自身的 URL；hreflang 只声明**确实已发布**的对应译文——
译文组里 en-US 还是草稿时，zh-CN 页面的 `alternates.languages` 里不出现 en-US。
`sitemap.ts` 由「按语言遍历已发布文章」生成，未发布译文不进 sitemap。

**备选方案：** 用 `Accept-Language` 做内容协商、URL 不带语言段。被否，因为
搜索引擎需要一个稳定的、按语言可寻址的 URL，且 T07 验收要求「语言切换产生
正确的 URL」。另一个备选是保留 `app/` 平铺结构、把语言放查询串——同样否，
查询串不适合作为 canonical。

**已知取舍：** `middleware.ts` 是 Node 运行时之外的边缘层，它无法读 CMS 拿
`defaultLanguage`。因此默认语言在中间件层从环境变量读（`SITE_DEFAULT_LANGUAGE`，
默认 `zh-CN`），并要求它与站点配置的默认语言一致；不一致时**以配置为准**，
即中间件只做重定向，落地页仍按配置渲染，运营者能看到实际语言。

### D6. 缓存键显式带语言

`public-content.ts` 的三个取数函数改为
`getSite(language)` / `getArticle(slug, language)` / `getArticles(page, keyword, category, pageSize, language)`，
语言作为**显式参数**传下去。React 的 `cache()` 以参数为键，因此语言进入键；
同时请求路径上带 `?language=`，Next 的 fetch 缓存维度也跟着分开。

`getSite()` 现有的「catch 一切并回退 `defaultSiteConfig()`」**保留但收紧**：
只有传输失败才回退，且回退结果带上请求语言，不再让一次网络抖动把站点变回
默认英语配置。

**备选方案：** 用一个 `AsyncLocalStorage` 或全局变量传语言。被否——`cache()`
的键只看参数，全局状态会让两个并发请求串味，正是 PB-05 禁止的那种错误。

### D7. 两套字典，职责不重叠

**后台界面字典**（`admin-local-dictionary`）：`packages/optimus-admin/src/lib/i18n/`
下按语言放 JSON（`zh-CN.json` / `en-US.json`），配一个 `t(key, params)` 取词
模块，选择存 `localStorage`。键名沿用 `i18n-next` skill 的约定
`^[a-z0-9]+(\.[a-z0-9]+){2,5}$`（3–6 段、小写、点分隔），占位符用 ICU `{name}`；
不采用 skill 里的 `local-i18n/` 暂存目录与 `sync.mjs` 服务端同步流程——那是给
「后端下发文案」的场景用的，与 T07 第 3 步「不进 CMS」的要求正相反，只借约定、不借流程。

新增一个构建期校验：两套语言字典的**键集合必须相等**，键名必须匹配正则，
同键的占位符集合必须相同。缺键在运行时回退到默认语言并留可见缺失痕迹。

**站点提示字典**：门户侧只需错误、加载、空状态这几条，单独放一个极小的
本地 JSON，随构建产物一起走，不依赖 CMS。

**备选方案：** 引入 `next-intl` / `react-i18next`。被否——后台只有 30 个文件、
两种语言、一个取词函数，框架带来的配置面、消息格式与调试成本超过收益；
而门户侧的文案绝大多数来自 CMS，本地字典只兜底。

### D8. 迁移形态

一份可移植的 `MigrationInterface`，取 `1791170000000`，在 SQLite 与 MySQL 上
分别验证。步骤：

1. `op_sys_article` 加 `language`（可空）、`translation_group`（可空）。
2. 回填：`language = 'zh-CN'`；`translation_group = id`（每行自成一组）。
3. 置 `NOT NULL`，建 `(language, slug)` 唯一索引与
   `(translation_group, language)` 唯一索引。
4. **删除原有的 slug 全局唯一索引**——这一步是本迁移里唯一需要按方言判断的
   地方：SQLite 的唯一约束来自建表语句，走「建新表 → 拷数据 → 换名」；
   MySQL 走 `DROP INDEX`。两分支都写，且各有断言。
5. `op_sys_site` 加语言字段并回填默认值与启用语言；既有扁平 `config` 按
   「搬进 `copy['zh-CN']`」处理，`publicUrl` / `logoUrl` / `seo.imageUrl` 留在顶层。

回滚：迁移提供 `down()`，删除两个索引、恢复全局唯一索引、删列；站点配置的
回滚把 `copy[defaultLanguage]` 摊回扁平结构。

**取舍：** 第 4 步意味着迁移期间存在一个极短窗口，若同时在写入可能产生
跨语言重复 slug。处理方式是迁移前让写入停止（部署脚本先停 api 容器），
而不是在代码里写双写兼容——项目未上线，`CLAUDE.md` 明确不承担旧接口兼容。

## Risks / Trade-offs

- **[唯一索引替换窗口内可能写入重复 slug]** → 部署按「停 api → 跑迁移 →
  起新 api」顺序执行，写入窗口为零。
- **[中间件读不到 CMS，默认语言可能与配置不一致]** → 中间件只负责 301，
  渲染始终以配置为准；配置页显式提示两者应一致。
- **[hreflang 误指向未发布的译文]** → hreflang 由「该组内已发布的其他语言」
  计算，而不是由「已存在的译文行」计算；sitemap 同源同一判定。
- **[字典键在两语言间漂移]** → 构建期校验键集合与占位符集合相等，缺失即失败。
- **[回退把 404 变成错误的语言内容]** → 回退只存在于 `resolveSiteConfig` 的
  短文案路径；文章取数函数不接受任何回退，缺译文即 `NotFound`。
- **[软删除行占用 `(language, slug)`]** → 现状行为的延续，未变更；运营者需
  沿用既有的「先改 slug 再删除」习惯，上线前不做额外处理。
- **[改动波及面大]** → 本轮同时触碰 schema、公开 API、门户路由、后台界面四处。
  任务拆分按「先模型与 API、再后台、再门户、最后文案与验收」排列，使每一步
  都能独立验证，不出现必须全部完成才可测试的中间态。

## Migration Plan

1. 停 `optimus-api`（及相关写入口）。
2. 跑 `pnpm --filter nest-service migration:run`，在 SQLite 与 MySQL 上各验证一次。
3. 起新 `optimus-api`，验证 `/api/public/site?language=zh-CN` 与
   `/api/public/articles?language=en-US`。
4. 部署 `optimus-admin`，验证登录页在两语言下均可用、CMS 停掉时仍可显示。
5. 部署 `optimus-next`，验证 301、`<html lang>`、canonical、hreflang、sitemap。
6. 回滚：跑 `migration:revert`，回到旧镜像。站点配置的回滚会丢失该轮的
   `copy` 分语言内容，因此**发布前先导出一份 `op_sys_site` 备份**。
