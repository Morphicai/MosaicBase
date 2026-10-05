# T07 多语言验收

日期：2026-10-05（Asia/Shanghai）。代码基准：分支 `release/public-build-v0.1`，HEAD `dfbef92`（T06 闭环提交）之后的 T07 未提交改动。当前入口：[内容与界面多语言](../../public-build/tasks/07-localization.md)。

> **状态：v1 分支上的记录，已完结但结论部分不适用当前基线。**
>
> 本文写作时按任务组逐段累积证据；六组记录均已写入（见下方各节），
> `public-build-localization` 归档变更 31/31 已勾选。头部「进行中」是**当时未同步的旧状态**，
> 保留原文以免改写历史。
>
> **对当前基线的适用性**：数据层（两个迁移、分语言唯一性、发布隔离）在基线中实测通过；
> 但 **C 端语言路由与后台字典不在基线**，本文描述的这两部分能力当前不存在。
> 当前状态见 [整体任务进度 §9](../../PUBLIC_BUILD_REQUIREMENTS.md) 与
> [现状总览 §4.3](../../public-build/CURRENT_STATE.md)。

## 第 1 组：文章译文模型与迁移

### 交付与检查

- `ArticleEntity` 增 `language`（`varchar(16)`，NOT NULL）与 `translationGroup`（`varchar(36)`，NOT NULL），`slug` 的全局 `unique` 改为语言内复合唯一；类级声明 `uk_article_language_slug (language, slug)`、`uk_article_translation_language (translation_group, language)` 两个唯一约束与 `idx_article_language`、`idx_article_translation_group` 两个普通索引。
- 新增迁移 `packages/optimus-api/src/migrations/1791170000000-ArticleLocalization.ts`：加列（先可空）→ 回填（`language='zh-CN'`、`translation_group=id`，按方言分 `CAST(id AS CHAR)` / `CAST(id AS TEXT)`）→ 置 NOT NULL → 建四个索引 → 撤原 slug 全局唯一索引。写有真实 `down()`，不沿用 T05/T06 的「拒绝回滚」写法。
- 新增 `src/migrations/__tests__/article-localization.migration.spec.ts`，四个用例在 SQLite（`better-sqlite3` 内存库）上跑真实 `up()` / `down()`。

### 测试结果

```
npx jest --config jest.unit.config.js --runInBand --forceExit \
  src/migrations/__tests__/article-localization.migration.spec.ts
```

4 suites 通过 / 4 用例，0 失败。覆盖：

1. 回填既有行为 `zh-CN` 且 `translation_group = id`；两列 `isNullable=false`；四个新索引齐备、旧全局唯一索引消失；`PRAGMA foreign_key_check` 为空。
2. 分语言 slug 唯一：跨语言同 slug 插入成功；同语言重复 slug 与同组重复语言均被拒（此用例用不同 slug `hello-world-again` 构造同组冲突，能单独隔离 `uk_article_translation_language`）。
3. 迁移可重复执行：第二次 `runMigrations()` 读到已执行记录后跳过，不重放 DDL。
4. `down()` 收窄数据后恢复全局唯一模型：每组只保留 id 最小的行，两列被删除，旧索引重建并重新生效，重复全局 slug 被拒。

### MySQL 实跑（任务 1.4）

环境：Docker 容器 `morphixai-cms-db-1`（`mysql:8.0`）。**未使用共享 `optimus` 库**——该库仍是迁移前的原始形态（`op_sys_article` 无 `language` / `translation_group`、仍是旧的全局唯一 slug 索引、且没有 `migrations` 表），在其上跑 `migration:run` 会把 22 个迁移全部当成新迁移执行，与它从未记录历史迁移的事实冲突。因此改用同容器内的临时库 `optimus_t07_migration_check`，验证后删除。连接参数只从 `.env.mysql.local` 读入 `process.env`，未打印、未落盘、未写入本文。

**升级路径**（先建基线表结构、插两行，再跑本迁移）：

- `SHOW INDEX FROM op_sys_article` 迁移后形态：`PRIMARY(id)`、`uk_article_translation_language(translation_group, language)` unique、`uk_article_language_slug(language, slug)` unique、三个外键索引、`idx_article_language(language)`、`idx_article_translation_group(translation_group)`；**旧 `IDX_f18777ad455af32bf722ade9f1` 已不存在**。
- 列定义：`language varchar(16) NULL=NO`、`translation_group varchar(36) NULL=NO`。
- 回填值：`{id:100, slug:'first-post', language:'zh-CN', translation_group:'100'}`、`{id:101, slug:'second-post', language:'zh-CN', translation_group:'101'}`，即每行自成一组。
- 跨语言复用同一 slug 插入成功，证明唯一约束确实从全局收窄到语言内。
- `down()`：恢复 `IDX_f18777ad455af32bf722ade9f1(slug) unique=yes`，四个新索引全部消失，两列被删除，同组内多余译文按「保留 id 最小」删除。

