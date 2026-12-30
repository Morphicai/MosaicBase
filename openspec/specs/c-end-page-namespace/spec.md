# c-end-page-namespace

## Purpose
定义 C 端应用如何用 pathPattern 向 Portal 登记页面命名空间、如何挂载同一应用的多个入口，以及未匹配请求交由 Default Site 处理的边界。平台 MF 资产走保留入口。

## Requirements

### Requirement: 通用 C 端基座只承担壳职责

C 端基座的 Portal SHALL 分发页面命名空间并提供保留的 MF 资产入口。Shell SHALL 提供 SDK 运行能力，不持有页面。Default Site SHALL 提供布局、设计系统、导航、认证页面、个人中心、空态和 404。基座不得内置博客、文档或营销页面集。沿用路径式分发的站点首页 SHALL 由默认渲染器按配置提供，或由精确注册的 `/` 指向业务应用。启用域名映射的站点首页按该域已批准的规则分发。

#### Scenario: 最小基座无内容页面
- **WHEN** 以最小组合部署基座且未注册任何业务命名空间
- **THEN** 默认站布局、导航、认证、个人中心可用，访问未注册的博客或文档路径得到空态/404

#### Scenario: 首页两种形态
- **WHEN** 沿用路径式分发，未注册 `/` 条目时访问首页，随后注册 `/` 精确条目指向业务应用并刷新
- **THEN** 前者由默认站按站点配置和动态内容渲染，后者由业务应用响应，两种切换均不需要重编译基座

### Requirement: 页面命名空间以 pathPattern 注册

业务页面命名空间 SHALL 通过服务目录注册为 pathPattern，支持静态段、`:param` 动态段与结尾 `*` 通配段。服务目录中的登记 pattern SHALL 保持全局唯一，变更 SHALL 经管理员裁决。该唯一性约束适用于目录条目。Host 的外部路径是对现有条目的引用，按 Host 校验冲突。目录的对外公开投影 SHALL 只暴露 key 与 pattern，不暴露 target 地址。

#### Scenario: 注册并挂载
- **WHEN** 业务以 `/blog/*` 注册命名空间并通过裁决启用
- **THEN** 匹配该 pattern 的请求分发到该业务 target，公开投影中出现该 key/pattern

#### Scenario: 重复 pattern 被拒
- **WHEN** 第二个应用在服务目录注册与已有条目相同的 pattern
- **THEN** 注册被拒绝并指出占用者，不产生第二条生效条目

#### Scenario: 遮蔽提示
- **WHEN** 保存的 pattern 会遮蔽既有注册条目所覆盖的请求范围
- **THEN** 管理台给出遮蔽警告并可查看命中链，保存与裁决仍可继续

#### Scenario: 语言前缀内容页以组合表达
- **WHEN** 业务自行选择使用 `/:locale/blog/*` 或 `/blog/*`
- **THEN** 业务明确登记并处理自己支持的路径。沿用路径式分发时 Portal 按原路径分发，不产生语言跳转

### Requirement: 匹配优先级与通配语义

沿用路径式分发的站点 SHALL 依次裁决壳保留路由、注册 pattern、壳兜底。注册 pattern 的具体度为静态段高于参数段，参数段高于通配段，同级段数多者优先。通配 pattern（含 `/*`）SHALL 走同一优先级，期望路由效果通过多条目组合实现。显式优先级只用于人工仲裁，SHALL NOT 越过壳保留路由。映射域单独使用域内裁决顺序。

#### Scenario: 具体度裁决
- **WHEN** 同时存在 `/blog/*`、`/blog/:slug` 与 `/blog/new` 三条注册，请求 `/blog/new`
- **THEN** 命中 `/blog/new`，请求 `/blog/abc` 命中 `/blog/:slug`，请求 `/blog/a/b` 命中 `/blog/*`

#### Scenario: 通配不吞具体条目与保留路由
- **WHEN** 注册 `/*` 后请求 `/docs/x` 与 `/auth/callback`，其中 `/docs/*` 另有注册
- **THEN** `/docs/x` 命中 `/docs/*`，`/auth/callback` 命中壳保留路由，均不受 `/*` 影响

#### Scenario: 组合达成默认目标
- **WHEN** 部署者注册 `/*` 指向自研站点镜像，同时注册 `/docs/*` 指向文档镜像
- **THEN** 文档命名空间归文档镜像，其余未认领路径归自研站点镜像，壳保留路由不受影响

### Requirement: 壳保留路由清单单源

