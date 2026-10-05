# Tasks

> 实施前提：design.md 的 Open Question 2（默认首页保留几组）已决定——只带入"核心功能"一组，契约只加可选 `icon`，不加分组字段。
> 验证用的站点配置：dev 库里是上一版写入的旧配置，不能代表新默认值；验证一律用全新库，或经 CLI 写入配置。

## 1. 后端：公开文章接口携带语言与已发布译文

- [x] 1.1 `PublicArticleDetailDto` 增加 `language` 与 `translations`（该文章在其他语言下**已发布**的译文，每项只含 `language` 与 `slug`），按 slug 与按 id 两条详情路径都带；`ArticleListItemDto` 增加 `language`。译文的可见性判据与公开详情完全一致（已发布、未删除、有已发布版本），不得暴露未发布或已撤下译文的存在。验证：`article-localization` 集成测试覆盖——只发布中文时中文详情的 `translations` 为空；发布英文后出现 `{language:"en-US", slug}`；归档英文后消失；列表项带 `language`；响应中没有译文组标识与任何草稿内容
- [x] 1.2 既有公开文章单元测试补断言并保持通过。验证：`public-article.controller.spec.ts`、`article.service.spec.ts`、`article-translation.spec.ts` 全部通过，`article` 目录下无新增失败

## 2. client-sdk

- [x] 2.1 `Article` 增加 `language` 与（详情的）`translations`，`ArticleListQuery` 与详情 / 搜索方法支持 `language`；指定时带参数、未指定时不带。验证：单元测试断言三个方法的请求 URL 在有 / 无语言时的差异，`pnpm --filter @optimus/client-sdk test` 通过
- [x] 2.2 新增 `SiteSDK.getConfig(language?)`，用 `site-contract` 的 `parseResolvedSiteConfig` 校验返回；未启用语言的错误原样抛出，不回退；挂入 `createOptimusClient` 的 `client.site` 并导出类型。验证：单元测试覆盖按语言读取、回退标记、未启用语言报错、响应缺字段报契约错误，`tsc` 构建通过

## 3. site-contract 与默认配置

- [x] 3.1 `highlights` 项增加可选 `icon`，取值限于契约内的固定集合（18 个）；`parseSiteConfig` 拒绝未知值并指出条目；`resolveSiteConfig` 原样透出。验证：契约单元测试覆盖带图标 / 无图标 / 未知图标 / 旧形状配置四种输入
- [x] 3.2 默认站点配置改为现有首页内容：英文取现有 Hero 与核心功能卡片文案及图标，中文另写；`highlights` 不含统计，不含"未来能力"类条目。验证：`site-contract` 默认配置测试、API 的 `seed-definitions` / `setup.sqlite-integration` 测试通过，并检查默认文案不含任何数字化的使用量声称
- [x] 3.3 API 保存站点配置时拒绝未知图标。验证：`site.sqlite-integration` 增加用例，保存未知图标返回 400 且已存配置不变

## 4. C 端：语言路由与取数基础

- [x] 4.1 新增 `src/lib/locale.ts`（语言前缀识别、内容路径白名单、站内链接加前缀）与对应单元测试，白名单只在此处定义。验证：测试覆盖前缀识别、非内容路径不被识别、外部链接 / `mailto:` / 协议相对地址不被改写
- [x] 4.2 `src/proxy.ts` 对无前缀的内容路径 301 到默认语言并保留查询串，同时写入 `x-optimus-locale`；不影响调试路径 404 与 zone 路由。验证：`curl -I` 对 `/`、`/blog`、`/blog/x?a=1` 得到 301 与正确 `Location`；`/products`、`/api/…`、`/sitemap.xml` 不被重定向
- [x] 4.3 新增 `src/lib/public-content.ts`：站点配置、文章列表、文章详情；404 返回 `null`，网络错误与 5xx 抛出；请求带 `language`。验证：单元测试断言 URL 含语言参数、404 与 5xx 的不同结果
- [x] 4.4 新增 `app/[locale]/layout.tsx`，校验语言在启用列表内否则 `notFound()`；根布局读取 `x-optimus-locale` 设置 `<html lang>`；放置同步 `lang` 的小客户端组件。验证：`curl` 取 `/zh-CN` 与 `/en-US` 的 `<html lang>`；组件测试断言路径变化后 `document.documentElement.lang` 更新

## 5. C 端：页面

