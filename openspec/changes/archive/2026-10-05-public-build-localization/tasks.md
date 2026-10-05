# Tasks

## 1. 文章译文模型与迁移

- [x] 1.1 在 `article.entity.ts` 增 `language`（`varchar(16)`）与 `translation_group`（`varchar(36)`）列，把 `slug` 的 `unique: true` 改为语言内复合唯一，并对 `(translation_group, language)` 建唯一索引；运行 `pnpm --filter nest-service test` 确认既有 article 单测通过 —— 2.1 完成后已回填：`pnpm --filter nest-service test` 得 102 套件 / 844 用例通过，4 个失败套件经 stash 对照确认为 HEAD 既有（见验收文档）
- [x] 1.2 新建 `1791170000000-ArticleLocalization.ts`，实现加列 → 回填（`language='zh-CN'`、`translation_group=id`）→ 置 NOT NULL → 建两个唯一索引 → 删原 slug 全局唯一索引（SQLite 走重建表、MySQL 走 `DROP INDEX`），并写 `down()`
- [x] 1.3 为迁移写 `__tests__/article-localization.migration.spec.ts`：在 SQLite 上跑 `up()`/`down()`，断言回填值、两个新索引存在且旧全局唯一索引已消失，且迁移可重复 `run` 不报错
- [x] 1.4 在 MySQL 容器上实跑一次迁移并用 `SHOW INDEX FROM op_sys_article` 核对索引形态，把结果记入验收证据

## 2. 译文的服务端行为与公开 API

- [x] 2.1 在 `article.service.ts` 实现译文组写入逻辑：创建时未给组则自成一组（`randomUUID()`），组内同语言重复译文抛 `BadRequestException`，语言不在站点 `enabledLanguages` 内抛错；`ArticleModule` 注入 `SiteModule`，语言白名单读站点配置而非本地常量。单测 `article-translation.spec.ts` 覆盖四种情况，5/5 通过
- [x] 2.2 把 slug 冲突判定改为语言内比较（`create()` 与 `publish()` 两处），单测断言两语言同用 `hello-world` 均成功、同语言冲突抛错
- [x] 2.3 给 `findAllForPublic` / `findBySlugForPublic` / `findOneForPublic` 加语言条件，缺译文或未发布时抛 `NotFoundException`（不回退其他语言）；集成测试断言 en-US 查 zh-CN 独有文章返回 404
- [x] 2.4 在 `public-article.controller.ts` 为列表、搜索、详情三个端点接 `language` 查询参数，缺省取站点默认语言，未声明语言返回 400（`FindAllArticleDto` 同步加字段）；集成测试验证缺省与显式取值一致，且未声明语言各端点均 400
- [x] 2.5 新增 `article-localization.sqlite-integration.spec.ts`，覆盖四个分语言发布场景（只发布中文 / 后续发布英文 / 单独归档一种语言 / 组内互不影响），含「同 slug 两语言是两篇文章」的断言

## 3. 站点配置语言化

- [x] 3.1 扩展 `site-contract`：`SiteConfig` 拆为语言中立字段 + `copy` 映射，新增 `LocalizedCopy`、`ResolvedSiteConfig`、`resolveSiteConfig(config, language)`、`parseResolvedSiteConfig`；`parseSiteConfig` 四处 `record()` 白名单同步扩展，未知字段仍被拒绝
- [x] 3.2 为 `copy` 的键加已声明语言校验，`defaultLanguage` 必须 ∈ `enabledLanguages`，`enabledLanguages` 非空且无重复；单测覆盖三类拒绝 + 「已启用语言可无文案以便回退」+ 「`copy` 内部未知字段同样被拒」
- [x] 3.3 `resolveSiteConfig` 单测：目标语言存在则返回该语言、缺失回退默认语言且 `copyMissing=true`、缺省等于显式默认语言、未声明语言抛错、`publicUrl`/`logoUrl`/`seo.imageUrl` 不随语言变化、输出可被 `parseResolvedSiteConfig` 往返校验
- [x] 3.4 新增 `1791180000000-SiteConfigLocalization.ts`：读行→JS 重塑→写回（JSON 重组不依赖方言，SQLite/MySQL 同一路径），既有扁平 `config` 搬进 `copy['zh-CN']`，语言中立字段留顶层；`down()` 摊回扁平结构。4 个 SQLite 迁移用例 + MySQL 临时库实跑双向验证；`setup.service.ts` 写入默认语言那一份，满足「全新安装的语言基线」
- [x] 3.5 `/api/public/site` 接 `language` 参数，经 `SiteService.getResolved()` 返回扁平形状；未知语言 400 而非静默回退（后台 `/api/site` 保持返回存储形状）。集成测试覆盖回退、400 与缺省一致