Portal 与 Gateway SHALL 使用同一平台保留入口清单，覆盖 `/api`、`/auth`、`/embed`、`/profile`、`/mf`、现有 OAuth、MCP 和平台发现入口，并保护 Admin、Internal 与私有平台入口。平台保留入口优先于业务路由。业务 SHALL NOT 注册或映射保留路径。映射域 SHALL 只开放该域获准的平台入口及适用方法。未开放的保留入口 SHALL 返回拒绝。

#### Scenario: 保留路由不可注册
- **WHEN** 业务申请注册 `/profile`、`/api` 或 `/mf/*`
- **THEN** 注册被拒绝并提示为平台保留路由

#### Scenario: 回调入口不被抢占
- **WHEN** 存在通配 pattern 注册且外部身份服务商已配置 `/auth/callback` 回调
- **THEN** 回调请求仍到平台指定的认证页面，不受通配 pattern 影响

#### Scenario: MF 资产不回落到业务页面
- **WHEN** 站点注册了 `/*`，访客请求已发布的 `/mf/` 资产或不存在的制品
- **THEN** Portal 从独立 Browser 制品入口提供资产或返回失败，不把请求转给业务应用或 Default Site

#### Scenario: 未开放的协议入口不由应用接管
- **WHEN** 访客通过公开映射域访问该域未批准的 OAuth、MCP、私有发现或管理入口
- **THEN** 请求被拒绝，默认应用和显式应用都不接收该请求

#### Scenario: 映射域复用公开媒体和站点词条

- **WHEN** 获准使用资产或语言能力的公开域读取已有媒体 URL 或站点词条
- **THEN** GET 和 HEAD 沿用已有匿名接口及公开文件校验。媒体键按原契约解码一次，私有媒体、写请求和其他词条命名空间继续受原权限约束。

### Requirement: 未注册请求由壳兜底

沿用路径式分发的主域 SHALL 保留现有服务目录与壳兜底行为。未命中注册 pattern 时，首页由内容驱动渲染器按站点配置与动态内容响应，其余路径给出本地化空态或 404。停用该分发方式下的业务命名空间后，其原 URL SHALL 回到壳兜底。启用域名映射的 Host 使用该域的显式结果与默认应用。

#### Scenario: 停用后回落
- **WHEN** 管理员停用沿用路径式分发的 blog 命名空间后访问其原 URL
- **THEN** 返回壳的空态/404 页面（含全局导航），不出现代理或网关错误

#### Scenario: 兜底首页可配置
- **WHEN** 管理员修改站点配置或动态内容后刷新首页
- **THEN** 壳兜底首页内容随之更新，无需重新部署

### Requirement: 可选业务以一行注册接入

可选业务 SHALL 以"一行注册 + 一个独立镜像 + 可选自有数据"接入:能力取数 SHALL 按既有能力名契约(站点配置、文章、动态内容、词条),身份 SHALL 复用平台会话,业务私有数据 SHALL 自管迁移;启停 SHALL 为纯数据变更(注册行与启用位),SHALL NOT 要求重新编译基座或其它业务。

#### Scenario: 新业务接入
- **WHEN** 开发者按协议交付一个业务镜像并在管理台完成注册与启用
- **THEN** 其命名空间在分发中生效；可达的具体入口可出现在自动派生的导航中，运营者也可将其加入集中菜单，能力取数与身份会话按契约工作

#### Scenario: 启停零重编译
- **WHEN** 管理员停用后再次启用某业务
- **THEN** 仅数据变更生效,基座与其它业务镜像不重新构建

### Requirement: 一个应用可承载多个命名空间

一个业务应用 SHALL 可用多条服务登记承载多个命名空间。身份行 key 与 `MOSAIC_SERVICE_KEY` 一致；其它分发行以显式关联归属同一身份，并可分别启停。身份行可以不承载公开路径。应用身份和入口关系 SHALL 不以 MF 配置建立，不根据目标地址推断，也不插入应用专用 MF 映射。

#### Scenario: 多命名空间单应用
- **WHEN** 业务以身份行登记 `/notes/*`，再登记关联的 `/notes-help/*` 与 `/notes-share/*`
- **THEN** 三组 URL 命中同一应用的不同页面；停用一条非身份分发行影响相应命名空间和自动派生的入口，集中菜单由运营者维护

#### Scenario: 服务身份不承载页面
- **WHEN** 应用将身份与页面分别登记，再停用一条页面行
- **THEN** 该页面不再由这条注册行公开；服务身份、其它入口及已登记的共享资源不受影响