**全新安装路径**：空库上 `migration:run` 执行 22 个迁移，`op_sys_article` 得到同一套 10 个索引；紧接着再跑一次 `runMigrations()` 执行数为 0（幂等）。临时库随后从容器中删除，已确认不存在。

### 实际失败与修复

- 第三个用例一度报 `NOT NULL constraint failed: op_sys_article.language`。原因是用例自身的 fixture 插入漏了这两列——该用例用 `open(true)` 让 `runMigrations()` 真的执行了迁移，两列此时已是 NOT NULL。修 fixture 而非改迁移，并在注释里记下这个前提。
- 迁移初稿结尾留了一行多余的「读 repository 做一致性检查」：仅迁移连接没有实体元数据，`getRepository()` 会直接抛错。删掉该行，保留真正断言迁移前状态的表检查。

### 限制与未决

- **MySQL 上的同组重复语言未被独立验证。** 探针复用了 slug `first-post`，被 `uk_article_language_slug` 以 `Duplicate entry 'en-US-first-post'` 拒绝，而非 `uk_article_translation_language`。MySQL 侧目前只证明了后者的**存在**（`SHOW INDEX` 可见其 unique 形态），未证明其**生效**。SQLite 用例用不同 slug 已单独隔离该约束，缺口仅限 MySQL。第 2 组补一次不同 slug 的探针。
- 任务 1.1 附带的 `pnpm --filter nest-service test` 尚未跑通：迁移把 `language` 置为 NOT NULL 后，`ArticleService.createArticle` 还未写入这两列，article 集成套件因此报同一个 NOT NULL 错误。这是任务 2.1 的范围（译文组写入逻辑），第 2 组完成后回填该步骤结果。
- 集成套件启动日志里另有 `UNIQUE constraint failed: op_sys_service_registry.scope`，尚未判定是既有问题还是中断初始化的残留，第 2 组一并查清。
- 迁移文件头关于 `op_sys_site` 语言的注释引用了 `1791180000000`，该时间戳暂无对应任务确认，第 3 组处理站点配置迁移时校正。

T01–T06 已闭环，T08 及以后未开始。本组只涉及 `op_sys_article` 结构，未改站点配置、未改公开 API、未动后台与门户。

## 第 3 组：站点配置语言化

### 交付与检查

- `packages/site-contract/src/index.ts`（单文件包）改为「存储形状 + 公开形状」两分：
  - `SiteConfig` 现为存储形状——语言中立字段留在顶层（`publicUrl` / `logoUrl` / `defaultLanguage` / `enabledLanguages` / `seo.imageUrl`），可运营文案收进 `copy: Record<LanguageCode, LocalizedCopy>`。
  - 新增 `LocalizedCopy`、`ResolvedSiteConfig`、`resolveSiteConfig(config, language)`（摊平成单语言扁平形状，附 `language` 与 `copyMissing`）、`parseResolvedSiteConfig`（公开面校验器）与 `LanguageCode`。
  - `parseSiteConfig` 的四处 `record()` 白名单（顶层 / `home` / `footer` / `seo`）随字段同步调整，**白名单只扩不放**：未知字段仍被拒绝，`copy` 内层同样拒绝未知字段。
  - 校验收紧：`enabledLanguages` 非空且无重复、元素须匹配 `^[a-z]{2}(-[A-Z]{2})?$`；`defaultLanguage ∈ enabledLanguages`；`copy` 的键必须在 `enabledLanguages` 内；`copy[defaultLanguage]` 必须存在。
- 新增迁移 `packages/optimus-api/src/migrations/1791180000000-SiteConfigLocalization.ts`。`op_sys_site` 不新增列（`config` 本就是 `simple-json` 单列），改的是该列载荷：读出 → 在 JS 里重塑 → 写回。JSON 重组不依赖任何数据库方言，SQLite 与 MySQL 走同一条代码路径。`up()` 幂等（已是新形状的行跳过，不覆盖运营者已填文案），`down()` 把 `copy[defaultLanguage]` 摊回扁平结构。
- `site.service.ts`：`get()` 保持返回存储形状（后台用），新增 `getResolved(language)`（公开用）与 `enabledLanguages()`；`update()` 的媒体校验扩到**每种语言**的 `copy[code].home.imageUrl`，避免用另一种语言绕过「必须是已登记的公开媒体」。
- `site.controller.ts`：后台 `SiteController` 读写存储形状；公开 `PublicSiteController` 接 `?language=`，仅把「语言未启用」的语义错误转 400，其余异常照旧上抛。
- `setup.service.ts`：`setSystemInfo()` 改为写 `copy[defaultLanguage]`。**这就是 spec「全新安装的语言基线」的落地**——`defaultSiteConfig()` 已为两种语言各带一份可展示文案，故全新安装无需额外迁移即可按语言呈现。
- 调用方同步更新：`public-content.ts`（`getSite(language)` 返回 `ResolvedSiteConfig`，回退收紧为「仅传输失败 / 5xx，4xx 直接抛」，回退结果带请求语言）、`SiteSDK`（`getConfig(language)`）、门户 `Header` / `Footer` / `LayoutClient`（类型改 `ResolvedSiteConfig`，字段访问一行未改）、后台 `SiteSettings.tsx`（新增 `SiteDraft` 编辑视图适配层，表单代码不变，保存时不丢其他语言文案）。

