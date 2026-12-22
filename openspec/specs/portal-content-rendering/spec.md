# portal-content-rendering Specification

## Purpose

定义官网与博客服务端展示、公开内容可见性、元数据、搜索索引与配置更新行为，使编辑者从保存和发布到访客读取形成可核验闭环，并正确区分空数据、资源不存在和服务故障。

## Requirements

### Requirement: 服务端展示真实发布内容
官网和博客 SHALL 在原始 HTML 展示当前公开配置与已发布内容。未找到或撤下的详情 SHALL 返回实际 HTTP 404，服务故障不得伪装成内容不存在。带显式语言的文章详情 SHALL 按路由声明的语言查询 slug，不存在指定语言的文章时返回 404。无语言前缀的应用路由 SHALL 自行选择如何使用平台语言偏好，并在展示已发布的回退内容时标注该内容的实际语言。

#### Scenario: 无 JavaScript 读取文章
- **WHEN** 访客请求已发布文章的详情
- **THEN** 响应 HTML 包含正文、图片及 SEO，而不是仅客户端加载占位

#### Scenario: 撤下或不存在
- **WHEN** 文章被撤下或路由引用的文章不存在
- **THEN** 网站详情返回 404，搜索索引不列出该文章

#### Scenario: 语言与 URL 一致
- **WHEN** 访客访问显式指定 en-US 的文章路由
- **THEN** 文章正文按该路由语言读取并标注 `lang="en-US"`，与文章独立的站点控件仍可跟随访客偏好

#### Scenario: 缺失译文不渲染他语言正文
- **WHEN** 访客请求 en-US 下不存在的译文 slug
- **THEN** 显式语言路由返回 404 页面并带有该语言的必要提示，页面不含中文正文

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

### Requirement: 首页不含无来源的指标
首页 SHALL NOT 展示写死的客户数量、使用量、可用性或类似数字。此类数字在没有可信数据来源时 SHALL 不出现，全新安装的首页 HTML 中不得含有此类声称。

#### Scenario: 全新安装的首页
- **WHEN** 访客请求全新安装站点的首页
- **THEN** 页面不含客户数量、开发者数量、可用性百分比或支持时段等无来源数字

#### Scenario: 内容服务不可用时
- **WHEN** 站点配置服务暂不可用
- **THEN** 页面显示明确的故障反馈，不回退到写死的指标或功能清单充当真实内容

### Requirement: 通用品牌与固定导航
官网通用品牌名称与 Logo SHALL 来自站点配置。Admin 的「站点 → 导航菜单」SHALL 保存有序的公开页头菜单，每项提供名称和链接。站内路径和 HTTPS 外链 SHALL 成为有效链接。默认站点与消费公开 Site SDK 菜单的应用 SHALL 按保存顺序显示同一份菜单。尚未保存菜单时，默认站点的页头 SHALL 沿用实际可达的已注册入口路径派生菜单，页脚 SHALL 保持既有入口规则。站点 SHALL 区分尚未配置与已保存的空菜单。应用 SHALL 维护其内部导航。

Mosaic MCP SHALL 通过模型 `builtin.site.navigation` 的 `_singleton` 记录读写与 Admin 共用的菜单。读写 SHALL 分别检查 `platform:site:read`、`platform:site:write` 和调用者当前的文档读写权限。更新 SHALL 传入当前 revision 和完整有序列表。

#### Scenario: 通过 MCP 保存站点菜单
- **WHEN** 有站点写授权和文档写权限的用户通过 MCP 更新菜单，且 revision 匹配
- **THEN** Admin 和公共 Site SDK 读回已保存的菜单，MCP 返回新 revision。

#### Scenario: 站点菜单被并发修改
- **WHEN** Admin 或 MCP 已更新菜单，调用者再用旧 revision 保存
- **THEN** 更新返回 `SITE_MENU_CHANGED`，已保存菜单保持原样。

#### Scenario: 修改品牌后生效
- **WHEN** 已公开的品牌配置更新
- **THEN** 默认站点显示更新后的名称和 Logo。

#### Scenario: 站点内部链接保持语言
- **WHEN** a Zone registers only a route requiring parameters and the site uses default navigation
- **THEN** the default navigation does not invent a concrete URL for that route.

#### Scenario: 启停联动
- **WHEN** a Zone with a concrete entry is disabled and the site uses default navigation
- **THEN** its derived entry disappears from navigation.

#### Scenario: 自定义页头菜单
- **WHEN** 管理员首次编辑现有站点菜单
- **THEN** 编辑器带出当前默认入口，管理员可添加、修改、移除或调整顺序
- **AND** 保存后共享页头按保存的顺序渲染菜单，保存空列表时隐藏主导航

### Requirement: 参考应用通过基座契约消费能力

官网、博客和文档参考应用 SHALL 通过 Shell 按全局能力 ID 消费所需站点配置、文章和词条，无需逐应用 MF 配置。官网文档 SHALL 用自身应用标识和服务身份登记。公开 SSR 读取 SHALL 不携带用户身份或跨请求缓存已完成内容，页面仅交接同一修订的安全 Browser 投影。默认站资料页 SHALL 用内置 Auth SDK 读取账户和退出。Portal 提供分发与平台 Browser 制品入口，不承担业务渲染。