### Requirement: 演示与内部路由仅分发不进导航
演示与内部页面 SHALL 可通过已批准的页面路由分发。未明确声明菜单名称且命名空间根不在产品文案表中的页面 SHALL 从自动派生的导航省略。站点运营者 SHALL 可在集中菜单中添加公开页面的具体链接。页面访问仍由路由和权限裁决。

#### Scenario: 演示页不进导航
- **WHEN** 注册 `/design-system-demo(/*)` 且 menuTitle 为空，站点沿用自动派生的导航
- **THEN** 该 URL 经分发可达，自动导航不出现该入口；停用注册行后该 URL 回落默认站 404

### Requirement: 同一 Portal 按完整 Host 分发页面

Portal SHALL 支持部署方接入的多个完整 Host，包括同父域的子域与不同根域。每个启用映射的 Host SHALL 有且仅有一个默认应用，可另外配置显式子路径。映射 SHALL 引用既有、已批准的 Page Zone，默认应用也可选择平台 Default Site。映射发布 SHALL 复用服务目录中的应用身份、上游、页面范围与授权。

#### Scenario: 相同外部路径分别挂载不同应用

- **WHEN** 两个独立应用分别获批 `/articles/*` 和 `/docs/*`，管理员在不同 Host 把外部 `/read` 前缀映射到各自的入口
- **THEN** 两域的 `/read/42` 分别到达所选应用的原入口。无需新增服务身份，原有目录路由和权限保持各自归属。

#### Scenario: 同一入口在多个域复用

- **WHEN** 主域原有 `/blog/*`，另一域另行挂载同一入口并保留 `/blog` 前缀
- **THEN** 两域的 `/blog/42` 由同一业务路由处理。新域仍可在 `/` 提供自己的默认首页，或显式配置跳到同域 `/blog`。

#### Scenario: 组合默认应用与子路径

- **WHEN** 某 Host 配置产品站为默认应用，并显式挂载 Blog 和 Shop
- **THEN** 首页、`/blog/42` 和 `/shop/orders` 分别归所配置的入口。两个应用无需修改各自业务路由。

### Requirement: 域内映射复用入口路径范围

代理挂载 SHALL 保留浏览器地址，并按静态路径段用所选入口获准的原前缀替换外部前缀，保留剩余业务路径和查询。还原路径 SHALL 满足原入口的已批准范围，动态参数由实际请求提供。Gateway SHALL 在所选入口内解析目标及内部路径并执行既有页面授权。映射结果 SHALL NOT 再参与全局选路或变成另一请求平面。Gateway 回写映射页面的站内重定向时 SHALL 按实际挂载逐层反算，并在同一 Host 生效配置下确认浏览器跟随候选地址仍命中本次已选入口及上游路径。无法确认时 SHALL 返回失败响应，禁止返回错误的跳转目标。

#### Scenario: 根路径映射保留详情和查询

- **WHEN** `blog.brand.test` 的默认入口引用 `/blog/*`，访客访问 `/42?view=summary`
- **THEN** 访客地址保持原样，已批准的 Blog 路由收到带原查询的 `/blog/42`。相同方式可让 `shop.brand.test/orders` 复用 `/shop/*` 并到达既有 `/storefront/orders`。

#### Scenario: 还原路径受原入口约束

- **WHEN** `/shop` 是一个显式路径前缀，或请求还原后的路径超出所选入口范围
- **THEN** `/shopping` 不命中该显式前缀。越界或各层解释不一致的路径被拒绝，不发往其他业务入口、API、Admin 或 Internal 平面。

#### Scenario: 精确首页仅处理根路径

- **WHEN** 映射域的默认应用只获准精确的 `/` 入口，访客请求未配置的 `/extra`
- **THEN** 根路径仍可访问，超出默认应用范围的路径返回该域的 404。

#### Scenario: 站内跳转保持外部挂载

- **WHEN** 业务上游返回指向该入口内页面的站内重定向
- **THEN** 浏览器得到本次 Host 与挂载范围内的公开地址。根挂载中的路径正常以单个斜线起始。

#### Scenario: 深层挂载的站内跳转可往返

- **WHEN** `/read` 映射至 Blog 目录下的 `/blog/series`，上游返回同栏目详情的站内跳转，并带查询和片段
- **THEN** 公开地址为 `/read` 下的详情地址，查询及片段保持原样，跟跳实际到达原上游指定的路径。

#### Scenario: 站内跳转候选被另一规则接管