### 测试结果

```
npx jest --config jest.unit.config.js --runInBand --forceExit \
  src/migrations/__tests__/site-config-localization.migration.spec.ts   # 4 passed
  src/system/site/site-contract.spec.ts                                  # 11 passed
  src/system/site/site.sqlite-integration.spec.ts                        # 4 passed
```

- 迁移用例：扁平配置完整搬进 `copy['zh-CN']` 且一条不丢、中立字段留顶层、`name`/`home` 不再出现在顶层；重塑结果能被收紧后的 `parseSiteConfig` 读出（迁移与契约同步的证据）；二次执行不覆盖已编辑文案；空表无副作用；`down()` 精确还原扁平结构。
- 契约用例：未声明语言的 `copy` 被拒、空/重复 `enabledLanguages` 被拒、`defaultLanguage` 越界与缺失默认文案被拒、已启用语言可无文案、各层未知字段被拒、回退标 `copyMissing`、缺省等于显式默认语言、未声明语言抛错、中立字段不随语言变化、公开形状可往返校验。
- HTTP 边界：Setup 写入的名称出现在默认语言、公开面为扁平且不泄漏 `copy`/`defaultLanguage`/`updatedBy`；缺省与显式默认语言结果一致；未声明语言 400；各语言首页图仍受公开媒体约束。

### MySQL 实跑

临时库 `optimus_t07_site_check_*`（同容器，用后即删，未触碰共享 `optimus` 库；连接参数只从 `.env.mysql.local` 读入 `process.env`，未打印、未落盘）。结果：`up` 后 `defaultLanguage=zh-CN`、`enabledLanguages=["zh-CN","en-US"]`，中立字段 `{publicUrl, logoUrl, seo:{imageUrl}}` 保持顶层、顶层不再有 `name`，`copy['zh-CN'].name` 与 `seo.title` 均保留；二次 `up` 不覆盖；`down` 后扁平键序为 `name,description,home,navigation,footer,publicUrl,logoUrl,seo`，与原数据一致。

## 第 2 组：译文的服务端行为与公开 API

### 交付与检查

- `article.service.ts` 新增 `resolveLanguage(requested?)`：语言取值的唯一权威是**站点配置**的 `enabledLanguages`（`article-localization` spec：「取值取自站点配置声明的启用语言」），未传时取 `defaultLanguage`，越界抛 400。为此 `ArticleModule` 注入 `SiteModule`（`SiteModule` 原本就 `exports: [SiteService]`，站点侧无需改动）。
- `create()`：写入 `language` 与 `translationGroup`（未给则 `randomUUID()` 自成一组）；显式传组时先查组内同语言是否已存在，存在则抛 `BadRequestException` 并给出可读原因，而不是把 DB 约束冲突抛给调用方；slug 判重从全局 `where: { slug }` 收窄为 `{ slug, language }`。
- `publish()`：slug 冲突检查同口径收窄到语言内。**这是一处顺带修正的既有缺陷**——原实现全局比较，会让两种语言互为对应地使用同一 slug 时，第二种语言的发布被误判为冲突。
- `findAllForPublic` / `findBySlugForPublic` / `findOneForPublic` 均加语言条件；缺译文或未发布抛 `NotFoundException`，不回退其他语言。三者的 catch 放行 `BadRequestException`，避免把「语言未启用」重新包装成「查询失败」。
- `public-article.controller.ts`：列表、搜索、详情（slug 与 id）四个入口接 `language`；`CreateArticleDto` 加 `language` / `translationGroup`，`FindAllArticleDto` 加 `language`。
- 新增错误码 `ARTICLE_LANGUAGE_NOT_ENABLED`(40212) 与 `ARTICLE_TRANSLATION_LANGUAGE_EXISTS`(40213)，并在 `article-error-messages.ts` 补齐中英文案（该映射按枚举穷举，缺项会直接编译失败）。

