# Design

## Context

旧 site_name/SEO/document 配置、dynamic-content 与 site-features 并存。首页使用虚构开发者数等指标，博客 useEffect 请求不能提供初始 HTML 和正确 404。

## Decisions

- 单站点设置存一份独立记录，框架无关契约验证全部公开字段；元数据/操作者不进入公开响应。管理复用 platform:document:read/write。
- Core GET/PUT /site 受保护，GET /public/site 匿名；秘密/任意未知字段不属于契约。Setup 写入当前模型，不读取旧站点字段。
- 清理明确被替代的内置模板文案及其文档权限；保留用户创建的普通文档、文章、媒体、身份与账号。
- Portal RSC 使用同一公开 API、no-store、请求内 React cache；内容变更/撤下及配置刷新立即生效，满足 60 秒门限。故障不把文章假装不存在，首页可使用安全默认配置并说明内容暂不可用。
- 博客以 /blog/[slug] 为唯一网站详情入口，metadata 先核对资源，禁用流式 metadata，验证实际 HTTP 404。公开 sitemap 仅主页、博客和已发布文章，不包含测试/认证/私人页面。
- Header/Footer 接收服务器返回的公开配置，保留独立 AuthProvider 会话边界。去除虚构指标，使用共同字体/色彩和文章真实数据。
- 站点引用图片加入媒体删除保护；配置 UI 使用公共媒体选择及清晰的保存/失败反馈。

## Risks

- 无缓存增加读请求：首版以可验证的立即一致为目标，请求内去重，不增加发布事件系统。
- 元数据阻塞可能增加 TTFB：真实 404 与原始 HTML 可核验，后续再衡量缓存与流式收益。
- 清理内置模板需准确范围：只识别预定义 builtin keys/对应权限；不清理普通用户文档。
- SDK/网站路由变动同步所有仓库消费者，无旧 ID 回退或字段别名。