- **WHEN** 反算出的地址被更具体的挂载、公开别名或平台入口先匹配，或上游指定的地址超出当前挂载
- **THEN** Gateway 返回 502，响应不含该上游的跳转头、Cookie 或响应体。

#### Scenario: 创建响应指向同挂载内的资源

- **WHEN** 映射页面的上游以 201 返回新建资源位置
- **THEN** 站内 `Location` 执行同挂载校验并返回公开地址，校验失败时保留 201 并省略 `Location`。

### Requirement: 域内裁决先匹配显式页面与资源

对启用映射的 Host，Portal 与 Gateway SHALL 依次处理平台保留入口、该域显式页面与资源、该域默认应用。静态路径段 SHALL 允许安全的 `.` 与 `_`（禁止前导 `.`、尾 `.`、`..`、纯下划线及壳保留根），并支持显式 `exact` 精确挂载（不捕获子路径）。当该域启用 `site` 能力时，显式挂载 SHALL 优先于共享站点品牌资源（`sharedSiteAssets`），且域配置 SHALL 支持 `sharedSiteAssets: false` 以关闭默认站点品牌资源拦截。Zone 注册项 SHALL 支持 `portalVisibility`（`primary` 或 `mapped-only`，默认 `primary`）；`mapped-only` 分区 SHALL 不进入主域路由表、主域分发、主域自动导航和主域别名，仅通过已批准的映射域挂载对外服务。

#### Scenario: 显式资产不被根应用覆盖

- **WHEN** 默认应用可处理根路径，Docs 已批准独占 `/docs-static` 资源
- **THEN** HTTP 请求 `/docs-static/_next/static/app.js` 经 Portal 和 Gateway 一致到达 Docs 资产入口。默认应用仍处理自己的获准框架资源。

#### Scenario: 同一域无法发布冲突规则

- **WHEN** 同一 Host 上两个入口竞争同一显式页面前缀或同一资产范围，且没有唯一获准的归属
- **THEN** 发布被拒绝并标明冲突。既有版本仍生效，另一 Host 上的同名路径继续可用。

#### Scenario: 显式资源、精确挂载与 sharedSiteAssets 覆盖

- **WHEN** 映射域启用 `site` 能力，分别配置 `/_next/static` 前缀资源挂载、`/favicon.ico` 精确挂载或设置 `sharedSiteAssets: false`
- **THEN** 显式挂载路径路由至获准目标且精确挂载不吞并子路径；未显式覆盖的共享品牌资源默认走默认站点，设置 `sharedSiteAssets: false` 后统一交由该域默认应用处理。

#### Scenario: mapped-only 分区仅通过已批准映射域可见

- **WHEN** 一个已启用 zone 登记为 `portalVisibility: "mapped-only"` 并被挂载至某映射域
- **THEN** 主域分发、`/api/public/zone-routes`、主域自动导航均排除该分区；该映射域上的页面请求、域内导航与域内链接正常解析至该分区。

#### Scenario: 仅映射域入口获得全站链接

- **WHEN** 管理员明确批准 mapped-only 分区唯一完整的 preferred 挂载
- **THEN** 允许全站通过逻辑路径解析到该挂载，主域仍不分发此分区，菜单需显式绑定。没有首选、首选失效或深链被覆盖时该分区无全站链接。

### Requirement: 公开页面别名只跳转至已登记地址

管理员 SHALL 可发布精确页面别名或保留剩余详情路径的前缀跳转。重定向 SHALL 只处理公开页面的 GET 和 HEAD，并指向已启用 Host 上已批准的公开入口。跨域跳转 SHALL 只保留显式允许的公开查询参数。发布 SHALL 拒绝循环、无效目标和可跳出已批准范围的配置，并支持先使用临时跳转。审批覆盖共享路径时 SHALL 保证已批准的认证及支付回跳优先。回跳及写请求 SHALL 按原流程处理。

#### Scenario: 精确旧地址与规范域跳转

- **WHEN** 旧文章地址登记为 `/blog/42` 的精确公开别名，`/blog/42` 另按规则跳至已登记的 Blog 域
- **THEN** 精确别名只跳所登记的旧地址。Blog 跳转保留详情路径，跨域只附带允许的公开参数。携带回调或写入语义的请求不会被这两条规则转发。

#### Scenario: 拒绝循环和失效目标

- **WHEN** 待发布跳转形成闭环，或已发布规则的新请求命中被停用的跳转目标
- **THEN** 闭环配置无法发布。失效目标返回该映射的不可用结果，不发出跳转或交给默认应用。