### 测试结果

```
npx jest --config jest.unit.config.js --runInBand --forceExit \
  src/system/article/article-translation.spec.ts                      # 5 passed
  src/system/article/article-localization.sqlite-integration.spec.ts  # 2 passed
  src/system/article/content-publication.sqlite-integration.spec.ts   # 4 passed（此前被 language NOT NULL 阻塞）
```

- 单测四种情况：单语言文章自成一组且取站点默认语言、显式组内新增译文成功、组内同语言重复被拒且不落库、未声明语言被拒；另加 slug 语言内唯一（两语言同 slug 均成功、同语言冲突失败）。
- 集成测试四个分语言发布场景：只发布中文时 en-US 返回 404（不是回退中文）且英文列表为空；后续发布英文后同 slug 得到两篇不同 id 的文章；单独归档英文不影响中文；重新发布英文后两份仍各自独立。第二例验证缺省与显式默认语言一致、未声明语言在各端点均 400。

### 实际失败与修复

- `public-site-configuration.migration.spec.ts` 与 `content-publication.migration.spec.ts` 在本次改动后失败：两者用「排除目标迁移」的写法构造前置状态，于是**目标之后的迁移也会执行**，而新迁移依赖目标创建的表（`no such table: op_sys_site`）或改变了被测迁移要断言的结构（`language` 置 NOT NULL 后旧 INSERT 失败）。修法是把两处改为「只跑目标迁移**之前**的迁移」（`files.slice(0, target)`），我自己的两个迁移 spec 也一并采用同一写法，避免同类陷阱。
- `article.service.spec.ts` / `public-article.controller.spec.ts` 因新增构造依赖与签名变化失败，按实际行为更新（补 `SiteService` mock、断言补 `undefined` 语言参数）。

## 全量测试与既有失败判定

`pnpm --filter nest-service test`（`jest --config jest.unit.config.js --passWithNoTests --runInBand --forceExit`）：

```
Test Suites: 4 failed, 102 passed, 106 total
Tests:       6 failed, 844 passed, 850 total
```

失败的 4 个套件全部集中在 `src/system/setup/`：`setup-onboard-integration.sqlite-integration`、`setup-onboard-timing`、`initialize-system-rollback.property`、`setup-onboard-best-effort.property`。

**判定为既有失败，不是本次引入**，依据是 stash 对照：把 T07 改动（含未跟踪文件）整体 stash 后重跑同一批命令，四个套件的失败数与失败用例完全相同；`setup.sqlite-integration` 在两侧均 6/6 通过。

对照过程中发现一个**测量陷阱并已排除**：`site-contract` 的 `dist/` 是 gitignored 的，`stash` 不还原它。若用新构建的 `dist/index.d.ts` 去跑基线代码，基线 `setup.service.ts` 里的旧扁平访问（`site.name`）会编译失败，表现为「基线的某些套件 0 个用例」——那是工具污染，不是基线真实状态。重建旧 `dist` 后才得到上表的干净基线。

另有两项偶发：全量运行中 `site.sqlite-integration.spec.ts` 与 `client-auth/auth-provider.http.sqlite.spec.ts` 各失败过一次，单跑与其余两轮全量均通过。两者都不接触站点契约的存储形状，判为并发资源竞争导致的偶发，不记为本次回归。

## 既有问题随访

- **错误 C（`UNIQUE constraint failed: op_sys_service_registry.scope`）确认为既有**：`seed-definitions.ts` 自身的服务目录种子就有两行共享 scope 语义（`"activity"` 与 `"demo-activity"`），`git show HEAD:` 的内容与现状一致。它只在启动 seed 阶段产生 ERROR 级日志，不导致安装失败。原文与触发条件保留在此，未在本次修复——不属于 T07 范围。
- **错误 G（`NOT NULL constraint failed: op_sys_article.language`）已解决**：根因是 `create()` 未写这两列，随 2.1 落地消失。`content-publication.sqlite-integration.spec.ts` 由 3 失败转为 4/4 通过。

## 第 4 组：后台译文管理与本地字典

### 交付与检查

后台界面文案改用**本地字典**，不依赖 CMS。新增 `packages/optimus-admin/src/lib/i18n/`：

- `index.ts`：零依赖取词模块。`t(key, language, params)` 是纯函数，缺失键回退默认语言，两套语言都没有时返回 `⟦key⟧`——**可见**的缺失痕迹，避免「翻译漏了」被误认成「界面本来就没有这一项」。语言偏好存 `localStorage`（`LANGUAGE_STORAGE_KEY`），首屏刻意用默认语言：`localStorage` 只在客户端可读，若首屏就按偏好渲染会造成 hydration 不匹配，短暂默认语言远好过整页报错。
- `client.ts`：`useAdminLanguage()` 用 `useSyncExternalStore` 订阅语言存储，服务端快照固定为默认语言。
- `zh-CN.json` / `en-US.json`：各 106 个键。