#### Scenario: 公开内容更新
- **WHEN** 后台发布内容新版本后访客刷新参考应用
- **THEN** 原能力 ID 对应的 SDK 读取当前内容，原始 HTML 与 SEO 更新，草稿与私有媒体保持隔离

#### Scenario: 资料与延期业务隔离
- **WHEN** 用户登录并进入资料页、重新读取或退出
- **THEN** 仅调用当前认证能力，资料真实可读，退出后受保护身份消失，不请求合伙人或积分服务

#### Scenario: 官网自行登记开发者文档
- **WHEN** Mosaic 官网以自己的应用身份登记 `/docs/*`
- **THEN** Portal 按通用路由分发到官网，不需要特殊路径白名单、复用默认站身份或单独建立 MF 映射
- **AND** 不安装官网的实例不因此获得文档入口，也可以自行登记相同路径

### Requirement: 默认页面与能力可以裁剪

默认站 SHALL 是独立 C 端基座与能力组合的消费者；使用者 SHALL 能替换页面/布局及移除未使用能力。内核与 C 端基座 SHALL 不要求首页、博客、文档、登录面板、导航或主题 UI。默认分发组合 SHALL 不自动安装或登记 Blog 与 Docs；参考应用导航与页脚仍由应用维护。

#### Scenario: 只保留公开内容
- **WHEN** 最小消费应用不装配认证、默认主题 UI 及默认导航
- **THEN** 公开内容仍能在原始 HTML 中渲染，不请求 Auth 服务或依赖默认页面组件

#### Scenario: 默认组合保留功能
- **WHEN** 使用独立 C 端基座上的默认站组合
- **THEN** 首页兜底、入口导航、语言、SEO、登录、个人中心和 404 可用；浏览器可选 MF 失败不使 SSR 正文退化为占位
- **AND** 用户能继续通过后台管理内容，博客与文档页面只有其提供者安装且登记后才出现

### Requirement: 浏览器能力故障可理解且可恢复

默认站及采用同一浏览器宿主适配的参考应用 SHALL 在浏览器 Shell、领域能力或可选认证模块加载失败时保留可读的 SSR 内容，并提供跟随当前页面中英文和主题的安全提示及显式重试。页面 SHALL 不展示底层内部错误或私网地址。重试期间 SHALL 明确反馈并禁止重复启动；恢复后 SHALL 重新连接实际选定能力并撤去错误提示。身份不可确认时 SHALL 不显示旧私有资料。

#### Scenario: 中文文档与暗色窄屏
- **WHEN** 复用宿主适配的独立官网中文文档页面遇到浏览器能力不可达，使用者使用暗色主题和窄屏
- **THEN** 正文仍可读，提示和重试为中文，颜色跟随主题，无横向溢出，键盘能触发重试

#### Scenario: 重试中的重复操作
- **WHEN** 使用者开始重试而远程模块尚未恢复
- **THEN** 显示进行中且重试按钮禁用，不发起重叠重启；失败后重新允许重试

#### Scenario: 领域模块恢复
- **WHEN** 已选内容或词条模块加载失败后服务恢复，使用者显式重试
- **THEN** 不需刷新整页即可读取实际选定的能力，原 SSR 正文保留且错误提示消失

#### Scenario: 认证不可用
- **WHEN** 已有服务端身份投影而浏览器认证模块不可用
- **THEN** 公开正文可读且旧私有资料不显示；服务恢复后通过当前认证能力重校验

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

### Requirement: 默认公开路径不包含语言规则
默认站点 SHALL 直接使用语言无关的公开路径。Portal SHALL 按开发者登记的原始路径处理业务页面，并 SHALL NOT 根据语言插入、删除或者替换路径段。应用可以负责自己显式登记的语言化路径。

#### Scenario: Default homepage
- **WHEN** a visitor opens `/`
- **THEN** the registered home app serves the request or the bundled home renders directly, with no language redirect.

#### Scenario: Blog route
- **WHEN** an application registers `/blog/*` or `/:locale/blog/*`
- **THEN** Portal forwards only matching original requests without choosing a locale or changing their paths.

### Requirement: 默认站使用访客语言并提供切换入口
内置默认站 SHALL 使用访客语言渲染其支持的界面文案，并以 `platform.locale` 提供同页语言选择。切换 SHALL 不修改 URL、查询参数或站点默认语言。若站点品牌文案在目标语言缺失，现有站点配置回退可继续使用；文案回退 SHALL NOT 覆盖访客的语言偏好。

#### Scenario: 同一首页可以切换和刷新
- **WHEN** 英文浏览器访问 `/`，访客在默认站切换到 `zh-CN` 后刷新
- **THEN** 地址仍为 `/`，默认站切换入口和可翻译界面显示中文，刷新后的原始 HTML 及 `<html lang>` 一致。

#### Scenario: 品牌文案回退不改变语言选择
- **WHEN** 访客选择 `zh-CN`，但站点只填写了英文品牌文案
- **THEN** 英文品牌文案仍可显示，语言选择和其他已翻译界面仍保持 `zh-CN`。