#### Scenario: 回跳先于共享路径的公开别名

- **WHEN** 已批准的回跳与公开页面共用路径并携带回跳所需参数
- **THEN** 回跳命中既有入口并保留所需参数。无法确保原回跳可用的别名配置不能发布。

#### Scenario: 主域已登记页面作为精确别名目标

- **WHEN** 管理员发布指向部署配置主 Origin 上已批准 Page Zone 的精确公开别名
- **THEN** GET 和 HEAD 可以跳到该页面。主域页面入口停用后停止跳转，通配兜底不能替代该页面的批准记录。

### Requirement: 发布与回滚按 Host 生效

有发布权限的管理员 SHALL 可在服务管理直接配置发布，也可审批应用方对自身入口发起的申请。未批准的版本 SHALL 不接流量。发布 SHALL 核查 Host、路径、目标应用与入口状态、平台入口范围及资源归属，并以当前 Host 版本为前提原子更新。系统 SHALL 记录发布、改绑、停用和回滚的 Host、版本、操作员与时间。回滚 SHALL 重新核查曾批准版本的引用。

#### Scenario: 申请、授权与生效可区分

- **WHEN** 应用方申请为自己的已批准入口新增域内映射
- **THEN** 待批配置不进入请求裁决。无发布权限的操作者不能自行生效。有权管理员审批后获得生效版本，管理员直接发布也产生同一类型的版本和审计记录。

#### Scenario: 并发编辑和单域回滚

- **WHEN** 两个管理员基于同一版本同时发布某 Host，随后回滚该域
- **THEN** 过期提交被拒绝。回滚只切换该域至仍符合校验的已批准配置，另一个域保持原版本和服务。

#### Scenario: 目标契约变化需要复核

- **WHEN** 已发布映射引用的 Page Zone 变更了目标归属、路径、内部挂载或已批准资源范围
- **THEN** 受影响的映射在重新核验或批准前不能使用变更后的契约。仍符合原获准契约的常规服务发版可以继续使用该域映射。

### Requirement: Host 与目录失效停止分发

映射域的裁决 SHALL 使用来自可信入口的规范化完整 Host 和协议。未知或停用 Host SHALL 返回未挂载结果。无法确认映射域当前生效目录时 SHALL 返回暂不可用。显式映射停用、引用失效、路径越界或上游报错时，SHALL 返回对应失败。停用规则保留该路径的裁决结果，只有管理员发布移除规则的版本才释放路径。平台内部健康探针 SHALL 使用专用入口。

#### Scenario: 伪造来源不能选择另一域

- **WHEN** 客户端直接附加自选的 Host 转发头或协议头，或请求未登记、已停用的 Host
- **THEN** 转发头不会改变受信入口确认的公开来源。未知和停用 Host 返回未挂载，并且不会使用主域的站点或路由。

#### Scenario: 已选应用的业务 404 和服务故障

- **WHEN** 映射域的子路径已命中，所选应用返回 404，随后目标停用或目录暂时不可读
- **THEN** 保留应用原有 404。停用目标和目录错误返回可区分的失败，均不触发该域默认应用或其他域。

#### Scenario: 停用入口与释放路径分别发布

- **WHEN** 管理员先停用一条显式规则，随后另行发布一个移除该规则的版本
- **THEN** 停用期间该路径返回该映射不可用。移除生效后，路径才按该 Host 的其余规则匹配。

### Requirement: 域版本失效与响应缓存隔离

路由缓存 SHALL 以 Host 与有效版本隔离。默认情况下，映射域响应 SHALL 强制使用 `Cache-Control: private, no-store` 并剥离各类 CDN 缓存覆盖头（含 `CDN-Cache-Control`、`Surrogate-Control`、`Fastly-Cache-Control` 与 `*-CDN-Cache-Control`）。仅当该 Host 显式启用 `cache` 能力、请求为 `GET` 或 `HEAD`、未向目标转发 Cookie、未绑定站点身份（资产挂载除外）、响应状态为 `200`/`301`/`304`/`308`、上游与平台均未发出 `Set-Cookie` 且上游显式声明无参 `public` 指令且不含 `private`/`no-store` 时，Core 网关与 Portal 入口 SHALL 透传公开缓存头并保证 `Vary` 包含 `Host`（启用语言协商的页面同时包含 `Accept-Language`）。发布、停用、目标撤销或回滚生效后，后续请求 SHALL 不再使用受影响的旧路由与共享响应。

#### Scenario: 交错访问和停用后重访

