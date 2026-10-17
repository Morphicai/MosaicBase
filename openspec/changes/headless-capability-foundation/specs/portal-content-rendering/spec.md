# Reference site rendering and composition delta

## MODIFIED Requirements

### Requirement: 参考应用通过基座契约消费能力
现有官网/博客/文档 SHALL 迁为独立Mosaic Shell上的参考应用，通过当前应用配置中的MF SDK读取站点、已发布文章和动态词条，默认MF实现复用当前领域SDK。Portal SHALL 仅承担服务端接入。参考组合 SHALL 保留首页/博客/文档、语言/SEO、媒体与认证。公开SSR读取 SHALL 不携带用户身份且不跨请求缓存已完成内容；SSR SHALL 传递本次安全browser配置，开发者保证分端接口兼容。资料页 SHALL 使用选定MF Auth SDK读取和退出，不请求延期业务或展示不可达入口。

#### Scenario: 公开内容更新
- **WHEN** 后台发布新版本后访客刷新参考应用
- **THEN** 默认SDK能力读取当前版本，原始HTML与SEO更新，草稿与私有媒体保持隔离

#### Scenario: 资料与延期业务隔离
- **WHEN** 用户登录并进入资料页、重新读取或退出
- **THEN** 仅调用当前认证能力，资料真实可读，退出后受保护身份消失，不请求合伙人或积分服务

## ADDED Requirements

### Requirement: 默认页面与能力可以裁剪
参考站点 SHALL 是独立C端基座与能力组合的消费者；使用者 SHALL 能替换页面/布局及移除未使用能力。内核与C端基座 SHALL 不要求首页、博客、文档、登录面板、导航或主题UI。参考应用导航与页脚 SHALL 继续由应用维护。

#### Scenario: 只保留公开内容
- **WHEN** 最小消费应用不装配认证、默认主题UI及默认导航
- **THEN** 公开内容仍能在原始HTML中渲染，不请求Auth服务或依赖默认页面组件

#### Scenario: 默认组合保留功能
- **WHEN** 使用独立C端基座上的参考站点组合
- **THEN** 首页/博客/文档、语言、SEO、媒体与身份功能保持真实可用，浏览器MF可选模块不使SSR正文退化为占位
