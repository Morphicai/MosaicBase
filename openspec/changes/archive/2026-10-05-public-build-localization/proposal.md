# Proposal

## Why

T06 已让官网、博客与站点配置可运行，但内容与界面都只有一种语言：`op_sys_article` / `op_sys_article_version` 没有语言列、译文关联和分语言发布字段，`op_sys_site` 只有一行扁平 `SiteConfig`，`optimus-next` 的路由、sitemap 与 canonical 也都是单语言，`optimus-admin` 的界面文案全部硬编码为中文。结果是编辑者无法维护两种译文并分别发布，访问者无法切换语言，搜索引擎看到的语言与页面实际语言不一致（PB-07、PB-05 的语言索引、PB-02 的多语言可用性、PB-15）。

同时必须解决一个语义冲突：仓库已有的 `i18n-management` / `i18n-public-read` 把翻译存进 CMS 数据库（`op_sys_i18n_entry`，namespace + key + `translations` json，配 AI 补全与公开读接口），而本任务的要求是**后台界面使用仓库内本地字典，不把后台静态 UI 文案存到 CMS**。两者对象不同：前者服务业务方在运行时下发的可运营文案，后者服务管理后台自身的界面文案。本变更不修改这两个已有能力，也不与其争夺"唯一的翻译入口"；边界见下。

## What Changes

- **文章语言与译文关联**：`op_sys_article` 增加语言与译文组，同一逻辑文章的不同译文各自独立成篇、共享译文组标识；每篇译文有各自的语言、slug、发布状态与发布版本。译文缺失或不唯一时按明确规则拒绝，不静默合并。
- **分语言发布与 slug 规则**：slug 在「同一语言内唯一」，不同语言的同一逻辑文章允许各自 slug；某语言的译文未发布时，该语言下不生成页面、不写入索引，且不借用另一种语言的内容顶替。
- **公开读接口按语言分流**：公开列表/详情/搜索接受语言参数，只返回该语言已发布的内容；缺失译文时返回 404 而不是回退到另一种语言的正文（短文案类的回退规则只作用于界面文案，不作用于文章正文）。
- **站点配置支持多语言**：站点配置新增默认语言与启用语言声明，网站可运营文案（站点身份、首页、导航、页脚、SEO）按语言保存与读取；配置契约拒绝未声明的语言。
- **后台本地字典与语言切换**：`optimus-admin` 引入仓库内 JSON 字典、语言切换与 `t()` 取词，界面文案（含登录、导航、空状态、错误提示）从硬编码迁移到字典；**字典不进 CMS**，因此 CMS 不可用时登录页、导航与错误提示照常显示。
- **网站语言路由与索引**：`optimus-next` 的语言化 URL、语言切换入口、日期格式、`<html lang>`、canonical、hreflang 与 sitemap 互相一致；sitemap 只列真实可访问的语言页面。按语言区分缓存，语言之间不串用。
- **首版文案**：为已确认的中文与英文提供实际文案，并覆盖长文本、缺失译文与 CMS 请求失败三种情形。
- **BREAKING**：公开文章接口与站点配置契约新增语言维度；调用方（`optimus-next`、`client-sdk`、`optimus-admin`）同步更新，不保留无语言的旧调用形式。项目尚未上线，按迭代期接口规则处理。

## Capabilities

### New Capabilities

- `article-localization`: 文章的译文组与语言归属模型、分语言 slug 唯一性、缺失/重复译文规则，以及各译文独立的发布状态与公开可见性判定。
- `admin-local-dictionary`: 管理后台的仓库内 JSON 字典、语言选择与持久化、`t()` 取词与占位符约定，以及 CMS 不可用时界面文案的本地兜底。

### Modified Capabilities

- `content-publication`: 发布、撤下与版本可见性判定增加语言维度——各语言译文独立发布/撤下，未发布译文不得影响其他语言的已发布页面。
- `site-configuration`: 站点配置增加默认语言与启用语言，并把可运营文案按语言保存与校验；公开接口按语言返回对应文案。
- `portal-content-rendering`: 语言化 URL、语言切换、日期格式、`<html lang>`、canonical 与 hreflang、按语言的 sitemap 与缓存隔离，以及缺失译文的 404 语义。

## Impact

- **数据模型与迁移**：`op_sys_article`（语言、译文组）、`op_sys_article_version`（发布位置的语言语义）、`op_sys_site`（按语言的站点文案与语言声明）。需新增可移植 `MigrationInterface` 迁移，并在 SQLite 与 MySQL 两种连接上验证。
- **`packages/optimus-api`**：`article` 模块的实体、DTO、校验与发布服务；`article-version` 实体；`site` 的实体、服务与 DTO；`public-article.controller` 与公开站点接口的语言参数；slug 唯一性校验的作用域。
- **`packages/site-contract`**：`SiteConfig` 增加默认/启用语言与按语言文案后的校验与默认值（严格拒绝未知字段的既有行为保持）。
- **`packages/optimus-next`**：语言路由与切换、`public-content.ts` 取数按语言、`sitemap.ts` 语言化、canonical/hreflang/`<html lang>`、日期格式化、缓存键。
- **`packages/optimus-admin`**：本地字典文件与字典加载、语言切换与持久化、各组件文案迁移。
- **不修改**：`i18n-management` 与 `i18n-public-read` 的既有 requirement（运行时下发文案的 CMS 通道独立存在，不在本变更内合并或替换）。
- **不引入**：AI 自动翻译、第三种语言、地域分区、按语言的多租户账号策略；动态供应商表单继续遵守已有适配器边界。
