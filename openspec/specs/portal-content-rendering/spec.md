# portal-content-rendering Specification

## Purpose

定义官网与博客服务端展示、公开内容可见性、元数据、搜索索引与配置更新行为，使编辑者从保存和发布到访客读取形成可核验闭环，并正确区分空数据、资源不存在和服务故障。

## Requirements

### Requirement: 服务端展示真实发布内容
官网和博客 SHALL 在原始 HTML 展示当前公开配置与已发布内容。网站文章详情 SHALL 仅按 slug 读取，未找到或撤下返回实际 HTTP 404，故障不得伪装不存在。语言化页面 SHALL 在服务端按该语言渲染：`<html lang>`、配置文案与文章内容 SHALL 与 URL 所属语言一致，某语言缺译文时 SHALL 返回 404 而不是渲染另一种语言的内容。

#### Scenario: 无 JavaScript 读取文章
- **WHEN** 访客请求已发布文章的详情
- **THEN** 响应 HTML 包含正文、图片及 SEO，而不是仅客户端加载占位

#### Scenario: 撤下或不存在
- **WHEN** 文章被撤下或 slug 不存在
- **THEN** 网站详情返回 404，搜索索引不列出该文章

#### Scenario: 语言与 URL 一致
- **WHEN** 访客请求 en-US 的文章详情
- **THEN** 返回 HTML 的 `lang` 标记为 en-US，正文与界面文案为英文

#### Scenario: 缺失译文不渲染他语言正文
- **WHEN** 访客请求 en-US 下不存在的译文 slug
- **THEN** 返回 404 页面并带有该语言的必要提示，页面不含中文正文

### Requirement: 更新与索引受控
配置及内容变更 SHALL 在刷新后 60 秒内可见；canonical/Open Graph/robots/sitemap SHALL 使用已配置公开 URL，仅索引真实公开页面与发布文章，排除草稿、预览、后台、认证和开发页面。canonical SHALL 指向该语言自身的 URL，各语言的对应译文 SHALL 通过 hreflang 互相声明；sitemap SHALL 只列出真实可访问的语言页面。

#### Scenario: 修改配置并重新发布
- **WHEN** 管理员修改公开 URL/SEO，编辑者发布下一版本
- **THEN** 后续 HTML 与 sitemap 在约定时限内呈现新值，草稿不进入索引

#### Scenario: 语言版权与 hreflang
- **WHEN** 访客读取某语言的已发布文章
- **THEN** canonical 指向该语言的 URL，hreflang 列出其他语言中确实已发布的译文，不含未发布译文

#### Scenario: sitemap 不含未发布译文
- **WHEN** 某译文组的 en-US 译文仍未发布
- **THEN** sitemap 不包含 en-US 的该文章地址，中文页面仍被正常列出

### Requirement: 官网没有伪造指标或隐式集合依赖
新站点 SHALL 能以安全默认模板、空内容提示或明确故障反馈运行，不展示伪造客户/使用量，也不依赖未创建的开发集合。语言切换入口 SHALL 只提供可到达的启用语言，某语言下没有可展示页面时 SHALL 展示该语言的空状态或明确提示。

#### Scenario: 空数据或服务不可用
- **WHEN** 没有发布文章或内容服务暂不可用
- **THEN** 网站显示相应空状态或故障，页面不因缺少开发集合而空白

#### Scenario: 切换语言后无内容
- **WHEN** 访客切换到 en-US 而该语言尚无已发布文章
- **THEN** 页面显示 en-US 的空状态提示，不显示中文内容充数，也不出现未翻译的内部键名

#### Scenario: 缓存不串用语言
- **WHEN** 先请求 zh-CN 页面再请求 en-US 的对应地址
- **THEN** 两者返回各自语言的内容，不因缓存而复用另一种语言的正文或文案