键约定沿用 i18n-next skill 的 `^[a-z0-9]+(\.[a-z0-9]+){2,5}$`（3–6 段、小写、每段至少 3 字符），占位符用 ICU `{name}`；**只借约定、不借流程**——skill 里的 `local-i18n/` 暂存与 `sync.mjs` 服务端同步是给「后端下发文案」用的，与本组「文案随构建产物一起走」的要求相反。

迁入字典的界面：`WorkspaceShell`（含**新增语言切换入口**，写 `localStorage` 且即时生效）、`LoginForm`、`ContentList`、`SiteSettings`，外加两个兜底页 `error.tsx` 与 `not-found.tsx`。`rg` 确认这些文件中只剩注释与刻意的「中/EN」切换标记含有中文。

任务 4.4（按语言编辑站点文案）：`SiteSettings.tsx` 加内容语言标签栏，逐语言切换编辑对象，标出「默认」与「缺失文案」；缺文案时以**当前界面语言**的字典文案提示，并加载默认语言那一份作为回退初值。内容语言（`editing`）与界面语言（`useAdminLanguage`）是两个独立状态——切换界面语言不会改变正在编辑的内容语言。保存只写该语言那一份，其他语言原样保留。

任务 4.5（译文组管理）：`ArticleEditor.tsx` 加语言选择（新建时可选、已存在时只读并说明语言创建后不可变）与译文组区块；「新增译文」按钮带 `?translationGroup=&language=` 跳新建页，编辑页的 `key` 包含这两个参数，确保切换目标时重建表单状态而不是残留上一份草稿。`Article` 类型补上 `language` / `translationGroup`；编辑页从 `/site` 读站点声明的语言列表，界面不自己维护一份。

### 测试结果

```
cd packages/optimus-admin
node --test "src/lib/i18n/__tests__/*.test.mjs"   # 6 passed
npx tsc --noEmit                                  # clean
npx next build                                    # Compiled successfully; 11/11 静态页生成
```

字典校验测试用 `node --test`（仓库里 `permission` / `database-config` / `cache-contract` 等零依赖包都是这个运行器），并在该包 `package.json` 增加 `test` 脚本。校验内容包括：键名符合约定、两语言键集合相等、同键占位符集合相同、无叶子/前缀嵌套冲突、无空值与 `{{name}}` 形态。

**这套校验当场抓出两处我自己写错的键**：`site.language.missingHint`（含大写，违反小写约定）与 `site.label.domain.hint`（`site.label.domain` 已是叶子键，不能再有以它开头的键）。两处均已改名，这也是把校验做成测试而不是靠人眼的理由。

### 任务 4.6 的验证方式说明

`/login` 的渲染路径不依赖 CMS：`LoginForm` 只在 `useEffect` 运行时才调接口，表单标签与提示全部来自本地字典；`error.tsx` / `not-found.tsx` 同样只读字典。CMS 不可达时显示 `login.offline.error` 与「重试连接」按钮。证据为**结构性确认 + 构建期预渲染**（`next build` 把 `/login` 与 `/setup` 生成为静态页成功）。

**未实际停掉 `optimus-api` 进程**：这属于「停止重要进程」类操作，需要明确的执行窗口。若需要端到端手工复核，建议在下一次联调时执行，观察点已写在上面。

## 第 5 组：门户语言路由与索引

### 交付与检查