- **WHEN** 两域在相同路径读取不同页面和资源，且已有缓存，随后停用其中一个 Host 或撤销其中一个入口
- **THEN** 交错访问各自返回正确内容。变更生效后，受影响请求不会读到旧响应，其他可用 Host 和挂载保持原行为。

#### Scenario: 启用 cache 能力的公开页面与资产透传缓存头并隔离语言 Cookie

- **WHEN** 某未绑定站点身份的映射域启用 `cache` 与 `locale` 能力，分别收到不带 Cookie 的公开页面请求、带 `mosaic_locale` Cookie 的页面请求、带 `mosaic_locale` Cookie 的资产挂载请求以及上游返回 `private` 或 `Set-Cookie` 的请求
- **THEN** 不带 Cookie 的公开页面与资产挂载透传上游 `public` 缓存头（含 `CDN-Cache-Control`/`Surrogate-Control`）并附带 `Vary: Host`；带 `mosaic_locale` Cookie 的页面、以及上游返回 `private` 或 `Set-Cookie` 的响应均回退为 `Cache-Control: private, no-store` 且剥离 CDN 缓存头。

### Requirement: 公开挂载信息供应用生成地址

平台 SHALL 为采纳该契约的应用提供本次请求经验证的公开 Origin 与挂载前缀，使其生成链接、资源和回跳地址。应用对外地址 SHALL 与该挂载或已批准的规范地址策略一致。站点自动导航 SHALL 依据当前 Host 可访问的入口生成。改变公开前缀 SHALL 保留目标应用内部路由和数据边界。参考应用的服务端和浏览器 SHALL 使用同一套按路径段转换的工具。查询和片段 SHALL 在路径转换后附回。Shop 首屏的脚本及样式 SHALL 由当前公开挂载和构建产物所声明的资源入口生成。

#### Scenario: 同一文章可使用不同公开地址

- **WHEN** 访客访问主域的 `/blog/42` 和另一域的 `/42`，并触发文章列表、语言切换或加载图片
- **THEN** 两个页面都使用同一已发布内容。对应导航、资源、语言交互和 canonical 遵守各自已批准的公开地址和策略，原始 HTML 不暴露内部上游地址。

#### Scenario: 店铺深链接首屏与浏览器使用相同挂载

- **WHEN** 同一 Shop 分别通过主域 `/shop`、独立域根路径和深层公开前缀打开订单页或商品页
- **THEN** 首屏的脚本及样式由当前前缀加载，浏览器生成的详情、配置和站内链接继续落在该挂载。授权交易和支付回跳遵守既有业务 Origin。

#### Scenario: 共享路径首段的应用按已发布挂载导航

- **WHEN** 同一映射域在同一首段下发布多个页面入口
- **THEN** 采用共享导航组件的参考应用通过普通链接发起文档请求，由 Gateway 按对应 URL 重新裁决。

### Requirement: 域映射沿用业务安全边界

域名映射 SHALL 不扩大 API、Realm、应用、收款或业务权限。新域默认不续期会话，仅开放获批能力。匿名请求 SHALL 剥离 `Authorization`、`Proxy-Authorization`、伪造的 `x-mosaic-*` 头和未获批 Cookie。资产、公开接口及无 `locale` 的域不得转发 `mosaic_locale` 和 `Accept-Language`。匿名响应（含 WebSocket 升级）须剥离所有上游 `Set-Cookie`。非匿名响应须拒绝带 `Domain=` 的 Cookie。WebSocket 默认返回 403，仅非资产页面或默认站点挂载明确启用 `upgrade` 且严格验证 `Origin` 后可放行，`/socket.io/` 始终拒绝升级。登录域按公开 Origin 验证回调、Cookie 和写请求。跨租户或信任边界须使用独立 Host。

#### Scenario: 公开域的保留入口与主域登录

- **WHEN** 已有登录主域之外，发布一个仅允许公开页面、资源和所需公开接口的 Host
- **THEN** 新域不会续期登录会话或开放未经批准的协议及业务入口。主域的登录回调、会话更新及有权业务请求继续按现有规则工作。

#### Scenario: 匿名映射域剥离响应 Cookie 且非匿名映射域阻断 Domain Cookie 污染

- **WHEN** 上游在匿名映射页面返回 `Set-Cookie`，或在已授权映射 API 返回同时包含 host-only Cookie 与带 `Domain=` 属性 Cookie 的响应
- **THEN** 匿名映射响应剥离全部上游 `Set-Cookie`；已授权映射 API 仅保留合法 host-only 应用 Cookie 并丢弃带 `Domain=` 属性的 `Set-Cookie`。

