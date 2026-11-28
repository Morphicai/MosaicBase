# @mosaic-base/zone-content

`zone-content` 是可选的 C 端博客。它通过现有公开 SDK 读取指定分类已发布的文章；在 Mosaic Admin 编辑与发布。标准安装不会启动它，也不改变自定义博客的注册。

1. 启动基座并完成 Setup。在后台创建或选一个已有叶子文章分类，在 Compose 环境填入 `MOSAIC_CONTENT_BLOG_CATEGORY`。
2. 启动博客叠加：`docker compose -f docker-compose.cms.yml -f docker-compose.content.yml up -d --build`。如果已有制品，设置 `MOSAIC_CONTENT_BLOG_IMAGE`，用 `--no-build` 启动。
3. 使用已有内容/服务管理权限，将 Admin API Token 注入 `MOSAIC_CONTENT_ADMIN_TOKEN`。运行镜像内的安装命令，不需要宿主机安装 Node 或仓库依赖：

   ```sh
   printf '%s' "$MOSAIC_CONTENT_ADMIN_TOKEN" | docker compose -f docker-compose.cms.yml -f docker-compose.content.yml exec -T zone-content node content-blog.mjs install --token-stdin
   ```

   命令确认应用实例和全局注册表的 Browser 制品就绪后才登记 `/blog/*`。Portal 会在下一次刷新路由目录后采用登记，默认缓存最长 60 秒。需要历史前缀或预览时，将 `install` 换成 `compat`。

同一命令可用 `status` 查看接线、`disable` 撤下博客与兼容页面、`enable` 恢复。重跑 `install` 保留人工停用。停用不会删除文章、媒体、身份或资产。启用后访问 `/blog` 与 `/blog/:id`，同址切语言。兼容页面按 URL 语言读取原 slug，历史无语言非数字 slug 会跳到稳定 ID；历史数字 slug 需使用显式语言地址。

若 `status` 提示 `legacy-docs-attached`，继续用原镜像和接线。先按[官网移交说明](../../examples/mosaic-official-docs/README.md)验证独立官网并显式移交 `/docs/*`，再核对原 Content 的路由归属并更新登记。不要同时套用新旧 overlay。回退时撤掉新博客行，再恢复旧镜像与保存的登记配置。

## 路由与配置

| 用途 | 路径 | 何时登记 |
| --- | --- | --- |
| 博客列表、详情 | `/blog`、`/blog/:id` | 安装 |
| Content 自有 Next 静态资源 | `/content-static/_next/static/*` | 安装；停用博客后仍可用 |
| 平台 Browser MF | `/mf/<digest>/*` | 由 Portal 提供；不受博客启停影响 |
| 旧语言地址、授权草稿预览 | `/:locale/blog/*`、`/:locale/preview/*` | 显式运行 `compat` |

应用身份是 `zone-content`，与公开路由分开登记。安装器只管理自己拥有的路由。
配置 `MOSAIC_API_URL`、`MOSAIC_CONTENT_BLOG_CATEGORY`，将 `MOSAIC_APP_ID` 和
`MOSAIC_SERVICE_KEY` 设为 `zone-content`，并用 `MOSAIC_SERVICE_IDENTITY_SECRET_FILE`
提供该应用的专用身份文件。平台 Browser MF 走 Portal 的 `/mf/<digest>/`，Node MF 走 Core 私网。

## 开发与验证

先构建共享 SDK 和浏览器/Node MF，并为博客配置拥有 `shell-config:read` 的专用身份。日常开发和镜像构建都使用同一组博客路由。

```sh
pnpm --filter @mosaic-base/zone-content dev     # 8108；经 Portal 体验
pnpm --filter @mosaic-base/zone-content build   # 构建并验证路由清单
MOSAIC_ZONE_CONTENT_ARTIFACT=.next node scripts/mf-registry-acceptance.mjs
```

文档与营销页面由 [Mosaic 官网](https://github.com/Morphicai/mosaic-site) 维护。
旧的文档、活动与演示页面需继续访问时，使用已保留的旧镜像，参见[兼容说明](../../examples/zone-businesses/README.md)。