- [x] 5.1 首页移入 `app/[locale]/page.tsx`，Hero、功能卡片与 CTA 取自站点配置；删除写死的统计与功能数组及 `site-features` 取数函数；图标由名称映射，未知用默认图标；服务不可用时显示故障反馈。验证：首页 HTML 含配置文案；不含 `10K+`、`99.9`、`24/7`；内容服务关闭时页面不空白
- [x] 5.2 `Header` 与 `Footer` 取站点名、Logo、导航与页脚自站点配置，站内链接带当前语言前缀；语言切换入口只列启用语言。验证：改 en-US 导航标签后刷新，en-US HTML 呈现新值、zh-CN 不变
- [x] 5.3 博客列表移入 `app/[locale]/blog/page.tsx` 并改服务端渲染，空结果显示该语言的空状态。验证：禁用 JS 取列表仍含文章标题；无文章的语言显示空状态
- [x] 5.4 博客详情移入 `app/[locale]/blog/[slug]/page.tsx`，仅按 slug 读取，不再有数字 ID 兜底；不存在、撤下、缺译文返回真实 404，服务故障返回 5xx。验证：对已发布 / 撤下 / 缺译文 / 停掉 API 四种情形分别 `curl -I`，状态码依次为 200 / 404 / 404 / 5xx
- [x] 5.5 `layout.tsx` 与各页的 `generateMetadata` 取自站点配置：标题、描述、`metadataBase`、OG、canonical 指向本语言 URL、hreflang 只声明已发布译文。验证：对已发布双语文章与只发布中文的文章各取一次 HTML，核对 canonical 与 hreflang

- [ ] 5.6 C 端用户可见的 "Optimus" 统一为显示名（**〔名称待定，确定前不实施〕**，见 D-01）：首页与布局已由站点配置驱动，剩余是营销静态页（`products`、`use-cases`、`docs/*`）与 `packages/optimus-next/src/components/docs/search/sampleData.ts` 中约 25 行文案；内部标识不改。**产品显示名只定义在一处**（`src/lib/brand.ts` 的单一常量），静态页一律引用它，使日后改名只改一行。验证：`grep -rn "Optimus" packages/optimus-next/src` 的剩余命中全部是代码标识（`OptimusClientSDK`、`x-optimus-*`、`@optimus/*`、`OPTIMUS_*`），渲染出的 HTML 不含 `Optimus`

## 6. 索引

- [x] 6.1 `sitemap.ts` 按启用语言生成：首页、博客列表、分页取全部已发布文章，条目带 `alternates.languages`，去掉 `/news`。验证：`curl /sitemap.xml` 含各语言地址与互指的 alternates；草稿与未发布译文不出现
- [x] 6.2 `robots.ts` 的 allow 列表按语言展开，排除 `/api/`、认证、个人中心、调试与预览路径。验证：`curl /robots.txt` 与规格一致

## 7. 清理

- [x] 7.1 确认 `articleService` 在 `news/*` 之外是否有调用方（`api-examples` 页），无则删除；删除 `app/news/*`，页脚 News 链接改指博客。验证：`grep` 无残留引用，`pnpm --filter optimus-next build` 通过
  - 实施结果：`articleService` 在 `news/*` 之外仍有调用方（`api-examples` 页，仅开发环境可用），按本任务的前提**予以保留**；只删除了 `app/news/*`。`pnpm build` 通过。
- [x] 7.2 删除 `app/page.tsx` 与 `app/blog/*` 的旧实现，确认没有页面仍引用 `site-features`。验证：`grep -rn "site-features" packages/optimus-next/src` 无结果

## 8. 验证与收尾

- [x] 8.1 视觉比对：本变更之前与之后，首页在 360 / 768 / 1440 三个宽度各截一次图，逐项确认差异只有"统计区移除"与"功能区块变化"。验证：截图留存，差异清单写入验收记录
- [x] 8.2 全新库端到端：起 API 与 C 端，经 CLI 修改站点配置与发布 / 撤下文章，在 zh-CN 与 en-US 下验证 A-02 / A-04 / A-05 的官网侧场景。验证：每个场景有命令与结果记录
- [x] 8.3 全量测试：`optimus-api` 全量 119 个 spec 不低于 917 通过 / 17 失败的基线（失败集合不变），`client-sdk`、`site-contract`、`optimus-next` 的测试全部通过。验证：命令输出
- [x] 8.4 同步文档：主需求进度表 T06 / T07 行、`CURRENT_STATE.md` 的界面层缺口、`EXECUTION_PLAN.md` 第 1 阶段状态。验证：链接检查无新增断链