## 4. 后台译文管理与本地字典

- [x] 4.1 建 `packages/optimus-admin/src/lib/i18n/`：`zh-CN.json`、`en-US.json`（各 100+ 键）与零依赖取词模块 `index.ts`（纯 `t(key, language, params)`）+ `client.ts`（`useSyncExternalStore` 订阅语言存储）；选择存 `localStorage`，缺失键回退默认语言并在界面留下 `⟦key⟧` 可见痕迹
- [x] 4.2 `src/lib/i18n/__tests__/dictionary.test.mjs`（`node --test`）：键名符合约定、两语言键集合相等、同键占位符集合相同、无叶子/前缀嵌套冲突、无空值与 `{{name}}` 形态；6/6 通过。**该测试当场抓出两处自己写错的键**（`missingHint` 含大写、`site.label.domain.hint` 嵌套在叶子之下），已改名修正
- [x] 4.3 四个组件的中文界面文案全部迁入字典（`rg` 确认只剩注释与刻意的「中/EN」标记）；`WorkspaceShell` 加语言切换入口（写 `localStorage` 并即时生效）；`error.tsx` / `not-found.tsx` 两个兜底页一并迁入
- [x] 4.4 `SiteSettings.tsx` 加内容语言标签栏：逐语言切换编辑对象、标出「默认」「缺失文案」、缺文案时以当前界面语言提示并加载默认语言作为回退初值；编辑视图与界面语言解耦（`editing` 状态独立于 `useAdminLanguage`），保存只写该语言那一份、其他语言原样保留
- [x] 4.5 `ArticleEditor.tsx` 加语言选择（新建时可选、已存在时只读，语言在创建后不可变）与译文组区块；「新增译文」入口带 `?translationGroup=&language=` 跳到新建页，编辑页 `key` 含这两个参数以确保切换目标时重建表单状态。各语言发布状态独立的验证见第 2 组集成测试
- [x] 4.6 CMS 不可用兜底：`/login` 的表单标签与提示全部来自本地字典（`LoginForm` 只有 `useEffect` 运行时才访问 CMS，渲染不依赖它），`error.tsx` / `not-found.tsx` 同样只读本地字典；请求失败时显示 `login.offline.error` 与「重试连接」按钮。验证方式为结构性确认 + `next build` 静态预渲染 `/login` 与 `/setup` 成功，**未实际停掉 api 进程**

## 5. 门户语言路由与索引

