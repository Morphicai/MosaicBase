# @mosaic-base/zone-content

`zone-content` 是可选的 C 端博客。它通过现有公开 SDK 读取指定分类已发布的文章；在 Mosaic Admin 编辑与发布。标准安装不会启动它，也不改变自定义博客的注册。

1. 启动基座并完成 Setup。在后台创建或选一个已有叶子文章分类，在 Compose 环境填入 `MOSAIC_CONTENT_BLOG_CATEGORY`。
2. 启动博客叠加：`docker compose -f docker-compose.cms.yml -f docker-compose.content.yml up -d --build`。如果已有制品，设置 `MOSAIC_CONTENT_BLOG_IMAGE`，用 `--no-build` 启动。
3. 使用已有内容/服务管理权限，将 Admin API Token 注入 `MOSAIC_CONTENT_ADMIN_TOKEN`。运行镜像内的安装命令，不需要宿主机安装 Node 或仓库依赖：

   ```sh
   printf '%s' "$MOSAIC_CONTENT_ADMIN_TOKEN" | docker compose -f docker-compose.cms.yml -f docker-compose.content.yml exec -T zone-content node content-blog.mjs install --token-stdin
   ```

   命令确认实例和 Browser MF 制品就绪后，发现并审批 Blog V2 声明。默认启用 `/blog/*` 和显式资源 `/content-static/*`，沿用已核实的目录 ID、选配栏目和人工停用状态。Portal 会在下一次刷新路由目录后采用登记，默认缓存最长 60 秒。需要历史前缀或预览时，将 `install` 换成 `compat`。

同一命令可用 `status` 查看接线、`disable` 撤下博客与兼容页面、`enable` 恢复。重跑 `install` 保留人工停用。停用不会删除文章、媒体、身份或资产。启用后访问 `/blog` 与 `/blog/:id`，同址切语言。兼容页面按 URL 语言读取原 slug，历史无语言非数字 slug 会跳到稳定 ID；历史数字 slug 需使用显式语言地址。

### 独立域与已有站点升级

- 主站已有业务占用 `/blog` 时，为安装命令设置 `MOSAIC_CONTENT_BLOG_PATH_MODE=internal`。在容器运行安装命令时，可用 `docker compose exec -e MOSAIC_CONTENT_BLOG_PATH_MODE=internal` 传入该设置。首次独立安装的入口名为 `mosaic-blog`，管理员可通过 `MOSAIC_CONTENT_BLOG_ENTRY_NAME` 指定其他未占用名称。既有批准名称保持不变。
- 在「服务管理 → 域名映射」将域的根页面绑定到批准的 Blog 入口，再挂载显式资源到 `/content-static`。资源使用声明生成的目标前缀。在 HTTPS 域需要登录时，由管理员登记该域的站点身份，读者会经主站认证返回原文章。
- 对已经发布的无身份域，迁移在同一事务中更新入口及其域挂载。若域已登记站点身份或依赖相关协议委托，先记录域配置，由有权管理员处理登记或委托，再执行迁移并核对新绑定。目录审批不会重新授予登录信任。停用后恢复页面时，有站点身份的域也需要复核并重新登记身份。
- 将 `MOSAIC_CONTENT_BLOG_PATH_MODE` 改为 `declared` 可恢复主站路径。恢复前先核对路径归属。原路径已交给其他业务时，审批失败并保留当前独立域。重复执行安装不新增菜单或入口。

需要完整内容入口时，将安装命令的 `install` 换成 `sections`。它会为同一个 `zone-content` 登记 `/blog/*`、`/news/*`、`/announcements/*`、`/article/*`，保留已有登记的启停状态。`disable` 和 `enable` 也作用于已登记的这些入口。新闻和公告分别用 `MOSAIC_CONTENT_NEWS_CATEGORY`、`MOSAIC_CONTENT_ANNOUNCEMENTS_CATEGORY` 绑定后台分类代码；未绑定的栏目显示空态。`MOSAIC_CONTENT_ARTICLE_CATEGORIES` 可用逗号分隔列出目录分类代码，省略时使用博客、新闻和公告配置的分类。

`/article` 列出选定范围内有已发布文章的分类；`/article/:categoryId` 展示分类直属文章，`/article/content/:id` 展示文章详情。页面和切换语言仍仅读取已发布内容。外部宿主通过 Multi-Zone 使用这些入口时，要转发自己启用的前缀及共用的静态、媒体和语言资源。

## 在后台维护栏目

博客默认使用封面卡片，新闻使用带摘要的时间列表，公告使用紧凑列表。无封面文章使用栏目图形；公开详情和固定版本预览共用正文样式。

