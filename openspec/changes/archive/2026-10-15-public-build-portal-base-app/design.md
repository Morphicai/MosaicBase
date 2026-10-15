# Design

## Context

公开ArticleSDK/SiteSDK已验证HTTP错误、发布/译文和响应字段；Portal旧public-content却另写fetch。AuthSDK已有服务端请求隔离及浏览器getUser/signOut，不需要由资料页再拼认证或依赖旧业务服务。

## Decisions

1. 应用内platform接线集中Gateway根地址/公开客户端。SSR绝对URL、匿名无Cookie、8秒超时；React cache只在请求内合并相同参数。Axios没有Next持久化fetch缓存；SDK没有完成响应缓存。词条明确TTL0，保留CSR独立TTL。
2. public-content只保留应用语义：列表排序/分页、slug只解码一次、400语言未启用及PublicContentError。实际URL/响应校验归SDK；网络/无效信封/形状错误映射有界502，真实HTTP状态保留，只有详情404为空。
3. SDK站点/文章验证code200与数据形状；不扩大通用HTTP客户端对非平台业务的假设。仓库测试全部采用真实信封，增加真实HTTP伪成功回归。
4. 资料初始SSR使用按请求AuthSDK，客户端刷新/退出复用AuthUI当前client；用户数据不放模块级缓存，失败保留最后已验证资料并有重试。延期业务入口直接移除，不制造兼容分支。
5. 页面/SEO/媒体/文档继续沿用当前路由和样式，固定导航不配置化；独立应用和路由登记的持久化证明在后续单独变更，避免把本次SDK接线称为全部可扩展性完成。

## Risks / Trade-offs

- SSR公开读取改为SDK后不参与Next fetch memo；使用React请求memo而不添加跨请求缓存，验证更新立即可见与并发语言隔离。
- AuthSDK身份摘要不能代替应用资源权限；仍保留服务端profile default-client资源范围，不放宽后端Guard。
- 云认证/真实投递、全站固定文案翻译及Docker候选验收仍按后续范围。
