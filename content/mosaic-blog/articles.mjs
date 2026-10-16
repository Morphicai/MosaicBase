/** Optional editorial content. Never imported by Setup or database migrations. */
export const articles = [
  {
    slug: 'why-mosaic-base', diagram: 'architecture',
    'zh-CN': {
      title: '为什么是 Mosaic Base：把共同能力做成基座，让业务自由组合',
      summary: '从页面、平台到独立业务，理解 Mosaic 的职责边界、数据归属与组合方式。',
      content: `<p>新产品往往从一个页面开始，随后需要登录、权限、内容、文件和配置。这些能力在不同业务里反复出现。Mosaic Base 希望把共同部分做成可以复用的基座，让开发者把时间放在业务本身。</p>
<h2>共同能力有明确的归属</h2>
<p>Mosaic 是可自部署的应用平台，CMS 是第一个内置应用。平台提供身份、权限、服务目录与 Gateway，以及文章、媒体、站点配置和多语言词条等能力。Foundation 是可共享的技术基础，不是另一个产品名。</p>
<p><img src="__DIAGRAM__" alt="Mosaic 的页面、平台和独立业务职责图" width="1200" height="720"></p>
<p>图中的层次描述职责和依赖；Logo 的三个模块不对应三个部署进程。</p>
<h2>分层让变化有地方发生</h2>
<p>页面层负责展示与交互，通过 SDK 或 HTTP 使用平台。平台层处理身份、授权、服务发现和路由。独立业务服务实现自己的规则、数据库与迁移，通过明确的接口消费共同能力。新增业务不应逐条向 Core 填业务路由，也不应直接读取平台的用户表。</p>
<p>这不是要求所有应用使用相同框架。现有 Portal 使用 Next.js；独立 Notes 参考使用自己的服务端页面和 SQLite。两者都沿平台契约接入。业务可以更换页面实现或独立发版，而身份与入口的边界仍然明确。</p>
<h2>组合依靠契约</h2>
<p>构建时，package 复用类型、SDK 和适合共享的代码；运行时，独立应用通过服务目录与 Gateway 接入。安装一个包不会自动部署服务，登记一个服务也不会把它变成主站 React 树里的组件。</p>
<p>C 端首版选择统一站点路径打开独立 Zone 页面。当前已有公开页面/API和受控管理的参考；完整的登录用户业务流程和仓库外部署体验，将按后续独立任务继续完善。</p>
<h2>可以从哪里开始</h2>
<p>先完成安装和 Setup，再用业务 SDK 读取一篇已发布文章。需要自己的业务时，阅读当前独立应用参考，确定页面入口、数据归属与权限，而后再设计业务模型。</p>
<p><a href="/docs/concepts?locale=zh-CN">阅读平台概念</a> · <a href="/docs/getting-started?locale=zh-CN">完成第一次使用</a> · <a href="/docs/examples/integrations?locale=zh-CN">查看已有应用接入</a></p>`,
    },
    'en-US': {
      title: 'Why Mosaic Base: shared capabilities, independently composed applications',
      summary: 'Understand the responsibilities, data ownership and contracts behind Mosaic’s layered application platform.',
      content: `<p>A product may begin with one page, then need sign-in, permissions, content, files and configuration. Those needs recur across businesses. Mosaic Base provides a reusable foundation so developers can spend more time on the business they are building.</p>
<h2>Give shared capabilities a clear home</h2>
<p>Mosaic is a self-hosted application platform. Its CMS is the first built-in application. The platform provides identity, permissions, a service directory and Gateway, alongside articles, media, site settings and managed translations. Foundation refers to shareable technical infrastructure, not another product name.</p>
<p><img src="__DIAGRAM__" alt="Responsibilities of Mosaic pages, platform and independent applications" width="1200" height="720"></p>
<p>The diagram describes responsibilities and dependencies. The three shapes in the logo do not represent three deployment processes.</p>
<h2>Layers give changes a place to happen</h2>
<p>The presentation layer owns rendering and interaction and consumes platform APIs through SDKs or HTTP. The platform layer handles identity, authorization, service discovery and routing. Independent services own business rules, databases and migrations. Adding a business should not require adding every business endpoint to Core or querying platform user tables directly.</p>
<p>This does not require one application framework. The Portal reference uses Next.js. Notes uses its own server-rendered pages and SQLite database. Both follow the platform contracts. An application can change its interface or release independently while keeping identity and entry boundaries explicit.</p>
<h2>Compose through contracts</h2>
<p>At build time, packages share types, SDKs and suitable reusable code. At runtime, independent applications integrate through the directory and Gateway. Installing a package does not deploy a service. Registering a service does not mount it inside the Portal’s React tree.</p>
<p>The first C-end approach uses independently rendered Zone pages under one site. Public page/API and delegated administration references already exist. Complete signed-in user workflows and the external-repository deployment experience remain separate follow-up work.</p>
<h2>Start with one real capability</h2>
<p>Install the platform, finish Setup and read a published article through the business SDK. For your own application, start with the independent reference and decide its entry points, data ownership and permissions before designing its business model.</p>
<p><a href="/docs/concepts?locale=en-US">Platform concepts</a> · <a href="/docs/getting-started?locale=en-US">Your first workflow</a> · <a href="/docs/examples/integrations?locale=en-US">Existing application integration</a></p>`,
    },
  },
  {
    slug: 'from-draft-to-reader', diagram: 'publishing',
    'zh-CN': {
      title: '一次发布如何到达用户：文章、媒体、多语言与 SDK',
      summary: '沿着一篇文章的生命周期，看看草稿隔离、图片访问和前台读取如何组成完整链路。',
      content: `<p>文章出现在博客上，是编辑、存储、发布和读取共同完成的结果。Mosaic 用同一条内容链路连接管理后台与 C 端，业务页面通过 SDK 消费已发布内容。</p>
<h2>保存与发布是两个动作</h2>
<p>编辑者填写标题、摘要、语言和正文，上传图片并将返回的媒体地址插入内容。保存草稿后，可以通过有时效的授权预览检查当前编辑版本。预览不是公开文章地址。</p>
<p><img src="__DIAGRAM__" alt="从编辑草稿、预览到发布、SDK读取与页面展示的流程" width="1200" height="720"></p>
<p>发布后产生可公开读取的版本。继续编辑下一版草稿时，访客仍然读取上一版已发布内容；再次发布才切换公开版本。撤下后，匿名列表、详情和译文入口都应遵守公开可见性规则。</p>
<h2>图片也是链路的一部分</h2>
<p>默认部署把文件放在本地持久化媒体目录。媒体库返回的是实际文件地址；发布前应检查原图字节能否公开访问，而不只看上传提示。私有媒体保留鉴权边界，公开文章不能把私有文件变成匿名可读资源。</p>
<h2>三种多语言内容分别管理</h2>
<p>文章译文是同一译文组内分别编辑和发布的文章，slug 可以不同。站点语言配置维护名称、描述与 SEO。动态词条则按 namespace、相对 key 和 locale 维护，适合搜索提示、按钮等应用文案。它们解决不同问题，切换一种不会自动翻译另外两种。</p>
<p>已有词条 API 对缺失目标译文回退到中文源文；源文也为空时省略该键。文章详情缺少译文则不显示另一种语言的正文。AI 翻译尚未接入，当前由运营者维护译文。</p>
<h2>服务端与浏览器都能读取</h2>
<p>公开 SSR 使用绝对 API 地址且不带用户身份；请求内可以合并重复读取。浏览器通过应用的同源 API 代理调用 SDK。文章 SDK 不缓存已经完成的读取；词条 SDK 默认缓存 60 秒，也可以清缓存或使用零 TTL。</p>
<p>页面切换语言会重新消费相应内容，但后台保存不会向所有已打开的应用自动推送。应用需要依据缓存策略发起下一次读取。网络失败也不等于“没有文章”，应保留明确的故障和重试反馈。</p>
<p><a href="/docs/sdk/articles?locale=zh-CN">运行文章 SDK 示例</a> · <a href="/docs/sdk/i18n?locale=zh-CN">运行 SSR 与 CSR 词条示例</a> · <a href="/docs/sdk/media?locale=zh-CN">媒体访问与使用</a></p>`,
    },
    'en-US': {
      title: 'From draft to reader: articles, media, translations and the SDK',
      summary: 'Follow a published article through editing, preview, media access and server or browser consumption.',
      content: `<p>A blog article is the result of editing, storage, publication and delivery. Mosaic connects Administration and the C-end through one content pipeline. Application pages consume the published result through the SDK.</p>
<h2>Saving and publishing are separate</h2>
<p>An editor supplies a title, summary, language and body, uploads images and inserts the returned media URLs. A time-limited authorized preview displays the current draft. That preview is not the public article URL.</p>
<p><img src="__DIAGRAM__" alt="Draft editing and preview, followed by publication, SDK reads and rendering" width="1200" height="720"></p>
<p>Publishing creates the version readers can access. While an editor works on a later draft, visitors continue to see the previous published version. Publishing again changes the public projection. Withdrawal removes public access according to the list, detail and translation visibility rules.</p>
<h2>Images are part of delivery</h2>
<p>The default deployment keeps files in a persistent local media directory. The media library returns actual file URLs. Check that public images return the expected bytes rather than trusting an upload-success message. Private media retains its authorization requirements; referencing a private file in an article does not make it public.</p>
<h2>Three kinds of multilingual content</h2>
<p>Article translations are separately edited and published members of one translation group; their slugs may differ. Site language settings maintain names, descriptions and SEO. Managed entries use a namespace, relative key and locale for application copy such as search hints. Changing one does not translate the others.</p>
<p>The translation API falls back to Chinese source text when a target is missing and omits a key if both are blank. Missing article translations do not display another language’s body. AI translation is not connected; editors currently maintain the translated content.</p>
<h2>Read on the server or in the browser</h2>
<p>Public SSR uses an absolute API address without user identity. It can deduplicate work within one request. Browser applications use a same-origin API proxy. Article reads have no completed-result TTL cache. Translation reads cache for 60 seconds by default and support explicit clearing or a zero TTL.</p>
<p>Switching language consumes the corresponding content, but saving in Administration does not push updates into every open application. Consumers must make another read according to their cache policy. A network failure is also different from an empty list and needs explicit error and retry feedback.</p>
<p><a href="/docs/sdk/articles?locale=en-US">Run the article example</a> · <a href="/docs/sdk/i18n?locale=en-US">Run SSR and CSR translation examples</a> · <a href="/docs/sdk/media?locale=en-US">Use media URLs</a></p>`,
    },
  },
  {
    slug: 'independent-apps-shared-platform', diagram: 'integration',
    'zh-CN': {
      title: '业务如何接入 Mosaic：独立应用，共享平台能力',
      summary: '以现有 Notes 参考为起点，理解服务目录、Gateway、公开 Zone 和受控管理入口。',
      content: `<p>独立业务接入的起点，是明确自己拥有什么、需要平台提供什么。Mosaic Notes 提供了一个可运行参考：应用拥有自己的 SQLite 文件、版本迁移和发布规则，平台提供路由、身份与受控管理接入。</p>
<h2>先独立运行，再登记入口</h2>
<p>应用在自己的进程中启动，声明健康检查与能力摘要。平台服务目录保存 scope、目标、启停和权限等接入配置。Gateway 依据登记转发页面与 API；应用自己的业务路由仍由应用实现。</p>
<p><img src="__DIAGRAM__" alt="独立应用通过服务目录和Gateway接入公开页面与受控管理的流程" width="1200" height="720"></p>
<p>当前目录一行只有一种入口类型。Notes 用两条登记指向同一个后端：公开 Zone 提供页面/API，独立管理入口加载管理页面。目录变更的发现有缓存时限；Gateway 转发仍会检查当前启停状态。</p>
<h2>公开页面与管理操作有不同边界</h2>
<p>公开页面只读取已发布记录。受控管理通过平台签发的短期、服务限定身份操作；服务端仍分别检查读写权限。菜单可见只是入口提示，不能代替业务授权，也不能把主管理员凭据交给子应用。</p>
<p>服务只获得自己的派生密钥。应用校验 Gateway 上下文和身份的目标范围，不信任浏览器伪造的同名 Header。业务数据留在自己的数据库，重复安装与进程重启应保留已有数据。</p>
<h2>统一路径，保持独立页面</h2>
<p>C 端首版选择 Zone：用户在统一站点路径下打开独立业务页面。应用可使用 SDK 读取站点名称、词条和适用身份能力，自行维护页面交互。公开同源页面不是不可信 JavaScript 的安全沙箱。</p>
<p>当前 Notes 验证了管理发布、公开读取、权限拒绝、重启和停用。C 端登录用户写入自己的业务数据，以及完整的仓库外部署/package体验，是后续独立交付工作，本文不将它们描述为已交付。</p>
<h2>用一个真实任务检验接入</h2>
<p>先按当前指南运行参考，再经管理入口创建草稿并发布，从平台路径读取页面与 API，确认无写权限时被拒绝，最后重启应用并停用入口。这样可以检查路由、身份和数据持久化是否一起工作。</p>
<p><a href="/docs/examples/integrations?locale=zh-CN">阅读当前接入步骤</a> · <a href="/docs/sdk/server?locale=zh-CN">理解服务端身份</a> · <a href="/docs/guides/deployment?locale=zh-CN">部署与持久化</a></p>`,
    },
    'en-US': {
      title: 'Independent applications, shared platform capabilities',
      summary: 'Use the existing Notes reference to understand the directory, Gateway, public Zones and delegated administration.',
      content: `<p>Integration starts with deciding what an application owns and what it needs from the platform. Mosaic Notes is a runnable reference: it owns its SQLite file, versioned migrations and publication rules while the platform supplies routing, identity and controlled administration.</p>
<h2>Run independently, then register entry points</h2>
<p>An application starts in its own process and exposes health and capability information. The platform directory records its scope, targets, enablement and access settings. Gateway forwards page and API requests from that registration. Business routes remain the application’s responsibility.</p>
<p><img src="__DIAGRAM__" alt="An independent application joins public pages and delegated administration through the directory and Gateway" width="1200" height="720"></p>
<p>Each current directory row has one entry type. Notes registers two entries targeting the same backend: a public Zone for pages/APIs and an administration entry for its management interface. Discovery uses a cache window, but forwarding still checks current enablement.</p>
<h2>Separate public reads from administration</h2>
<p>Public pages expose published records only. Administration uses short-lived identities limited to the target service. The backend separately checks read and write permissions. A visible menu is an entry hint, not business authorization, and the platform administrator credential must not be passed to an application.</p>
<p>A service receives only its own derived secret. It verifies the signed Gateway context and identity audience rather than trusting browser-supplied headers. Business data stays in its database, and repeated installation or process restarts must preserve it.</p>
<h2>One site, independent pages</h2>
<p>The first C-end approach uses Zones: visitors open independently rendered application pages under one site. An application can consume site branding, translations and appropriate identity capabilities through SDKs while owning its interaction. A same-origin public page is not a sandbox for untrusted JavaScript.</p>
<p>The current Notes reference verifies management publication, public reads, permission denial, restart and disablement. Signed-in users writing their own C-end business data and the complete external-repository/package delivery experience belong to follow-up delivery work. They are not described here as shipped features.</p>
<h2>Check integration with a real task</h2>
<p>Run the reference using the current guide. Create a draft through its management entry, publish it, read the page and API through the platform, check that a read-only user cannot write, then restart the application and disable its entry. This checks routing, identity and persistence together.</p>
<p><a href="/docs/examples/integrations?locale=en-US">Current integration steps</a> · <a href="/docs/sdk/server?locale=en-US">Service identity</a> · <a href="/docs/guides/deployment?locale=en-US">Deployment and persistence</a></p>`,
    },
  },
];
