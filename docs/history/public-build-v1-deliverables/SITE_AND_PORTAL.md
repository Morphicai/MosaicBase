# 站点设置与官网博客（v1 交付，已废弃）

> **状态：已被替代，仅作历史记录。** 本文描述的站点设置页依赖 `optimus-admin`
> （不在基线），博客取数依赖 `[locale]/` 语言路由（也不在基线）。
> 数据层（`op_sys_site`、`system/site`、`@optimus/site-contract`）仍在。
>
> 仍然有效的需求是 [PB-05、PB-06](../../PUBLIC_BUILD_REQUIREMENTS.md) 与
> [T06 需求说明](../../public-build/tasks/06-site-config-portal.md)；
> 数据层现状与 C 端缺口见 [现状总览](../../public-build/CURRENT_STATE.md) §3。
> 自 `docs/public-build/` 移入；旧路径不再保留：SITE_AND_PORTAL.md`。

首版是单站点官网/博客模板，设置由 `op_sys_site` 的 `main` 记录维护，与身份域、Realm 和供应商凭据独立。公开字段定义与校验复用框架无关的 `@optimus/site-contract`。

## 后台配置

“站点设置”需要 `platform:document:read`；保存需要 `platform:document:write`。可维护名称、描述、公开站点 URL、Logo、首页标题/说明/图片/按钮/展示条目、导航、页脚以及首页 SEO/分享图片。

- 公开 URL 是完整 HTTP(S) origin，不含路径、查询、用户名或密码，用于 canonical、分享 URL、robots 和 sitemap。
- 输入内容全部面向公开展示，不填写密钥或私人信息；未知字段与危险 URL 被拒绝。
- 从媒体库选择的站点图片必须登记为 public；站点仍引用的图片删除返回 409。
- 保存失败保留输入；保存成功后下次前台请求生效。
- 普通编辑者的内容权限不自动包含站点设置权限。

## API 与 SDK

| 入口 | 行为 |
| --- | --- |
| `GET /api/site` | 后台配置读取权限，返回当前公开配置 |
| `PUT /api/site` | 后台配置写权限，完整替换已验证配置 |
| `GET /api/public/site` | 匿名读取公开字段，不包含操作者/更新时间或秘密 |
| `client.site.getConfig()` | 现有 `@optimus/client-sdk` 的站点公开读取能力 |

Portal 的 Server Components 通过固定 Gateway 读取相同公开 API，不转发私人 Cookie 或 Authorization 到公开内容读取。认证仍由独立 Auth SDK/UI 和原会话边界负责。

## 内容与索引

- 官网和博客初始 HTML 包含真实配置、已发布正文与图片；不靠 useEffect 请求补正文。
- 文章网站入口为 `/blog/[slug]`，不以数字 ID 或旧路径回退。公开 API 的按 ID 查询仍用于业务/自动化调用。
- `metadata`、JSON-LD、robots 与 sitemap 使用当前公开 URL。metadata 在响应开始前等待文章存在性检查，未发布、撤下、不存在均返回真实 HTTP 404。
- sitemap 仅列主页、博客及当前已发布文章。草稿、预览、认证/个人页、后台和开发页面不进入列表。
- 内容/设置请求使用 `no-store`，同一次 RSC 请求用 React cache 去重；更新在下次请求生效，符合 60 秒门限。首版没有额外发布事件总线或跨请求内容缓存。
- 空内容有空状态；内容服务故障时首页保持安全默认模板并说明内容暂不可用，文章/索引请求返回错误，不把故障当成 404。

默认官网不再请求 dynamic-content/site-features 开发集合，也不展示虚构客户/使用量。通用集合 SDK 仍用于用户自行创建的集合；旧商业占位页面和开发示例在生产环境返回 404。原始静态 robots 文件及旧 Tailwind 配置已删除，以当前动态路由和共享设计变量为准。

## 安装与数据

Setup 把用户输入的站点名称/描述写入当前 Site Config。Docker 的 `SITE_PUBLIC_URL` 同时接到 Core 和 Portal；运行时配置可从后台更新。

统一 TypeORM 迁移 `PublicSiteConfiguration1791160000000` 只清理明确命中的旧内置站点模板文案及其文档权限，保留普通用户文档、文章、媒体、账号和身份模型，不读取旧模板回填新配置。普通文档/文档权限不再作为默认站点初始化数据；平面种子为 10 表 86 行，账号、Auth 关系与用户自己的 Site Config 在同一 Setup 事务另行写入。

## 复验

```sh
CMS_ADMIN_BROWSER_STATE=.dev/public-build/admin-root-state.json \
mx-env run --no-global -f .env.docker-e2e.local -- \
node scripts/public-build-site-check.mjs
```

使用真实后台登录导出的私有 storageState，在自己的本地实例通过 UI 配置，现有 CLI 发布/保存/撤下，再检查原始 HTML、无 JavaScript 读取、metadata、索引、权限、保存失败与宽度。该脚本创建验收文章并保留记录，不连接外部供应商。

框架行为参考 [Next metadata](https://nextjs.org/docs/app/api-reference/functions/generate-metadata)、[阻塞 metadata 的配置](https://nextjs.org/docs/app/api-reference/config/next-config-js/htmlLimitedBots)和 [notFound](https://nextjs.org/docs/app/api-reference/functions/not-found)。语言路由与译文独立发布由 T07 交付。