#### Scenario: 站点配置读取失败或没有目标界面词条
- **WHEN** 默认站无法读取站点配置，或访客选择了已启用但暂无界面资源的语言
- **THEN** 默认站显示其可用的英文界面，标注实际界面语言；缺少词条不改写访客偏好。配置不可用时首页和 404 仍有可读内容。

### Requirement: 独立业务应用决定如何消费访客语言
独立应用 SHALL 能通过平台契约按模块选择是否跟随访客语言。显式登记的 `{locale}` 路由仍由应用处理；进入这样的路由 SHALL NOT 自动写入访客偏好。应用用平台词条时 SHALL 显式传所选语言，且仍能使用自身文案或本地兜底。

#### Scenario: 部署博客的评论界面使用平台词条
- **WHEN** 同一访客在默认站设为英文，进入部署博客的 `/zh-CN/blog/...` 文章，后台已维护评论界面的英中词条
- **THEN** 博客可通过 `platform.locale` 读取英文，并调用 `i18n.messages.load(namespace, 'en-US')` 显示英文评论界面；网址、中文文章和评论归属不变。

#### Scenario: 后台词条更新后的公开读取
- **WHEN** 后台更新上述英文评论词条，访客重新请求页面或应用显式刷新当前词条
- **THEN** 页面显示后台保存后的结果；原有 SDK 的命名空间、缓存和缺译文回退契约不变。

#### Scenario: 评论界面词条含标签字样或引号
- **WHEN** 博客将后台词条输出到评论区的正文或可访问性属性
- **THEN** 词条按纯文本显示，标签和引号不改变页面结构或行为；评论区域可标注与文章不同的实际界面语言。

### Requirement: 内置公开站点共用页面网格

内置公开首页和已启用的内容栏目 SHALL 共用站点页头、紧凑页脚、排版网格及明暗主题。首页及栏目列表的主内容 SHALL 与页头品牌和页脚网格对齐。文章详情外层 SHALL 与导航栏内容区域共用最大宽度和左右内边距，并在内部使用居中阅读栏。导航和关键操作 SHALL 可在窄屏和键盘下完成，满足 WCAG 2.2 AA 的适用要求。

#### Scenario: 跨页面和设备浏览

- **WHEN** 访客在 1440px 和 390px 视口下从首页访问已登记的内容栏目列表并切换主题
- **THEN** 站点品牌、导航、主题及页脚一致，页头和页面主标题的起始边缘相差不超过 1 个 CSS 像素
- **AND** 窄屏菜单可操作，导航焦点清晰，布局随内容换行

#### Scenario: 站点启用多个内容栏目

- **WHEN** 访客在宽屏访问启用了多个内置内容栏目的站点
- **THEN** 页头将栏目收在一个可通过指针或键盘展开的分组中，分组内容随栏目启停与访客语言更新
- **AND** 页脚紧凑横排版权和可用入口，窄屏下可换行，窄屏菜单仍可进入各栏目

#### Scenario: 从导航进入内容详情

- **WHEN** 访客在 1440px 和 390px 视口打开公开内容详情
- **THEN** 面包屑起始边缘及分享区左右边缘与导航栏的内容网格对齐，误差不超过 1 个 CSS 像素
- **AND** 封面存在时使用相同网格宽度，正文保持居中阅读

### Requirement: 首页使用真实可用的站点配置和内容

首页 SHALL 使用已发布的品牌与文案提供首屏，并展示可访问的主要动作及站点入口。精选、最近发布内容、推广和其它编辑区块 SHALL 根据实际发布数据和可达入口提供。默认站 SHALL 在内容应用未安装或无发布内容时仍可使用。

#### Scenario: 全新安装

- **WHEN** 访客访问尚未启用内容应用或尚无发布文章的站点
- **THEN** 首页显示品牌、站点简介与可用入口，隐藏无需展示的内容区块

#### Scenario: 后台发布推广或更新内容

- **WHEN** 运营编辑并发布首页文案、推广或可展示的文章，访客请求首页
- **THEN** 首页显示当前公开版本，并指向实际可访问的地址
- **AND** 目标入口停用后，首页省去该入口及对应的内容链接

#### Scenario: 可选内容读取失败

- **WHEN** 文章读取暂时失败而站点基础配置可用
- **THEN** 首页首屏与导航可用，受影响区域提供本地化的故障反馈和重试

### Requirement: 内置站点词条可由后台扩展

改版新增的公开界面、可访问名称和状态文案 SHALL 随 Setup 提供英语与简体中文默认值。后台 SHALL 支持为已启用语言维护对应公开词条。默认词条写入 SHALL 保留运营已经维护的值。

#### Scenario: 新增语言和译文

- **WHEN** 运营启用第三种语言并更新首页、导航和账号状态词条，访客选择该语言
- **THEN** 界面在同一 URL 和文档内更新为对应文案，刷新后使用已保存偏好，无需重建镜像

#### Scenario: 局部缺少词条

- **WHEN** 访客选择的语言只填了部分词条
- **THEN** 界面显示可读的回退文字并保留所选语言，展示的外语片段可被辅助技术识别
