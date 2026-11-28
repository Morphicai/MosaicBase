# Design

## Context

原有 zone-content 镜像包含博客列表、详情、可选旧链接与预览。Portal 根据服务目录分发，没有为内容应用保留硬编码路由。

## Decisions

- 在同一 zone 上登记 /blog、/news、/announcements 和 /article；沿用现有安装前检查、已有登记验证和启停。常规 install 仍只安装博客，sections 显式启用新增入口。
- 新闻和公告分别读取部署者配置的现有分类，未绑定分类时展示空态。文章目录只枚举明确选定的分类，默认使用这三个栏目已配置的分类；分类名称来自已发布的公开文章。首版目录只显示已有发布文章的分类。
- 通过已有 Shell 公开能力读取内容，服务端渲染和原地址 JSON 响应共享读取逻辑。文章页复用当前数字 ID 和已发布译文，不改现有链接；全语言统一公开标识以及运营界面另行设计。
- /article/:categoryId 只显示对应分类直属文章。/article/content/:id 仅显示所选分类范围内的已发布文章。

## Verification

使用空库 Compose 和升级的可选内容镜像，检验路由冲突、重复登记、HTML 和 JSON、已发布范围，然后应用到本地体验站验证。