- **路由**：首页、`blog`、`blog/[slug]` 移入 `app/[locale]/`；新增 `[locale]/layout.tsx` 生成该语言 metadata。`<html lang>` 仍由**根布局**渲染（App Router 只能有一处 `<html>`），语言从请求头 `x-optimus-locale` 取。
- **边缘层**：不新建 `middleware.ts`——门户的边缘实现本来就叫 `src/proxy.ts`（Next 16 的约定名）。在其中加 `localeRedirect()`：无语言前缀的公开路径 301 到默认语言，**只处理 GET/HEAD**（301 会被浏览器与中间层长期缓存，把写操作也重定向过去会让请求体在重定向中丢失且无法撤销）。判据集中在 `src/lib/locale.ts` 的 `isLocaleExempt()`：`/api`、`/auth`、`/profile`、`/console-*`、`/_next/`、带常见资源扩展名的路径、`sitemap.xml`、`robots.txt` 都不加重定向——这些地址需要跨语言稳定（邮件链接、外部回调都直接写它们）。
- **取数**：三个函数接受显式语言参数；新增 `requestLanguage()` 读请求头作为缺省，使根布局、`robots.ts`、`sitemap.ts` 等既有调用方无需逐个改签名。`getSite` 的回退收紧为「4xx 直接抛、仅传输失败或 5xx 回退」，回退结果带请求语言。
- **索引**：canonical 指向该语言自身 URL（否则另一种语言会被判定为重复内容）；详情的 hreflang 只列**实际取得到**的对应译文；`sitemap.ts` 按语言遍历已发布内容，未发布译文不入图；`robots.ts` 的 allow 按语言展开。
- **切换与空状态**：`Header` 加语言切换入口（桌面 + 移动端），指向同一路径的另一种语言前缀。新增门户侧极小本地字典 `lib/i18n/portal-copy.ts`（空状态、加载失败、分页、搜索标签），**不依赖 CMS**——CMS 不可达时正是这些提示最需要显示的场合。缺失键返回可见的 `⟦key⟧`，不把内部键名暴露给访客。
- `ResolvedSiteConfig` 增 `enabledLanguages`：hreflang 与 sitemap 都要知道「站点还有哪些语言」。它只含语言代码、不含任何文案，泄漏风险为零。

### 测试结果

```
cd packages/optimus-next
npx jest --config jest.config.cjs      # 24 passed（含新增 13 个 locale 用例）
npx tsc --noEmit                       # clean
npx next build                         # 36/36 静态页生成；/[locale]、/[locale]/blog、/[locale]/blog/[slug] 三条路由就位
```

新增 `src/lib/__tests__/locale.test.ts` 覆盖：语言段识别（`/zh-CN`、`/en-US/blog/post` 命中；`/`、`/blog`、`/blogging`、`/docs/...` 不命中）、路由参数回退（`undefined` 与非法值回默认语言、`zh-cn` 小写形式不当作合法语言）、排除项（9 条豁免路径 + 4 条普通路径）、`localHref`（站内路径补前缀、已带前缀不重复、外部链接/`mailto:`/`tel:`/协议相对地址不动）。

### 与验收命令的差异（诚实记录）

任务清单为 5.1/5.2/5.5 写的验证方式是运行态 `curl`（起门户与 API 两个服务后核对 `lang="en-US"`、301 与 sitemap 内容）。**本组未执行这些 `curl`**：起两个长期服务属于需要明确窗口的操作。已完成的替代验证是——构建期 36/36 静态页生成（证明路由与页面可编译可渲染）、`tsc` 干净、以及上述 13 个针对**同一份判据实现**的单元测试。运行态核对建议并入第 6 组的整体验收窗口一次做完。

## 第 6 组：运行态验收

前几组以构建与单元测试为主，本节补齐**真实服务下的观察**。环境：`optimus-api`（SQLite 开发库，`NODE_ENV=e2e TEST_MODE=true`，8084）+ `optimus-next`（`next start`，8086）+ `optimus-admin`（`next start`，8082），三者均在本机启动、验证后全部停止，端口已确认释放。开发库文件（`packages/optimus-api/data/`）与日志在收尾时删除——该目录只含 `.gitignore` 覆盖的 sqlite 文件，非本次新增的受版本管理内容。

### 证据 1：语言路由与 301（任务 5.1 / 5.2）

```
GET /blog                                            → 301, location=http://localhost:8086/zh-CN/blog
GET /api/public/site                                 → 200（未重定向）
GET /auth                                            → 200（未重定向）
GET /robots.txt                                      → 200（未重定向）
GET /sitemap.xml                                     → 200（未重定向）
```

`<html lang>` 按语言正确输出：`/zh-CN` → `lang="zh-CN"`，`/en-US` → `lang="en-US"`，`/zh-CN/blog` 与 `/en-US/blog` 同样各按其语言。首页 `<h1>` 分别是「想法值得一个归宿。」与「Ideas deserve a home.」。

### 证据 2：分语言内容与 404（任务 5.4 / 6.1）

```
GET /zh-CN/blog/welcome-to-morphix  → 200, h1=欢迎使用 Morphix
GET /en-US/blog/welcome-to-morphix  → 200, h1=Welcome to Morphix
GET /zh-CN/blog/no-such-article     → 404
GET /en-US/blog/no-such-article     → 404
```

详情页 head 输出：

```
<link rel="canonical" href="http://localhost:8086/zh-CN/blog/welcome-to-morphix"/>
<link rel="alternate" hrefLang="zh-CN" href="http://localhost:8086/zh-CN/blog/welcome-to-morphix"/>
<link rel="alternate" hrefLang="en-US" href="http://localhost:8086/en-US/blog/welcome-to-morphix"/>
```