#### Scenario: 映射域 WebSocket 升级要求显式启用能力与 Origin 校验

- **WHEN** 客户端向未启用 `upgrade` 能力的映射域发起 WebSocket 升级，或向已启用 `upgrade` 能力的映射域发送不匹配的 `Origin`，或在 `https://` 映射域省略 `Origin`
- **THEN** 网关均返回 `403 Forbidden`；仅当启用 `upgrade` 且 `Origin` 与已发布映射 Origin 精确一致时建立隧道，且匿名升级同样剥离认证头、无关 Cookie 与 101 响应中的 `Set-Cookie`。

### Requirement: 获批的全站链接与当前入口分离

平台 SHALL 将部署主站、当前挂载与首选入口分开解析。每个入口最多有一个生效的完整首选挂载，发布时和生成地址时均须验证路由归属。普通相对地址、外链和当前挂载的上游跳转 SHALL 保持原语义。

#### Scenario: 主站与不同根域间的全站导航

- **WHEN** 管理员将 /support/* 的首选设为另一域的 /desk，菜单绑定该入口
- **THEN** /support/tickets/42 生成目标域 /desk/tickets/42，品牌回部署主站，未启用迁移的旧书签保持原路径

#### Scenario: 发布冲突和归属变化

- **WHEN** 首选挂载只覆盖局部、与其他生效首选冲突，或服务自行申请首选
- **THEN** 发布被拒绝且旧版本不变
- **WHEN** 当前地址被其他入口截获或原入口停用
- **THEN** 当前入口链接不指向其他应用，全站入口仅可回退至仍归原应用的主站，否则不输出链接

### Requirement: 独立站点会话和授权

平台 SHALL 仅为获准站点建立 Host-only 会话，使用精确回调和绑定原站点的一次性授权事务，并对受保护请求核验签名上下文、服务身份、应用、Realm、授权版本和资源权限。

#### Scenario: 跨站点深链与撤销

- **WHEN** 用户从已登录主站进入不同根域的受保护工单且满足目标策略
- **THEN** 经顶层授权返回原工单，两个标签互不覆盖，停用后旧授权码、会话和续期均失败

#### Scenario: 交易入口切换

- **WHEN** 使用经批准的子站发起付款后首选发生变化
- **THEN** 原付款尝试仍按原授权站点恢复原单，不会按新菜单重新下单

### Requirement: 同站后台恢复独立会话

获准的同站 HTTPS 入口 SHALL 可使用有效的中心会话，通过绑定浏览器与当前站点的一次性事务建立独立 Host-only 会话。SDK SHALL 支持显式调用和站点配置的自动恢复。

#### Scenario: 首次访问同站子域

- **WHEN** 已有匹配 Realm 的中心会话且本站未退出，首次打开受保护页面
- **THEN** 浏览器在当前地址完成会话交接，本站受保护 API 按正常身份与资源授权处理请求

#### Scenario: 退出、站点撤销和跨根域

- **WHEN** 本站已退出、中心已撤销、站点授权已变更或目标与中心不同站
- **THEN** 后台交接不能建立会话，仍获准的入口可在用户主动登录时使用现有顶层 OIDC

### Requirement: 站点可批准多项交易资源

平台 SHALL 允许站点显式登记多条获准资源，并使目录展示、报价、建单与付款采用同一授权范围。已有单项批准保留原范围。

#### Scenario: 两项批准和一项未批准

- **WHEN** 商品拥有三条可售连接，站点只批准其中两条
- **THEN** 买家仅能选择两条获准连接，伪造第三条连接的请求被拒绝

### Requirement: 映射域受控公开接口与窄范围协议委托

映射域配置 SHALL 支持管理员显式批准的 `publicApis`（含非保留 `scope`、支持静态/`:param`/结尾 `*` 的本地路径与显式 HTTP 方法白名单）及窄范围 `protocolDelegations`（严格限定于平台白名单内协议入口，当前仅允许 `GET`/`HEAD /oauth/consent`，并绑定有效页面分区的契约）。受控 `publicApis` SHALL 不得绕过已绑定的站点身份受保护 API 裁决，且 `publicApis` 与 `protocolDelegations` 均 SHALL 保持匿名请求/响应隔离（剥离认证头、无关 Cookie 与上游 `Set-Cookie`、强制 `Cache-Control: private, no-store`、禁止 WebSocket 升级），并纳入站点身份绑定校验；主域与未获准映射域的壳保留路由保护 SHALL 保持不变。

#### Scenario: 映射域按显式规则放行受控 publicApis 并拒绝越权请求

- **WHEN** 映射域发布 `publicApis` 放行 `GET /items/:itemId`、`GET /docs/*` 与 `POST /leads/submit`（目标为已启用非保留 `publicApi` scope）
- **THEN** 命中的请求按匿名方式代理至目标服务（剥离凭据、Cookie 与上游 `Set-Cookie` 且强制 `private, no-store`）；未授权方法、未命中路径、保留 scope 配置或 WebSocket 升级均被拒绝。

#### Scenario: 仅向显式批准的映射域委托 GET /oauth/consent

- **WHEN** 映射域获批将 `GET /oauth/consent` 委托给已启用页面分区，分别收到合法的 `GET`/`HEAD /oauth/consent`、带重定向响应、以及 `POST /oauth/consent`、`/oauth/authorize` 或 WebSocket 升级请求
- **THEN** `GET`/`HEAD /oauth/consent` 匿名且不缓存地到达目标分区（仅允许外部跳转或回到同一域同分区的合法页面跳转，跳向保留路由返回 `502`）；其余方法、其他 `/oauth/*` 路径、升级请求与未获批映射域一律拒绝，且主域原有 `/oauth/*` 行为不变。

### Requirement: 页面入口按逻辑路径寻址

每个页面入口 SHALL 占用稳定的 pathPattern，同一服务可登记不同入口。全站寻址 SHALL 按具体度确定逻辑归属，再检查公开地址能否回到同一入口与原路径。主域回退仅限仍归属同一入口的公开路径。平台 SHALL 保留平台保留路径、查询参数、静态资源和协议回调边界。

#### Scenario: 主域和独立域的深链冲突

- **WHEN** /docs/* 可在主域公开，而仅映射域入口 /docs/manual/* 的目标域 /manual/42 被别的应用覆盖
- **THEN** 解析 /docs/manual/42 不返回其他应用或主域地址。绑定 docs 的菜单不能被新入口接管。

#### Scenario: 移动公开入口

- **WHEN** /shop/* 从 shop.example.com 的根挂载移动至 store.example.com/mall
- **THEN** 新解析的 /shop/orders 指向 store.example.com/mall/orders，原逻辑契约保持不变。
### Requirement: 稳定导航入口与页面实例绑定

站点 SHALL 为获批的具名页面分配站内唯一的小写 slug，绑定具体安装实例的页面入口。部署主站首页以 `mosaic://`（等价接受 `mosaic:///`）表示，不额外预留 `portal` 或 `host` 入口名，首版拒绝 `mosaic:///` 下的非根路径。入口名 SHALL 经页面目录解析，禁止当作网络主机名。解析须复用原有逻辑路径、可见性及完整首选规则，并校验候选公开地址能回到相同入口与原路径。

#### Scenario: 两个店面共用一个服务

- **WHEN** shop 和 enterprise-shop 由同一服务提供，分别批准了独立入口，管理员移动 shop 的首选位置
- **THEN** 新解析的 mosaic://shop/orders 跟随该入口，enterprise-shop 的链接不变，重复申请同名入口被拒

#### Scenario: 原入口失效

- **WHEN** 入口停用、首选失效或深链被另一应用截获
- **THEN** 只有仍由原入口承接的可公开主域地址可作全站回退。仅映射入口或已停用入口没有回退。旧绑定不得由重装的同名实例继承

### Requirement: 仅供寻址的应用逻辑路径

平台 SHALL 按需为官方与第三方分配 `/_apps/{appKey}/{entryKey}` 下的稳定逻辑路径，区分安装实例，保留动态后缀并明确静态资源归属。平台 SHALL 拒绝手工抢占、业务自声明保留根、公开挂载该根或公网直访该前缀。逻辑解析必须仍能查到获批入口。普通下划线无授权含义。

#### Scenario: 释放主站自然路径

- **WHEN** 店铺 A 已获批子域根映射，迁移受控链接、资源与必要回跳并转用隐藏逻辑路径后，B 获得主域 /shop
- **THEN** 主域 /shop 归 B，协议指向 A，直接请求隐藏路径被拒。A 子域失效时不返回 B。仅设置 mapped-only 不释放原路径

#### Scenario: 保留前缀已有占用

- **WHEN** 迁移检查发现现有业务占用 /_apps 下的路径或仍有必要交易返回依赖旧地址
- **THEN** 必须报告阻塞项并保留原配置，解决冲突前不能接管或移交路径