公开栏目和详情通过 `@mosaic-base/site-kit/ui` 的 `SiteLayout` 复用首页的页头、页脚和语言菜单，使用同一份主题。全局入口读取已启用的服务目录，栏目面包屑留在正文区。切换语言时在当前网址更新页头、内容和页脚。读取失败会保留当前页面并提供重试。主域登录弹窗随 `mosaic.auth` 能力启用，授权预览保留独立的阅读布局。

Setup 会初始化 `portal` 中英文菜单和界面词条，以及六个可编辑的双语分类。启用其他站点语言后，在「翻译」补界面词条，在「文章分类」补同一分类的名称和描述。前台使用访客语言，并按站点默认语言和英语回退。栏目标题和简介仍可在发布的元数据组中定制。

在 **内容管理 → 元数据** 新建一个共享、公开的元数据组，例如 `site.publications`，并将其 key 配给 `MOSAIC_CONTENT_SECTIONS_GROUP`。组中只放公开展示设置。需要定制哪个字段就添加哪个字段，并开启该字段的公开权限：

| 字段 | 类型 | 示例 |
| --- | --- | --- |
| `blogTitle`、`newsTitle`、`announcementsTitle`、`articleTitle` | 文本，可开启多语言 | 产品动态 |
| `blogDescription`、`newsDescription`、`announcementsDescription`、`articleDescription` | 文本，可开启多语言 | 查看近期版本和更新 |
| `blogCategory`、`newsCategory`、`announcementsCategory` | 共享文本，填写后台现有分类代码 | `product` |
| `blogLayout`、`newsLayout`、`announcementsLayout`、`articleLayout` | 共享单选，选项为 `cards`、`list`、`compact` | `list` |
| `articleCategories` | 共享文本列表，最多 24 项 | `blog`、`product`、`announcements` |

保存草稿不会影响公开页面；发布后下次读取生效，无需重建。未配置的字段使用部署配置和默认样式。栏目路由的启停仍在服务目录管理。目录当前只显示配置名单中已有公开文章的分类，分类使用公开文章中的名称、描述与图标，自定义图标未识别时使用通用文件夹。

若 `status` 提示 `legacy-docs-attached`，继续用原镜像和接线。先按[官网移交说明](../../examples/mosaic-official-docs/README.md)验证独立官网并显式移交 `/docs/*`，再核对原 Content 的路由归属并更新登记。不要同时套用新旧 overlay。回退时撤掉新博客行，再恢复旧镜像与保存的登记配置。

## 路由与配置

| 用途 | 路径 | 何时登记 |
| --- | --- | --- |
| 博客列表、详情 | `/blog`、`/blog/:id` | 安装 |
| 新闻、公告 | `/news`、`/news/:id`、`/announcements`、`/announcements/:id` | `sections` |
| 分类目录、分类页、通用文章详情 | `/article`、`/article/:categoryId`、`/article/content/:id` | `sections` |
| Content 自有 Next 静态资源 | `/content-static/_next/static/*` | 安装；停用博客后仍可用 |
| 平台 Browser MF | `/mf/<digest>/*` | 由 Portal 提供；不受博客启停影响 |
| 旧语言地址、授权草稿预览 | `/:locale/blog/*`、`/:locale/preview/*` | 显式运行 `compat` |

应用身份是 `zone-content`，与公开路由分开登记。安装器只管理自己拥有的路由。
配置 `MOSAIC_API_URL`、`MOSAIC_CONTENT_BLOG_CATEGORY`，将 `MOSAIC_APP_ID` 和
`MOSAIC_SERVICE_KEY` 设为 `zone-content`，并用 `MOSAIC_SERVICE_IDENTITY_SECRET_FILE`
提供该应用的专用身份文件。平台 Browser MF 走 Portal 的 `/mf/<digest>/`，Node MF 走 Core 私网。
生产环境使用 `MOSAIC_INTERNAL_CALL_SECRET` 在服务端读取导航目录，标准 Compose 叠加已传入该配置。

## 开发与验证

先构建共享 SDK 和浏览器/Node MF，并为博客配置拥有 `shell-config:read` 的专用身份。日常开发和镜像构建都使用同一组博客路由。

```sh
pnpm --filter @mosaic-base/zone-content dev     # 8108；经 Portal 体验
pnpm --filter @mosaic-base/zone-content build   # 构建并验证路由清单
MOSAIC_ZONE_CONTENT_ARTIFACT=.next node scripts/mf-registry-acceptance.mjs
```

文档与营销页面由 [Mosaic 官网](https://github.com/Morphicai/mosaic-site) 维护。
旧的文档、活动与演示页面需继续访问时，使用已保留的旧镜像，参见[兼容说明](../../examples/zone-businesses/README.md)。