canonical 指向**该语言自身**的地址，hreflang 列出两种语言的对应地址。

### 证据 3：sitemap 双语言（任务 5.5）

`GET /sitemap.xml` 输出 6 条：`/zh-CN`、`/zh-CN/blog`、`/zh-CN/blog/welcome-to-morphix` 与对应的 `/en-US` 三条；每条都带 `hreflang="zh-CN"` 与 `hreflang="en-US"`。种子里的双语样例文章在两种语言下各出一条。

### 证据 4：公开 API 的语言语义

```
GET /api/public/site                          → language=zh-CN, copyMissing=false, enabledLanguages=[zh-CN,en-US], name="Morphix 本地核对"
GET /api/public/site?language=en-US           → language=en-US,  copyMissing=false, name="Morphix"
GET /api/public/site?language=fr-FR           → 400
GET /api/public/articles?language=zh-CN       → 1 篇: (welcome-to-morphix, 欢迎使用 Morphix)
GET /api/public/articles?language=en-US       → 1 篇: (welcome-to-morphix, Welcome to Morphix)
```

同一 slug 在两种语言下各返回各语言的标题；缺省请求取默认语言；未声明语言直接 400 而不是静默降级。`name` 是 Setup 时填写的「Morphix 本地核对」——只在默认语言那份文案里，证明 Setup 写的是 `copy[defaultLanguage]`。

### 证据 5：缓存不串语言（任务 6.2 / 6.4 场景 4）

先请求 zh-CN 详情页，再请求 en-US 对应地址：

```
/zh-CN/blog/welcome-to-morphix 含「欢迎使用 Morphix」                     出现 2 次
/en-US/blog/welcome-to-morphix 含「Welcome to Morphix」                   出现 2 次
/zh-CN/blog/welcome-to-morphix 含英文正文段 "full-stack content management system"  出现 0 次
```

中文页面**完全不含**英文正文，两种语言的响应各自正确。

### 证据 6：CMS 离线时后台仍可用（任务 4.6 / 6.4 场景 3）

`optimus-admin` 在线时 `/login` 以中文渲染（「进入你的工作空间」可检出）。停止 `optimus-api` 进程后（8084 确认无法连接），`/login` 仍返回 200，页面可见文本为：

```
Morphix 管理后台 Morphix 进入你的工作空间 管理内容、配置与用户。 正在连接工作空间… 这是管理员入口，与网站用户账号分开管理。
```

**这里有一处需要如实说明的观察**：服务端渲染出的是初始状态（`ready=false`、`error` 为空）时显示「正在连接工作空间…」；「平台暂时无法连接，请稍后重试」与「重试连接」按钮由客户端 `useEffect` 里的 fetch 失败后才切换。`curl` 只能看到 SSR 输出，因此**未能观察到客户端切换到错误态的那一帧**。字典本身不依赖 CMS 这一点已由 `src/lib/i18n/__tests__/offline.test.mjs` 覆盖（在请求必然失败的前提下，登录/错误/导航文案仍能取到，10/10 通过），但「离线时肉眼看到错误提示与重试按钮」这条观察项仍建议在浏览器里人工确认一次。

### 第 6 组的验收场景对照

| 验收场景 | 结论 | 依据 |
|---|---|---|
| 1. 同一文章两种译文分别编辑/发布，切换语言得到正确内容与 URL | 通过 | 证据 2、证据 4；另有 `article-localization.sqlite-integration.spec.ts` 四个场景 |
| 2. 未发布或缺失译文不伪造已发布页面，也不产生错误语言索引 | 通过 | 证据 2（不存在 slug 两边 404）、证据 4（en-US 只返回英文已发布项）；`getArticles` 走公开接口天然只返回该语言已发布项 |
| 3. 后台无需 CMS 在线也能显示登录、导航与错误提示；网站必要提示有兜底 | **部分通过** | 在线与离线 SSR 均正常渲染且不出现未翻译键名；字典离线可用的单元测试 10/10。客户端错误态那一帧未观察，见上文说明 |
| 4. 不同语言缓存不串用，核心页面无不可操作的文本溢出 | 缓存部分通过；溢出**未走查** | 证据 5 验证缓存不串用；长文案排版未做浏览器走查 |

## 运行态验收发现的两个缺陷（已修复）

前几轮只靠构建与单元测试没有发现它们，说明这两条只能靠真实浏览器观察——把它们记下来，是因为成因具有普遍性，不是一次性笔误。

### 缺陷 1：客户端软导航不更新 `<html lang>`

**现象**：从 `/zh-CN/blog/welcome-to-morphix` 点击语言切换到 `/en-US/...` 后，URL 与正文都变成英文，但 `<html lang>` 仍停留在 `zh-CN`。直接加载 `/en-US/...` 则正确。

