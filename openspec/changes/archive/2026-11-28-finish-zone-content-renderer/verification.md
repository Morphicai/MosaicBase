# 内容应用验收

2026-11-28 在隔离生产 Compose 中完成空库建站、发布、路由冲突、重复安装和分类范围验收。运营元数据的草稿不会改变新闻；发布后栏目标题、简介、来源和版式同时切换，目录范围也应用到文章详情。Edge 验证桌面卡片有无封面、移动端同址切换中英文、刷新保留和无横向溢出。重建容器后的数据库和媒体读取通过。

本地体验站只更换 zone-content 容器，其他容器和卷原样保留。共享公开元数据组 site.publications 绑定现有分类；新闻和公告各发布一篇双语体验内容。Edge 实测四个首页及新闻详情，窄屏深色主题下切换中文不刷新，重新加载仍显示中文。

复跑：MOSAIC_CONTENT_SECTIONS_BROWSER_OUTPUT 指向已有本地输出目录，执行 node scripts/payload-content-compose-acceptance.mjs --blog --sections。运行记录和截图位于本机 .dev/mosaic-publications.w6vr8jto/。