- [x] 5.1 公开页面移入 `app/[locale]/`（首页、`blog`、`blog/[slug]`），新增 `[locale]/layout.tsx` 生成该语言的 metadata。`<html lang>` 由根布局按 `requestLanguage()`（读 `proxy.ts` 写下的 `x-optimus-locale`）决定；`proxy.ts` 已确认导出 `proxy` 函数且是 Next 16 的 middleware 约定名。构建期验证 36/36 静态页生成，**运行态 `curl` 未执行**（需起两个服务）
- [x] 5.2 在既有 `src/proxy.ts` 内加 `localeRedirect()`（门户的 middleware 实现就叫这个，不另建 `middleware.ts` 以免两套边缘逻辑并存）：无语言前缀的公开路径 301 到默认语言，只处理 GET/HEAD（301 会被长期缓存，写操作重定向会丢请求体）；排除项集中在 `lib/locale.ts` 的 `isLocaleExempt()`。判据由 `src/lib/__tests__/locale.test.ts` 覆盖（13 个用例）
- [x] 5.3 `getSite(language)` / `getArticle(slug, language)` / `getArticles(..., language)` 均接受显式语言；新增 `requestLanguage()` 从请求头取当前语言作为缺省，使根布局、`robots.ts`、`sitemap.ts` 等既有调用方无需逐个改签名。回退收紧为「4xx 直接抛、仅传输失败或 5xx 回退」，且回退结果带请求语言
- [x] 5.4 首页、列表、详情的 canonical 均指向该语言自身 URL；详情的 hreflang 只列**实际取得到**的对应译文——`publishedAlternates()` 逐语言调 `getArticle(slug, code)`，取不到或 slug 不同就不声明（公告一个会 404 的地址比不声明更糟）。`ResolvedSiteConfig` 增 `enabledLanguages` 供 hreflang/sitemap 使用
- [x] 5.5 `sitemap.ts` 按站点声明的语言逐个遍历已发布内容（`getArticles` 走公开接口，天然只返回该语言已发布项，未发布译文不会进地图）；同一逻辑页面的各语言地址互为 `alternates.languages`。`robots.ts` 的 allow 列表也按语言展开。**运行态 `curl` 未执行**
- [x] 5.6 `Header` 加语言切换入口（指向同一路径的其他语言前缀，桌面与移动端各一份）；新增门户侧极小本地字典 `lib/i18n/portal-copy.ts`（空状态、加载失败、分页、搜索标签，不依赖 CMS），首页/列表/详情的空状态与失败提示全部走它，缺失键返回可见的 `⟦key⟧` 而不显示内部键名

## 6. 文案、缓存与整体验收

- [x] 6.1 种子数据改为真正的双语样例：`welcome-to-morphix` 的中文版本内容改写为中文（标题/摘要/正文/SEO 全中文，此前是英文），并新增它的英文译文（同译文组 `"1"`、同 slug、各自独立发布状态）。站点默认文案在 `defaultSiteConfig()` 中已双语齐备。`BOOTSTRAP_DATA_REVISION` 递增为 `2026-10-05.3`，种子清单断言同步为 88 行
- [x] 6.2 缓存不串用的**前提**已写成测试：`src/lib/__tests__/public-content.test.ts` 断言三个取数函数在给定语言时请求 URL 必带 `?language=`（React `cache()` 以参数为键、Next fetch 缓存以 URL 为维度，语言进入 URL 才谈得上不串用），无语言时才交给服务端按默认语言处理。运行态「先 zh-CN 再 en-US 看正文各自正确」需起服务，并入下方待办
- [x] 6.3 长文案排版走查：用 Playwright 驱动 Chrome，在 zh-CN / en-US × 首页/列表/详情共 6 个组合上，分别以 1280px 与 390px 视口检查。全部 0 水平滚动、0 溢出元素
- [x] 6.4 四个验收场景全部通过：场景 1、2 由集成测试覆盖；场景 3 在停掉 `optimus-api` 后由浏览器确认（两种界面语言均显示错误提示与重试按钮，无未翻译键名）；场景 4 由「先 zh-CN 再 en-US」的实跑确认（中文页面完全不含英文正文）。过程中发现并修复两个真实缺陷，详见验收文档
- [x] 6.5 `openspec validate "public-build-localization" --strict` 通过；五个包构建与类型检查通过（site-contract / client-sdk / optimus-api / optimus-admin / optimus-next）；`optimus-api` 全量 101 套件 / 843 用例通过（5 个失败中 4 个为 HEAD 既有、1 个为并发偶发，单跑 23/23 通过）；`optimus-admin` 字典测试 10/10；`optimus-next` 28/28

## 执行顺序调整

`article-localization` spec 把文章语言的合法取值绑定到「站点配置声明的启用语言」，
因此第 3 组的 `3.1` / `3.2` / `3.4` 是第 2 组 `2.1` 的**上游依赖**——按原编号顺序
先做 2.1 只能临时硬编码一份语言白名单，而那会立刻与站点配置漂移。

实际执行顺序：**3.1 → 3.2 → 3.4 → 2.1 → 2.2 → 2.3 → 2.4 → 2.5**，随后回到
3.3 / 3.5。清单编号保留原样（便于与 spec/proposal 对照），完成状态按实际记录。
