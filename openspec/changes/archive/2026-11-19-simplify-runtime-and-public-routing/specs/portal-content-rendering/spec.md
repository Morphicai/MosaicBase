## ADDED Requirements

### Requirement: 默认公开路径不包含语言规则
默认站点 SHALL 直接使用语言无关的公开路径。Portal SHALL 按开发者登记的原始路径处理业务页面，并 SHALL NOT 根据语言插入、删除或者替换路径段。应用可以负责自己显式登记的语言化路径。

#### Scenario: Default homepage
- **WHEN** a visitor opens `/`
- **THEN** the registered home app serves the request or the bundled home renders directly, with no language redirect.

#### Scenario: Blog route
- **WHEN** an application registers `/blog/*` or `/:locale/blog/*`
- **THEN** Portal forwards only matching original requests without choosing a locale or changing their paths.

## MODIFIED Requirements

### Requirement: 更新与索引受控
默认站 SHALL use the configured public origin for canonical URLs and sitemap entries. Public results SHALL exclude drafts, preview, admin and auth routes. Each application SHALL own the address and language metadata of the pages it serves.

#### Scenario: 修改配置并重新发布
- **WHEN** an operator updates the published site configuration
- **THEN** the default home's metadata reflects the updated configuration within the normal refresh window.

#### Scenario: 语言版权与 hreflang
- **WHEN** an application explicitly publishes language-specific pages
- **THEN** the application owns how it declares their canonical and alternate URLs.

#### Scenario: sitemap 不含未发布译文
- **WHEN** a translation is not published
- **THEN** the default sitemap does not invent a URL for that translation.

### Requirement: 通用品牌与固定导航
官网通用品牌名称与 Logo SHALL 来自站点配置。壳的全局导航与页脚 SHALL 随业务启停联动；业务应用内部导航与页脚 SHALL 由应用维护。壳 SHALL only link to concrete registered entries, without synthesizing language prefixes or query parameters.

#### Scenario: 修改品牌后生效
- **WHEN** 已公开的品牌配置更新
- **THEN** 默认站点显示更新后的名称和 Logo。

#### Scenario: 站点内部链接保持语言
- **WHEN** a Zone registers only a route requiring parameters
- **THEN** the default navigation does not invent a concrete URL for that route.

#### Scenario: 启停联动
- **WHEN** a Zone with a concrete entry is disabled
- **THEN** its entry disappears from navigation.

### Requirement: sitemap 由默认站单一出口聚合
默认站的 sitemap SHALL list the home and concrete enabled public Zone entries without deriving article URLs or choosing route parameters.

#### Scenario: 注册根进入 sitemap
- **WHEN** a Zone enables `/docs/*`
- **THEN** `/docs` is listed, and disappears when the Zone is disabled.

### Requirement: 页面级片段由 zone 自报(过渡期)
业务页面的 URL 清单 SHALL be owned by the application. Until a contribution interface is defined, the default sitemap SHALL include only the default home and concrete registered entries.

#### Scenario: 过渡期口径
- **WHEN** a multi-page app has not contributed a page inventory
- **THEN** the default sitemap does not generate its detail URLs from language or article configuration.

## REMOVED Requirements

### Requirement: 内容驱动的公开页面使用语言前缀 URL
**Reason**: Default URL routing is language-neutral; language preferences will be designed separately.
**Migration**: Link to `/` for the bundled home. Business applications may explicitly register any supported route patterns they own.