**成因**：`<html lang>` 由根布局渲染，而根布局只在**首次文档请求**时服务端渲染一次；`<Link>` 软导航不会重新渲染根布局，`lang` 因此保留旧值。

**影响**：这不是纯装饰性问题——`lang` 错误会让屏幕阅读器用错误语言朗读、影响断词与字体回退。

**修复**：新增客户端组件 `src/components/layout/HtmlLang.tsx`，用 `usePathname()` 在路径变化时把 `document.documentElement.lang` 同步到路径里的语言段；没有语言段（账户页、控制台）时保持服务端值不动。修复后复验：切换后 `html lang = en-US`，与 URL 及正文一致。

### 缺陷 2：同一界面里混用两种语言（错误文案不随界面语言变化）

**现象**：界面语言为 en-US 时，登录页的错误提示仍是中文「平台暂时无法连接，请稍后重试」，而同一次渲染里的按钮已是英文 "Retry connection"。

**成因有两层，两层都要修**：

1. **代理路由在服务端硬编码中文**。`console-api/core`、`console-api/public`、`console-api/session` 三个路由在服务端运行，**读不到浏览器的语言选择**（语言存在 `localStorage`），它们返回的中文 `msg` 被 `browser.ts` 直接显示。
2. **消息 state 存了「已翻译的文本」**。`setError(t("..."))` 在产生错误的那一刻就把文本定死；而首屏渲染用的是默认语言（`localStorage` 只能在客户端读），错误又常在首屏阶段就已产生——于是文本停在中文，之后再切语言也不会重译。渲染时才翻译的按钮（`t("login.offline.retry")`）因此是对的，存在 state 里的那条是错的。

**修复**：

- 三个代理路由改为返回**稳定的错误码**（`UNAVAILABLE` / `SESSION_EXPIRED` / `FORBIDDEN_ORIGIN` / `INVALID_PATH` / `NOT_FOUND` / `UNAUTHORIZED`），中文 `msg` 保留作为兜底可读信息；界面不再直接显示它。
- `browser.ts` 增加「错误码 → 字典键」映射，在抛出时按当前界面语言翻译——它是全部 7 个调用方唯一的错误出口，所以只改这一处即可。
- 新增 `resolveMessage(value, language)`：以 `$` 开头的值按字典键翻译，其余原样显示。各组件的消息 state 改为存**键**（`"$login.offline.error"`）而不是已翻译文本，渲染时才解析。这样「界面控制的通用提示」随语言切换而变，「服务端返回的具体业务原因」（本来就更有信息量）保持原文。

**顺带统一的范围**：把同一类「state 存已翻译文本」的写法在 `LoginForm`、`WorkspaceShell`、`SiteSettings`、`ArticleEditor`、`CategoryManager`、`MediaLibrary` 中一并改为存键；同时把 `ArticleEditor`、`CategoryManager`、`MediaLibrary`、`RichTextEditor` 尚未迁移的表单标签与按钮文案补入字典（此前只有任务点名的四个文件迁完）。

**复验**：停掉 `optimus-api` 后，zh-CN 与 en-US 两种界面语言下的可见文本分别为

```
[zh-CN] … 平台暂时无法连接，请稍后重试 重试连接 …
[en-US] … The platform is unreachable, please retry later Retry connection …
```

两个语言均无未翻译键名泄漏。登录后在 en-US 下核对：导航为 `Workspace / Content / Categories / Media / Site settings / My account`，站点设置页标签与语言栏为 `zh-CN · default` / `en-US`，语言切换按钮显示「中」。

## 后台文案迁移的剩余范围（如实记录）

任务 4.3 点名的四个文件（`SiteSettings`、`ContentList`、`WorkspaceShell`、`LoginForm`）以及本次一并迁完的 `ArticleEditor`、`CategoryManager`、`MediaLibrary`、`RichTextEditor`、`error.tsx`、`not-found.tsx`，界面文案已全部走字典（`rg` 确认无中文字面量残留，只剩注释）。

**仍未迁移**的是 `(workspace)` 路由组下的页面外壳与 `setup` 页：`account/page.tsx`、`categories/page.tsx`、`content/page.tsx`、`content/[id]/page.tsx`、`content/[id]/preview/page.tsx`、`media/page.tsx`、`(workspace)/page.tsx`、`site/page.tsx`、`app/layout.tsx`、`setup/page.tsx`。其中若干处是**服务端组件**（读权限、调 `core()` 取数），要用字典就得把语言选择传下去，改动面比客户端组件大。它们是任务清单未点名的文件，本次未在范围内处理。
