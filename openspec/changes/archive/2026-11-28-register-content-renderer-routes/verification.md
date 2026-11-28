# 路由登记验收

2026-11-28 使用生产 zone-content 镜像，在隔离 Compose 空库完成 Setup、分类创建和文章发布。验证新闻、公告、分类目录与通用详情 SSR；原地址 JSON 走相同查询，客户端伪造的内部路由头不能改写所查询文章。冲突不会覆盖现有路由，重复登记不会产生重复项。基础博客、容器重建和外部 PostgreSQL 检查一同通过。

在本地体验环境仅更换 zone-content 容器，保留 Core、Portal、后台和数据库容器。Portal 路由表显示四条启用路由；/blog、/news、/announcements、/article、/article/1 和 /article/content/1 返回 200，并包含预期标题。公告使用现有 announcements 分类，新闻未绑定分类，显示空态。

复跑：node scripts/payload-content-compose-acceptance.mjs --blog --sections。环境本地记录位于 .dev/mosaic-content-routes.Rf3kh6cg/。
