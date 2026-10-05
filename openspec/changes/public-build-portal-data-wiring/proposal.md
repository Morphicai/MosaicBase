# Proposal

## Why

后端已经具备分语言文章、站点配置和公开站点接口，但现有 C 端没有接上：`@optimus/site-contract` 只在 `package.json` 里声明、源码零引用；`client-sdk` 的文章类型没有 `language` 字段，也没有站点配置客户端；首页统计数字（`10K+ Developers`、`99.9% Service Availability`）与功能卡片全部写死，博客在客户端取数，`/news` 与 `/blog` 两套并行取数同一批数据。这些都与现行规格（服务端渲染、不伪装 404、不展示伪造指标、不依赖 `site-features` 集合、语言与 URL 一致）不符。

用户已决定现有 C 端的视觉与页面**保持不变**，只在其上接数据层。上一版的 C 端实现被否决，不取用。

## What Changes

- **后端公开文章接口**：列表项与详情返回 `language`，详情额外返回该文章在其他语言下已发布的译文（`language` + `slug`），使 hreflang 与语言切换能指向真实存在的译文。纯加性，不改既有字段。
- `client-sdk`：文章类型与列表查询支持 `language`，新增站点配置客户端（`SiteSDK`），调用方能按语言取站点配置与文章。
- C 端首页的 Hero、导航、页脚、元信息改由站点配置驱动；原写死的功能卡片内容作为默认站点配置，视觉结构不变。
- 首页统计区（写死的客户数、开发者数、可用性）移除，不新增承载它的配置字段；`StatsSection` 组件保留以备日后有可信数据来源时复用。
- 博客列表与详情改为服务端渲染，详情仅按 slug 读取，未找到或撤下返回真实 404，服务故障不伪装成不存在。
- 公开页面按语言前缀路由（`/{language}/…`），`<html lang>`、canonical、hreflang 与 URL 语言一致；缺失译文返回 404；无前缀的公开路径 301 到默认语言。
- sitemap、robots 按启用语言展开，只列真实已发布内容。
- 收敛 `/news` 与 `/blog` 两套取数：保留 `/blog`，移除 `/news` 路由与仅为它存在的取数层。
- 站点配置的首页展示条目增加可选的图标字段，使原有功能卡片的图标能由配置表达（`site-contract` 契约变更）。

- C 端用户可见的 "Optimus" 统一为产品显示名（**名称待定**，见 D-01；须与 AI 产品 `MorphixAI` 区分）；内部标识（`@optimus/*` 包名、`x-optimus-*` 头、`OPTIMUS_*` 变量）不改。

不在范围内：营销静态页（`/products`、`/use-cases`、`/pricing`、`/docs/*`）不翻译、不加语言前缀，保持原样（但其中的品牌名随上一条更新）；后台界面；对象存储。

## Capabilities

### New Capabilities

无。目标行为大多已写在现行规格里，本变更主要让现有 C 端满足它们。

### Modified Capabilities

- `article-localization`: 公开文章响应携带语言与已发布译文。
- `portal-content-rendering`: 新增语言化 URL 与默认语言入口的要求；明确全新安装的首页不含未经运营者提供的统计数字。
- `site-configuration`: 首页展示条目可携带受限的图标标识。
- `client-sdk`: 文章查询与返回支持语言；新增站点配置客户端的要求。

## Impact

- `packages/client-sdk`：`ArticleSDK` 类型、新增 `SiteSDK` 并挂入 `createOptimusClient`、`package.json` 的 `site-contract` 依赖已在位。
- `packages/site-contract`：`home.highlights` 项增加可选 `icon`，默认站点配置的默认文案与图标。
- `packages/optimus-next`：`app/layout.tsx`、`app/page.tsx`、`app/blog/*`、`components/layout/{Header,Footer}`、`app/sitemap.ts`、`app/robots.ts`、`src/proxy.ts`；删除 `app/news/*` 与 `services/ApiService.ts` 中仅服务它的部分（先确认无其他调用方）。
- `packages/optimus-api`：公开文章接口新增 `language` 与 `translations`（加性）；默认站点配置随契约变更。
- 不涉及数据库迁移（站点配置是 JSON 单列，新增的是可选字段）。
