# T06：站点配置与官网博客

> 本文只定义该项的要求与验收标准，不包含实施步骤。所属版本与整体要求见 [首个 Public Build 需求](../../PUBLIC_BUILD_REQUIREMENTS.md)。

## 1. 需求目标

运营者通过后台维护官网内容与站点配置，官网和博客以服务端 HTML 展示已发布内容并在更新后正确生效。

- 覆盖需求：PB-01 的展示、PB-05、PB-06、PB-11 的公开字段、PB-15。
- 验收场景：A-02 的 SSR 部分、A-03 的刷新部分、A-04、A-10 的网站部分。
- OpenSpec：`public-build-site-config-portal`，执行与归档入口见总进度表。

## 2. 依赖与启动条件

[T03 品牌与设计组件](03-brand-design-system.md)、[T05 内容与媒体发布](05-content-media-publishing.md)

依赖表示满足本项验收所需的前置要求；前置条件未满足时，不宣称本项要求已满足。

## 3. 验收标准

1. 更新公开URL、Logo、按语言名称/描述/SEO及语言配置后，前台按确认时限生效；页头导航固定，个性化首页/页脚内容不进入通用配置。
2. 原始 HTML 包含已发布正文和 SEO 信息；文章不存在或撤下返回正确状态。
3. 匿名配置响应无秘密；草稿和后台/预览/开发页面不出现在公开内容索引。
4. 新站点无需补建私有开发集合即可打开官网；移动端与错误状态可用。

## 4. 不包含

不交付任意页面搭建器、完整搜索引擎或更多商业模板；语言路由和译文索引由 T07 补齐。

## 5. 现有实现与说明

- [博客页](<../../../packages/zone-content/src/app/(site)/[locale]/blog/page.tsx>)（服务端渲染，带语言前缀；2026-10-06 接线完成）。
- [当前 sitemap](../../../packages/default-site/src/app/sitemap.ts)。
- [现有内容 SDK](../../../packages/client-sdk/README.md)。
