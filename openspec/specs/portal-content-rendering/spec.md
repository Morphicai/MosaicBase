# portal-content-rendering Specification

## Purpose

定义官网与博客服务端展示、公开内容可见性、元数据、搜索索引与配置更新行为，使编辑者从保存和发布到访客读取形成可核验闭环，并正确区分空数据、资源不存在和服务故障。

## Requirements

### Requirement: 服务端展示真实发布内容
官网和博客 SHALL 在原始 HTML 展示当前公开配置与已发布内容。网站文章详情 SHALL 仅按 slug 读取，未找到或撤下返回实际 HTTP 404，故障不得伪装不存在。

#### Scenario: 无 JavaScript 读取文章
- **WHEN** 访客请求已发布文章的详情
- **THEN** 响应 HTML 包含正文、图片及 SEO，而不是仅客户端加载占位

#### Scenario: 撤下或不存在
- **WHEN** 文章被撤下或 slug 不存在
- **THEN** 网站详情返回 404，搜索索引不列出该文章

### Requirement: 更新与索引受控
配置及内容变更 SHALL 在刷新后 60 秒内可见；canonical/Open Graph/robots/sitemap SHALL 使用已配置公开 URL，仅索引真实公开页面与发布文章，排除草稿、预览、后台、认证和开发页面。

#### Scenario: 修改配置并重新发布
- **WHEN** 管理员修改公开 URL/SEO，编辑者发布下一版本
- **THEN** 后续 HTML 与 sitemap 在约定时限内呈现新值，草稿不进入索引

### Requirement: 官网没有伪造指标或隐式集合依赖
新站点 SHALL 能以安全默认模板、空内容提示或明确故障反馈运行，不展示伪造客户/使用量，也不依赖未创建的开发集合。

#### Scenario: 空数据或服务不可用
- **WHEN** 没有发布文章或内容服务暂不可用
- **THEN** 网站显示相应空状态或故障，页面不因缺少开发集合而空白
