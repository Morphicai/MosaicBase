import { examples, type ExampleId } from './examples';

export type DocLocale = 'zh-CN' | 'en-US';
export type Copy = Record<DocLocale, string>;
export const t = (zh: string, en: string): Copy => ({ 'zh-CN': zh, 'en-US': en });
export type DocSection = {
  id: string; title: Copy; paragraphs?: Copy[]; items?: Copy[];
  example?: ExampleId; command?: string; live?: 'articles' | 'i18n-server' | 'i18n-client';
  links?: { href: string; label: Copy }[];
};
export type Document = { id: string; path: string; group: string; title: Copy; summary: Copy; sections: DocSection[] };
const link = (href: string, zh: string, en: string) => ({ href, label: t(zh, en) });
const section = (id: string, title: Copy, paragraphs: Copy[], extra: Partial<DocSection> = {}): DocSection => ({ id, title, paragraphs, ...extra });

export const groups = {
  start: t('开始使用', 'Getting started'),
  sdk: t('平台能力与 SDK', 'Capabilities and SDKs'),
  guides: t('开发与部署', 'Development and deployment'),
  examples: t('实际示例', 'Working examples'),
} as const;

export const documents: Document[] = [
  {
    id: 'overview', path: '/docs', group: 'start', title: t('在 Mosaic Base 上构建应用', 'Build on Mosaic Base'),
    summary: t('可自部署的应用平台：共享身份、权限与接入能力，让业务拥有自己的页面和数据。', 'A self-hosted application platform with shared identity, permissions and integration, while applications own their pages and data.'),
    sections: [
      section('what-is-mosaic', t('平台提供什么', 'What the platform provides'), [
        t('Mosaic Base 简称 Mosaic。CMS 是首个内置应用，已有文章发布、媒体、站点配置、多语言词条、认证与服务管理。Foundation 指可共享的技术基础，不是产品名。', 'Mosaic Base, or Mosaic, includes a CMS as its first built-in application: article publication, media, site settings, managed translations, authentication and service management. Foundation describes shareable infrastructure, not the product name.'),
        t('当前提供独立Shell、参考站点与仅服务端Portal；Notes通过自有MF完成真实用户私有CRUD，并保留公开发布与受控管理。仓库外应用/package交付仍单独验收。', 'The independent Shell, reference site and server-only Portal are available. Notes uses its own MF SDK for private user CRUD while retaining publication and delegated management. External application/package delivery is qualified separately.'),
      ]),
      section('choose-a-path', t('按任务开始', 'Choose your task'), [t('先完成安装和 Setup，再发布一篇文章并通过 SDK 读取。已有平台时可以直接进入相应能力章节。', 'Install and complete Setup, then publish an article and read it through the SDK. If your platform is already running, go directly to the capability you need.')], { links: [link('/docs/installation', '安装平台', 'Install the platform'), link('/docs/getting-started', '第一次使用', 'Your first workflow'), link('/docs/sdk', '选择 SDK', 'Choose an SDK'), link('/docs/examples/integrations', '了解现有应用接入', 'Existing application integration')] }),
      section('delivery-status', t('版本与支持范围', 'Version and support'), [t('当前尚未公开发布 v0.1.0-alpha；使用你有权限访问的源码版本。默认生产组合为 Linux arm64、SQLite 和本地媒体，认证状态保存在数据库；Redis 可选。未验证组合和后续计划不会自动成为支持承诺。', 'v0.1.0-alpha has not been publicly released. Use a source version you can access. The default production combination uses Linux arm64, SQLite and local media, with authentication state in the database. Redis is optional. Other combinations and future plans are not automatically supported.')]),
    ],
  },
  {
    id: 'getting-started', path: '/docs/getting-started', group: 'start', title: t('完成第一次内容发布', 'Your first publishing workflow'),
    summary: t('从首次初始化到后台编辑，再到实际的公开页面与 SDK 读取。', 'From first-time Setup to editing, public pages and an actual SDK read.'),
    sections: [
      section('setup', t('1. 初始化并登录', '1. Set up and sign in'), [t('先按安装页启动 Core、Portal 和后台，默认不需要 Redis。打开后台 /setup，填写站点名称及自己的管理员账号和密码，完成后用真实验证码登录。已经安装的实例不需要重复 Setup。', 'Start Core, Portal and Administration using the installation guide. Redis is optional. Open Administration /setup, enter a site name and your own administrator credentials, then sign in with the actual captcha. An installed instance does not need Setup again.')], { links: [link('/docs/installation', '查看安装步骤', 'Installation steps')] }),
      section('publish', t('2. 编辑、预览与发布', '2. Edit, preview and publish'), [t('在后台「分类」选择或建立内容分类。打开「文章」，填写标题、slug、语言、摘要和正文。图片先上传到媒体库，选择公开图片插入正文或封面。保存草稿，检查授权预览，再点击发布。', 'Choose or create a category in Administration. In Articles, provide a title, slug, language, summary and body. Upload images to Media, choose a public image for the body or cover, save the draft, inspect the authorized preview and publish.'), t('打开 /{language}/blog/{slug}。下一版只保存草稿时，公开页面仍显示上次发布版本；撤下后匿名详情返回404。', 'Open /{language}/blog/{slug}. Saving a later draft keeps the previous publication public; withdrawal makes the anonymous detail return 404.')]),
      section('read', t('3. 通过 SDK 读取', '3. Read through the SDK'), [t('标准Compose为默认站点创建初始MF映射；源码开发或自定义应用先构建并登记所选模块。浏览器通过Shell取得SDK并使用同源/api；Node按服务身份读取bootstrap，为每次读取建立并释放Shell。', 'Standard Compose initializes the reference mappings. Source development and custom applications build and register their selected modules. Browsers obtain SDKs from Shell using same-origin /api; Node reads authorized bootstrap and creates/disposes a Shell for each read.')], { example: 'browser', links: [link('/docs/sdk/articles', '查看实时文章结果', 'Live article results'), link('/docs/sdk', 'SDK 构建与选择', 'Build and choose SDKs')] }),
      section('translate', t('4. 添加另一种语言', '4. Add another language'), [t('在站点配置启用语言，在文章编辑器创建对应译文，分别编辑并发布。动态词条在「多语言词条」维护，两者不是同一种数据。', 'Enable the language in Site settings, create an article translation, and edit and publish it separately. Managed application copy lives in Translations; it is a different data model.')], { links: [link('/docs/sdk/i18n', '词条 SSR/CSR 演示', 'Translation SSR/CSR demo')] }),
    ],
  },
  {
    id: 'installation', path: '/docs/installation', group: 'start', title: t('安装与首次初始化', 'Installation and Setup'),
    summary: t('使用当前源码构建默认 Compose 组合，配置持久化和首次登录。', 'Build the default Compose deployment from current source, configure persistence and complete first sign-in.'),
    sections: [
      section('requirements', t('准备条件', 'Prerequisites'), [t('需要 Git、Docker 与 Compose，以及当前源码的访问权限。宿主不需要单独安装数据库。当前默认组合是 Core、Portal 和 mosaic-admin；SQLite、认证状态与媒体通过命名卷持久化，无需 Redis。', 'You need Git, Docker with Compose, and access to the source version. A separate host database is unnecessary. The default combination is Core, Portal and mosaic-admin. SQLite, authentication state and media persist in named volumes without Redis.')]),
      section('start', t('构建并启动', 'Build and start'), [t('取得源码并复制生产模板。用本地受保护编辑器填写模板要求的独立随机密钥及真实访问地址，再启动。仓库没有默认管理员密码。', 'Obtain the source and copy the production template. Use a protected local editor to configure independent random secrets and actual origins before starting. There is no default administrator password.')], { command: 'git clone https://github.com/Morphicai/morphixai-cms.git mosaic-base\ncd mosaic-base\ncp .env.cms.example .env\n# Configure the required secrets and origins locally.\ndocker compose -f docker-compose.cms.yml up -d --build' }),
      section('origins', t('访问与初始化', 'Access and initialize'), [t('默认本机入口为 Portal http://localhost:8086 和后台 http://localhost:8090。Core 不默认暴露在生产宿主。打开后台 /setup 创建自己的账号；初始化成功后用实际验证码登录。', 'Default local origins are Portal http://localhost:8086 and Administration http://localhost:8090. Production Core is not exposed on the host by default. Create your own account at Administration /setup, then sign in with the actual captcha.'), t('修改域名时同步配置 MOSAIC_ADMIN_PUBLIC_URL、MOSAIC_PORTAL_PUBLIC_URL、SITE_PUBLIC_URL 与认证 origin。正式公网登录使用 HTTPS；HTTP IP 下的 Cookie 行为不作为生产认证承诺。', 'When changing domains, align MOSAIC_ADMIN_PUBLIC_URL, MOSAIC_PORTAL_PUBLIC_URL, SITE_PUBLIC_URL and the authentication origin. Use HTTPS for public sign-in; HTTP IP Cookie behavior is not a production authentication guarantee.')]),
      section('persistence', t('保留数据与密钥', 'Preserve data and secrets'), [t('默认数据库、媒体和日志使用各自命名卷；认证状态保存在数据库，可选 Redis 使用独立卷。停止并重建时保留卷，不使用 down -v。密钥也要保持一致，尤其是加密与标识查找密钥。卷重建已验证，完整跨实例备份恢复仍延期。', 'Database, media and logs use named volumes. Authentication state persists in the database; optional Redis uses its own volume. Preserve them when rebuilding; do not use down -v. Keep encryption and identifier-lookup secrets unchanged. Volume-preserving rebuilds are tested; complete cross-instance backup and recovery remain deferred.')], { command: 'docker compose -f docker-compose.cms.yml logs --tail=100 core\ndocker compose -f docker-compose.cms.yml down\ndocker compose -f docker-compose.cms.yml up -d', links: [link('/docs/guides/deployment', '部署与排障', 'Deployment and troubleshooting')] }),
    ],
  },
  {
    id: 'concepts', path: '/docs/concepts', group: 'start', title: t('分层与组合', 'Layers and composition'),
    summary: t('理解页面、平台和独立业务的职责，以及 SDK、package 和运行时应用的区别。', 'Understand presentation, platform and business responsibilities, and how SDKs, packages and runtime applications relate.'),
    sections: [
      section('layers', t('三个职责边界', 'Three responsibility boundaries'), [], { items: [t('L0接入：Shell装配MF能力；参考站点与业务拥有页面和SSR；Portal仅负责服务端API/Zone/Cookie接入，后台维护当前配置。', 'L0 integration: Shell composes MF capabilities; the reference site and businesses own pages/SSR; Portal handles server-side API/Zone/Cookie ingress, and Administration maintains configuration.'), t('L1 平台：身份、权限、服务目录、Gateway 与共享能力；不承载每个应用的业务模型。', 'L1 platform: identity, permissions, directory, Gateway and shared capabilities, without owning every application’s business model.'), t('L2 独立业务：自己的业务规则、数据、迁移和发布节奏；经 SDK/HTTP 使用平台。', 'L2 business: independent rules, data, migrations and release cycles, consuming the platform over SDK/HTTP.')] }),
      section('composition', t('两种复用方式', 'Two forms of reuse'), [t('package 是构建时依赖，复用代码和类型；应用是独立运行单元，通过服务目录和 Gateway 接入。C端首版沿用 Zone，在统一站点路径下打开独立页面。', 'A package shares code and types at build time. An application is an independent runtime unit integrated through the directory and Gateway. The first C-end approach uses Zone pages under one site.'), t('能力MF通过当前应用映射加载SDK；同页业务微前端继续延期。管理iframe使用受控管理协议，公开Zone建立独立文档/runtime并复用C端身份；同源Zone不是不可信脚本沙箱。', 'Capability MF loads SDKs through application mappings; same-page business microfrontends remain deferred. Management iframes use delegated identities, while a Zone starts a separate document/runtime with client identity. A same-origin Zone is not an untrusted-script sandbox.')]),
      section('ownership', t('数据与身份归属', 'Data and identity ownership'), [t('独立应用不读取平台Entity或共享平台业务表。平台身份通过接口验证，应用继续检查自己的资源归属和读写权限。菜单隐藏不能替代服务端授权。', 'Independent applications do not import Core entities or share platform business tables. They verify platform identity over APIs and still authorize their own resources and operations. Hidden menus do not replace backend authorization.')], { links: [link('/docs/examples/integrations', '现有应用参考', 'Existing application reference'), link('/docs/sdk/server', '服务端身份 SDK', 'Server identity SDK')] }),
    ],
  },
  {
    id: 'sdk', path: '/docs/sdk', group: 'sdk', title: t('选择与构建 SDK', 'Choose and build SDKs'),
    summary: t('按调用环境选择能力包；现有 @mosaic-base 名称保持当前接口，产品名称是 Mosaic Base。', 'Choose packages by runtime and capability. Existing @mosaic-base identifiers remain current interfaces; the product is Mosaic Base.'),
    sections: [
      section('packages', t('包与职责', 'Packages and responsibilities'), [], { items: [t('@mosaic-base/shell：按映射提供运行 SDK。client-sdk 组织站点/文章/词条等 MF 的实现与类型，应用不静态打包默认 SDK。', '@mosaic-base/shell resolves runtime SDKs by mapping. client-sdk contains domain MF implementations/types; applications do not statically bundle a default SDK.'), t('auth.client 由选定的 Auth MF 提供，浏览器与请求级 Node 实例分开；AuthUI 显式接收该实例。', 'The selected Auth MF provides auth.client with separate browser/request-scoped Node instances. AuthUI receives that explicit instance.'), t('@mosaic-base/server-sdk：Node服务身份、自省和服务间调用；@mosaic-base/platform-client：服务端文件上传、短链和环境能力。', '@mosaic-base/server-sdk: Node identity, introspection and service calls. @mosaic-base/platform-client: server-side uploads, short links and environment capabilities.'), t('@mosaic-base/admin-embed：受控管理页面的握手、上下文变化和短期身份续期。', '@mosaic-base/admin-embed: delegated administration handshake, context changes and short-lived identity renewal.')] }),
      section('build', t('当前安装来源', 'Current installation source'), [t('当前使用源码仓库内workspace包及实际构建制品，不能假设这些名称已有可用的公共npm版本。仓库外应用/package完整交付流程尚待完善；此处提供当前可验证的仓库内用法。', 'Use workspace packages and actual build artifacts from this source version. Do not assume these names have available public npm releases. Complete external application/package delivery is still being developed; this guide documents currently verifiable workspace usage.')], { command: 'pnpm --version  # pinned: 9.15.4\npnpm install --frozen-lockfile\npnpm --filter @mosaic-base/common build\npnpm --filter @mosaic-base/brand build\npnpm --filter @mosaic-base/permission build\npnpm --filter @mosaic-base/server-sdk build\npnpm --filter @mosaic-base/site-contract build\npnpm --filter @mosaic-base/shell build:mf\npnpm --filter @mosaic-base/client-sdk build:mf\npnpm --filter @mosaic-base/auth-sdk build:mf\npnpm --filter @mosaic-base/auth-ui build\npnpm --filter @mosaic-base/permission build\npnpm --filter @mosaic-base/server-sdk build\npnpm --filter @mosaic-base/platform-client build' }),
      section('runtimes', t('浏览器与服务端', 'Browser and server'), [t('浏览器使用同源 /api。SSR需要绝对API地址；公开读取不携带访客Cookie，认证客户端则按每个请求创建。服务密钥与server-sdk/platform-client不进入浏览器包。', 'Browsers use same-origin /api. SSR needs an absolute API URL. Public readers carry no visitor Cookie, while authenticated clients are created per request. Service secrets and server-sdk/platform-client stay out of browser bundles.')], { example: 'server' }),
    ],
  },
  {
    id: 'site', path: '/docs/sdk/site', group: 'sdk', title: t('站点配置 SDK', 'Site configuration SDK'),
    summary: t('读取通用品牌、SEO与语言配置，明确缺译文的回退。', 'Read common branding, SEO and language configuration with explicit missing-copy fallback.'),
    sections: [
      section('read-site', t('读取公开配置', 'Read public configuration'), [t('GET /api/public/site?language=en-US 返回按语言解析的公开配置。省略language使用站点默认语言；不暴露管理字段或秘密。', 'GET /api/public/site?language=en-US returns resolved public settings. Omitting language uses the site default, without exposing administrative fields or secrets.')], { example: 'site' }),
      section('fallback', t('理解回退与缓存', 'Fallback and caching'), [t('已启用语言没有站点文案时，整份copy回退到默认语言，copyMissing=true，language为实际文案语言。未启用语言被拒绝。SDK仅合并进行中的相同请求，不缓存已完成配置。', 'An enabled language with no site copy falls back as a whole to the default: copyMissing=true and language identifies the actual copy. Disabled languages are rejected. The SDK deduplicates in-flight reads without caching completed settings.'), t('站点配置只承担名称/描述、Logo、公开地址、SEO及语言。演示站导航、首页编排和页脚内容由应用维护。', 'Site settings own names/descriptions, Logo, public URL, SEO and languages. Applications own navigation, homepage composition and footer content.')]),
    ],
  },
  {
    id: 'articles', path: '/docs/sdk/articles', group: 'sdk', title: t('文章发布与读取', 'Published articles'),
    summary: t('使用当前SDK读取已发布文章，区分404、故障与草稿。', 'Read published articles through the current SDK and distinguish missing content, outages and drafts.'),
    sections: [
      section('article-contract', t('公开读取契约', 'Public read contract'), [t('ArticleSDK.list按language、页码、分类和关键词读取已发布列表。getBySlug必须配合语言；slug只在语言内唯一。getById/getBySlug仅HTTP404返回null，网络/5xx/无效响应抛错。', 'ArticleSDK.list reads published results by language, page, category and keyword. Pair getBySlug with a language; a slug is unique within that language. getById/getBySlug return null only for HTTP 404 and throw for network, 5xx or malformed responses.')], { example: 'articles' }),
      section('editing-safety', t('安全编辑和授权预览', 'Safe editing and authorized preview'), [t('后台保存追加内容快照，以编辑修订检查冲突；发布必须指定确认过的版本。旧页面收到冲突会保留输入，比较后明确选择是否加载服务器版本，不能自动覆盖他人的修改。', 'Administration saves append content snapshots and compare the editing revision. Publication names the confirmed version. Stale pages retain input and offer comparison and explicit server adoption, without automatically overwriting another editor.'), t('授权预览绑定文章、快照和语言，后续保存不会改变其正文。历史快照清理后提示重新生成；凭据不包含管理员会话。公开SDK仍只返回已发布版本。', 'Authorized preview binds the article, snapshot and language, so later saves do not change its body. A removed snapshot asks for a new link. Preview credentials contain no administrator session; public SDK reads still return published versions only.')]),
      section('publication', t('发布、译文与缓存', 'Publication, translations and cache'), [t('草稿与公开版本隔离。保存下一版草稿不会替换已发布内容，发布才更新，撤下后匿名不可读。translations只列已发布译文及各自slug；文章详情缺译文不回退到另一种语言。', 'Drafts are separate from public versions. Saving a later draft does not replace publication; publishing updates it and withdrawal removes anonymous access. translations lists published peers and their slugs. Missing article translations do not fall back to another language.'), t('文章SDK仅合并进行中的相同读取，没有已完成结果的TTL缓存。列表失败不会被转换为空列表。', 'ArticleSDK only deduplicates identical in-flight reads and has no completed-result TTL cache. List failures never become successful empty lists.')]),
      section('live-articles', t('实时 SDK 结果', 'Live SDK results'), [t('本区域由服务器使用实际公开SDK读取当前语言最近的已发布文章，不读取草稿。', 'This section uses the actual public SDK on the server to read recent publications in the selected language, without drafts.')], { live: 'articles' }),
    ],
  },
  {
    id: 'i18n', path: '/docs/sdk/i18n', group: 'sdk', title: t('多语言词条：后台维护，前台使用', 'Translations: manage once, consume through the SDK'),
    summary: t('同一套词条API支持真实SSR和CSR，缓存与回退由契约明确。', 'One translation API supports real SSR and CSR with explicit cache and fallback rules.'),
    sections: [
      section('managed-entries', t('维护词条', 'Manage entries'), [t('在后台「多语言词条」选择portal命名空间，创建blog.searchPlaceholder并填写中英译文。GET /api/i18n/portal?locale=en-US返回{code:200,data:{namespace,locale,messages}}，key相对于namespace，不重复加portal前缀。', 'In Translations, select the portal namespace and create blog.searchPlaceholder with Chinese and English copy. GET /api/i18n/portal?locale=en-US returns {code:200,data:{namespace,locale,messages}}. Keys are relative to the namespace, without a repeated portal prefix.')], { example: 'i18n' }),
      section('server-example', t('服务端渲染（SSR）', 'Server rendering (SSR)'), [t('以下值由服务器读取，原始HTML即包含当前词条；服务端读取器TTL为0。', 'The server reads the value below, so the original HTML contains current copy. This server reader uses TTL0.')], { live: 'i18n-server' }),
      section('browser-example', t('客户端渲染（CSR）', 'Client rendering (CSR)'), [t('以下组件独立发起匿名请求，使用默认60秒SDK缓存；可以切换语言、显式刷新所选语言或失败后重试。', 'This component makes its own anonymous request with the default 60-second SDK cache. Switch language, explicitly refresh that locale or retry after failure.')], { live: 'i18n-client' }),
      section('cache-and-fallback', t('缓存、回退与导入', 'Cache, fallback and import'), [t('目标译文为空时回退zh-CN源文；源文也为空则省略键。namespace不存在返回404，请求故障不缓存为成功空数据，应用可用内置文案兜底。', 'Blank target copy falls back to the zh-CN source; wholly blank keys are omitted. Missing namespaces return 404. Request failures are not cached as successful empty data, allowing built-in application fallback.'), t('SDK缓存按namespace/locale隔离，支持cacheTtlMs、clearCache及只刷新当前词条域的refresh(namespace, locale)。后台保存不会向所有已打开应用推送更新。导出JSON可回导，merge填空，replace覆盖同名键而保留未列出的键。AI翻译等待后续Agent能力。', 'SDK caches are isolated by namespace/locale, with cacheTtlMs, clearCache and scoped refresh(namespace, locale). Saving in Administration does not push into every open application. Exported JSON can be imported: merge fills blanks; replace updates matching keys and preserves unlisted ones. AI translation awaits later Agent work.')]),
    ],
  },
  {
    id: 'auth', path: '/docs/api/auth', group: 'sdk', title: t('认证 SDK 与登录 UI', 'Authentication SDK and UI'),
    summary: t('认证独立于业务SDK，以项目已发布配置决定实际登录方式。', 'Authentication is separate from the business SDK and follows the project’s published configuration.'),
    sections: [
      section('auth-client', t('发现与发起登录', 'Discover and begin sign-in'), [t('先用getConfig读取Realm已发布方式，再按connectionKey调用begin。依据返回mode渲染form、跳转redirect或使用本地注册的custom-ui。不要按供应商名称硬编码完整流程。', 'Read published Realm methods with getConfig, then begin using the selected connectionKey. Render form, redirect or locally registered custom-ui according to mode. Do not hard-code an entire flow by provider name.')], { example: 'auth' }),
      section('auth-ui', t('使用 React 登录面板', 'Use the React sign-in panel'), [t('AuthProvider/AuthPanel负责配置、方式选择、表单/跳转及可信会话交接。上游供应商是否可用由真实配置和发布决定；展示扩展协议不等于已完成所有真实云授权。', 'AuthProvider/AuthPanel handle configuration, method selection, form/redirect and verified session handoff. Real configuration and publication determine provider availability. Extension protocols do not imply all cloud authorizations are tested.')], { example: 'authUi' }),
      section('auth-server', t('服务端按请求创建', 'Create server clients per request'), [t('平台会话保存在HttpOnly Cookie。服务器只转发本次请求Cookie，客户端不能自行读取或持久化令牌。SDK的只读服务端客户端不负责写Cookie，续期由宿主可写响应边界完成。', 'Platform sessions use HttpOnly Cookies. Servers forward only the current request’s Cookie, and browser code must not read or persist tokens. The read-only server client does not write Cookies; refresh belongs in the host’s writable response boundary.')], { example: 'authServer' }),
      section('auth-errors', t('正确处理状态', 'Handle state correctly'), [t('getUser验证平台会话；网络失败使用unavailable，不能当作退出成功。关联账号、换绑和投递需要相应证明及真实渠道，不以刷新令牌代替近期认证。', 'getUser verifies the platform session. Network failures mean unavailable, not a confirmed sign-out. Account linking, identifier replacement and delivery require the relevant proof and real channels; a refresh token is not recent authentication.')], { links: [link('/auth', '打开当前登录界面', 'Open the current sign-in page')] }),
    ],
  },
  {
    id: 'media', path: '/docs/sdk/media', group: 'sdk', title: t('媒体访问与使用', 'Media access and usage'),
    summary: t('上传、预览、复制地址与公开文章消费，区分用户身份和服务身份。', 'Upload, preview, copy URLs and consume public article images while keeping user and service identity distinct.'),
    sections: [
      section('media-admin', t('从媒体库到正文', 'From the library to an article'), [t('后台媒体库支持上传、图片预览、详情与复制URL，文章编辑器可插入已登记图片。默认上传是私有，面向公开正文的图片应明确选择公开访问。', 'Administration supports uploads, image preview, details and URL copying, and the editor inserts registered images. Uploads default to private; explicitly select public access for images intended for public articles.'), t('默认local适配器保存到持久化媒体目录；图片URL经平台文件访问入口读取真实字节。删除被文章或配置引用的文件会被拒绝，先移除引用。', 'The default local adapter stores files in the persistent media directory. Image URLs serve actual bytes through platform file endpoints. Deletion of files referenced by articles or settings is refused until references are removed.')]),
      section('media-server', t('从业务服务上传', 'Upload from a business server'), [t('PlatformClient上传需要发起用户的clientAccessToken及相应资源权限，不是任意服务token。SDK保留服务端边界；浏览器常规上传经应用自己的受控接口。', 'PlatformClient upload requires the initiating user’s clientAccessToken and resource permission, not an arbitrary service token. Keep this SDK server-side; browser uploads go through the application’s controlled endpoint.')], { example: 'media' }),
      section('media-connections', t('多连接与上传用途', 'Connections and upload purposes'), [t('管理员在「存储」添加连接，保存候选→测试→明确应用，再选择默认或用途规则。普通媒体、文章图片、站点品牌图和客户端私有媒体可分别路由；切换默认后历史图片仍从原连接读取。业务不提交厂商、桶或物理对象键，也无需引入云厂商浏览器SDK。', 'In Storage, administrators add a connection, save a candidate, test and explicitly apply it, then choose default or purpose rules. Media, article images, site branding and private client media can use different connections. Historical images keep their original connection when the default changes. Applications send no provider, bucket or physical object key and need no cloud browser SDK.'), t('一次用户上传持有一个UUID uploadId，显式重试复用同一值。成功结果提供storageId/storageName、ready状态及认证contentUrl；私有图片通过downloadFile使用当前用户会话读取。待清理、冲突和未知结果均明确返回，不自动切换存储或重放写入。', 'Keep one UUID uploadId per user operation and reuse it for an explicit retry. Confirmed results include storageId/storageName, ready status and authenticated contentUrl; downloadFile reads private bytes with the current user session. Cleanup, conflict and unknown outcomes remain explicit, without automatic storage fallback or write replay.')]),
      section('media-public', t('发布后验证访问', 'Verify access after publishing'), [t('检查公开URL返回实际图片字节和正确类型，并在匿名文章页面显示。私有媒体文件需要授权；复制路径或在正文引用都不会提升它的访问权限。', 'Check that the public URL returns the expected image bytes and content type and renders in an anonymous article. Private media files require authorization; copying a path or referencing it in content does not elevate access.')]),
    ],
  },
  {
    id: 'server', path: '/docs/sdk/server', group: 'sdk', title: t('服务身份与管理嵌入 SDK', 'Service identity and admin embedding'),
    summary: t('使用当前服务端与管理嵌入协议，保持目标范围及权限边界。', 'Use the current server and administration protocols with explicit audience and permission boundaries.'),
    sections: [
      section('service-identity', t('服务自己的身份', 'The service’s own identity'), [t('server-sdk使用本服务派生密钥签发绑定serviceKey的服务身份，并通过平台自省验证。getServiceToken的参数是目标audience，不是另一个签发者。服务只获得自己的密钥，不获得平台主密钥。', 'server-sdk signs identities bound to serviceKey using that service’s derived secret and verifies them through platform introspection. getServiceToken takes a target audience, not another issuer. Services receive their own secret, never the platform master.')], { example: 'service' }),
      section('admin-embed', t('受控管理页面', 'Delegated management pages'), [t('管理页经宿主握手获得120秒、服务限定身份，业务后端继续检查每个操作的读写权限。初始握手和续期失败都必须停止受保护操作。主题和语言通过上下文订阅同步。', 'Management pages receive a 120-second service-scoped identity through the host handshake. Their backend still authorizes each operation. Failed initialization or renewal must stop protected actions; context subscriptions synchronize theme and language.')], { example: 'embed' }),
      section('planes', t('入口与缓存', 'Planes and caching'), [t('公开页面/API、管理与内部调用分别使用对应Gateway Plane。子应用校验签名上下文，不信任客户端自填Header。自省缓存不能超过身份有效期；需要即时反映停用或撤权时用cacheTtlMs:0。', 'Public page/API, administration and internal calls use their matching Gateway planes. Applications verify signed context rather than client-supplied headers. Introspection cache cannot outlive identity; use cacheTtlMs:0 when disablement or revocation must be checked immediately.')]),
    ],
  },
  {
    id: 'users', path: '/docs/api/users', group: 'sdk', title: t('用户、会话与权限边界', 'Users, sessions and authorization'),
    summary: t('区分运营账号、C端用户、服务身份和业务资源归属。', 'Distinguish administration accounts, C-end users, service identities and ownership of business resources.'),
    sections: [
      section('identities', t('谁在执行操作', 'Who performs the operation'), [t('运营账号由后台用户/角色管理；C端用户由Auth项目与身份目录管理；服务身份表示调用的服务。三者不能用同一个令牌或权限集合互相替代。', 'Administration accounts use users/roles, C-end users use Auth projects and identity directories, and service identities identify callers. Their tokens and permissions are not interchangeable.')]),
      section('client-user', t('读取当前 C 端用户', 'Read the current C-end user'), [t('前台通过AuthSDK.getUser读取经过平台验证的资料，不请求后台用户列表。服务端按请求创建客户端，业务仍检查用户能访问哪些自己的数据。', 'Use AuthSDK.getUser for a platform-verified profile, not the administrative user list. Create server clients per request and separately authorize which business resources the user owns.')], { example: 'authServer' }),
      section('authorization', t('权限由服务端执行', 'Authorization is enforced server-side'), [t('后台角色使用namespace:resource:action权限码。按钮或菜单显隐只改善体验，写接口仍必须拒绝越权。停用账号、改密和会话撤销按当前认证策略生效。', 'Administrative roles use namespace:resource:action codes. Buttons and menus improve usability, while write endpoints must still reject unauthorized requests. Account disablement, password changes and revocation follow the current authentication policy.')], { links: [link('/docs/api/auth', '使用AuthSDK', 'Use AuthSDK'), link('/docs/guides/security', '安全边界', 'Security boundaries')] }),
    ],
  },
  {
    id: 'data', path: '/docs/api/data', group: 'sdk', title: t('内容、集合与动态数据', 'Content, collections and dynamic data'),
    summary: t('选择适合数据模型的现有能力，独立业务继续拥有自己的数据。', 'Choose current capabilities that fit the data model while independent businesses retain their own data.'),
    sections: [
      section('content-models', t('从业务需求选择模型', 'Choose a model from the requirement'), [t('长正文与发布/译文使用ArticleSDK。通用站点品牌使用SiteSDK，应用词条使用I18nSDK。不要把页面布局、任意业务字段都塞进站点配置。', 'Use ArticleSDK for long-form content with publication and translations, SiteSDK for common branding, and I18nSDK for application copy. Do not put page composition or arbitrary business fields into site settings.')]),
      section('collections', t('已有集合与动态内容', 'Existing collection and dynamic readers'), [t('参考应用通过 content.dynamic 消费已有字典内容。CollectionSDK 仍是内部实现与类型，本次没有默认装配一个没有消费者的集合 MF；按实际业务再接入。', 'The reference app consumes dictionary content through content.dynamic. CollectionSDK remains an internal implementation/type; this composition does not load a collection MF without a consumer. Add it when a real application needs it.')], { links: [link('/docs/sdk/articles', '文章', 'Articles'), link('/docs/sdk/site', '站点', 'Site settings'), link('/docs/sdk/i18n', '词条', 'Translations')] }),
      section('business-data', t('应用自己的模型', 'Application-owned models'), [t('需要业务事务、自己的资源权限与生命周期时，应用维护自己的数据库和迁移，经SDK/HTTP使用平台能力。不要复制Core Entity或共用平台业务表。', 'For business transactions, ownership rules and independent lifecycles, maintain an application database and migrations and use platform capabilities over SDK/HTTP. Do not copy Core entities or share platform business tables.')]),
    ],
  },
  {
    id: 'errors', path: '/docs/api/errors', group: 'sdk', title: t('错误、空结果与重试', 'Errors, empty results and retries'),
    summary: t('把不可用、无内容和无权限区分开，保留用户输入。', 'Distinguish unavailable services, empty content and denied access, while preserving user input.'),
    sections: [
      section('read-errors', t('公开读取错误', 'Public read failures'), [t('ArticleSDK详情仅404返回null；列表故障抛错。SiteSDK校验业务信封与公开形状，不把错误响应当作配置。I18nSDK故障由应用显示内置文案和重试。', 'Article details return null only for 404 and list failures throw. SiteSDK validates the response envelope and public shape rather than accepting errors as settings. I18n failures should show built-in application copy with retry.')], { example: 'errors' }),
      section('auth-errors', t('身份与权限错误', 'Identity and permission errors'), [t('401需要重新确认或恢复登录；403说明当前身份不满足资源策略或权限，不要通过放宽Guard修复。AuthSDK返回data/error，对失败先检查error再使用data。', '401 requires sign-in verification or recovery. 403 indicates a resource policy or permission denial; do not fix it by weakening guards. AuthSDK returns data/error, so check error before using data.')]),
      section('write-retry', t('写入重试与诊断', 'Write retries and diagnostics'), [t('失败时保留表单，显示明确状态并释放提交按钮。写请求是否成功不确定时先重新读取状态；自动重试必须有幂等设计。记录请求阶段、HTTP/业务码和requestId，不记录令牌、Cookie或密钥。', 'Preserve failed form input, report the state and unlock submission. When write completion is uncertain, reread state before retrying; automatic retries require idempotency. Record stage, HTTP/business code and requestId, never tokens, Cookies or secrets.')]),
    ],
  },
  {
    id: 'best-practices', path: '/docs/guides/best-practices', group: 'guides', title: t('开发约定', 'Development practices'),
    summary: t('围绕真实需求建立小闭环，保持页面、平台与业务职责。', 'Build small verifiable workflows around real requirements and keep presentation, platform and business responsibilities explicit.'),
    sections: [
      section('contracts', t('先读当前契约', 'Read current contracts first'), [t('先核对相关实现、调用方和OpenSpec，再写变更。项目尚未上线，接口调整同步修改仓库消费者、示例和测试，删除仅供旧调用的别名。不要为假设中的外部用户堆兼容层。', 'Read implementations, callers and OpenSpec before changes. This project is pre-release: update in-repository consumers, examples and tests with interface changes, and remove obsolete aliases rather than building compatibility for hypothetical users.')]),
      section('layers', t('复用已有能力', 'Reuse current capabilities'), [t('使用AuthSDK而非第二套登录状态，使用业务SDK而非复制每个公开接口，独立服务不读取平台表。管理界面沿用应用内官方shadcn，不重建通用UI组件包。', 'Use AuthSDK instead of a second login state system and the business SDK instead of duplicating public endpoints. Independent services do not query platform tables. Management interfaces use app-local official shadcn rather than a new shared UI package.')]),
      section('acceptance', t('以实际结果验收', 'Verify observable results'), [t('验证允许和拒绝、保存和失败、发布和草稿隔离、语言切换及持久化。fixture只证明其覆盖范围，不能替代真实云授权、投递或生产安装。', 'Verify allow/deny, save/failure, publication/draft isolation, language changes and persistence. Fixtures prove their covered scope, not real cloud authorization, delivery or production installation.')]),
    ],
  },
  {
    id: 'security', path: '/docs/guides/security', group: 'guides', title: t('安全与信任边界', 'Security and trust boundaries'),
    summary: t('保持秘密、身份、数据和服务入口的最小必要边界。', 'Keep secrets, identities, data and service entry points within their necessary boundaries.'),
    sections: [
      section('secrets', t('密钥与部署', 'Secrets and deployment'), [t('秘密通过受保护环境注入，不进入源码、浏览器变量、URL或日志。服务只得到专属派生密钥。保留持久化数据和加密密钥，生产入口使用HTTPS并限制原始业务端口。', 'Inject secrets through a protected environment, not source, public browser variables, URLs or logs. Services receive only dedicated derived secrets. Preserve data and encryption keys, use HTTPS and restrict raw service ports.')]),
      section('trust', t('不同入口不同身份', 'Different entries, different identities'), [t('公开Zone同源页面不是不可信脚本沙箱。管理第三方iframe按opaque协议隔离，用短期限定身份而非平台管理员凭据。Gateway签名上下文与业务授权都必须验证。', 'Same-origin public Zones are not untrusted-script sandboxes. Third-party administration uses opaque iframe isolation and short-lived delegated identities rather than platform administrator credentials. Verify both signed Gateway context and business authorization.')]),
      section('content', t('内容、媒体与报告', 'Content, media and reporting'), [t('正文经服务端安全清洗，私有媒体不因引用变为公开。发布前检查内容与秘密边界；公开问题报告不要附凭据。私密漏洞报告渠道仍待正式公布，不把普通公开Issue当作私密渠道。', 'Article HTML is sanitized server-side, and references do not make private media public. Check content and secret boundaries before publication. Never attach credentials to public reports. The private vulnerability-reporting channel is not yet finalized; a public issue is not private.')]),
    ],
  },
  {
    id: 'performance', path: '/docs/guides/performance', group: 'guides', title: t('读取性能与缓存', 'Read performance and caching'),
    summary: t('按数据新鲜度选择缓存，避免跨语言、跨用户串用。', 'Choose caching by freshness needs and prevent language or user data from crossing boundaries.'),
    sections: [
      section('freshness', t('不同数据不同缓存', 'Different data, different caches'), [t('文章和站点SDK只合并在途请求；词条默认缓存60秒。Portal公开SSR词条使用TTL0及请求内memo。后台保存不是向所有浏览器推送失效通知。', 'Article and site SDKs only deduplicate in-flight reads. Translations default to 60 seconds; public Portal SSR uses TTL0 and request-local memo. Saving in Administration does not push invalidation to every browser.')]),
      section('identity', t('按请求隔离身份', 'Isolate identity per request'), [t('公共SSR读取器可共享，但不能放入用户Cookie。ServerAuthSDK必须每请求创建。词条缓存以namespace和locale隔离，快速切换要忽略旧响应。', 'Public SSR readers may be shared without user Cookies. Create ServerAuthSDK per request. Translation caches are isolated by namespace and locale; ignore outdated responses during fast switching.')]),
      section('measure', t('测量与资源', 'Measure and bound resources'), [t('为请求设上限、按页读取、使用合适缩略图，区分空状态与网络失败。对实际部署测量首屏、请求和内存，不发布未经测试的并发量、每分钟限额或可用性数字。', 'Bound requests, paginate reads, use appropriate thumbnails and distinguish empty data from network failure. Measure first render, requests and memory on the actual deployment instead of advertising untested concurrency, rate limits or availability.')], { links: [link('/docs/sdk/i18n', '检查词条缓存行为', 'Inspect translation caching')] }),
    ],
  },
  {
    id: 'deployment', path: '/docs/guides/deployment', group: 'guides', title: t('部署、持久化与排障', 'Deployment, persistence and troubleshooting'),
    summary: t('核对实际运行地址、容器网络、数据卷与健康状态。', 'Check actual origins, container networking, data volumes and health.'),
    sections: [
      section('runtime', t('默认运行组合', 'Default runtime'), [t('Compose默认提供core、portal、admin。SQLite保存业务与认证状态，local保存媒体，普通缓存使用memory；Redis通过可选编排启用。MySQL、对象存储和外部认证供应商是额外组合，不是CMS安装前提。PostgreSQL应用运行时尚未闭环。', 'Compose provides core, portal and admin by default. SQLite stores business and authentication state, local stores media, and ordinary cache uses memory. Redis is enabled through an optional overlay. MySQL, object storage and external authentication providers are optional combinations, not CMS prerequisites. PostgreSQL application runtime is not complete.')], { links: [link('/docs/installation', '安装与配置', 'Installation and configuration')] }),
      section('network', t('地址与网络', 'Origins and networking'), [t('浏览器使用公开Portal/Admin地址；Portal服务器使用Gateway内部地址。容器内localhost指向自身，不能用它访问另一个容器。公开origin与Cookie、回调和授权预览地址必须一致。', 'Browsers use public Portal/Admin origins; Portal servers use the internal Gateway URL. localhost inside a container points to itself, not another service. Public origins must agree with Cookie, callback and authorized-preview settings.')]),
      section('mf-delivery', t('MF产物与服务身份', 'MF artifacts and service identity'), [t('默认配置只在记录缺少时建立，后台已保存的选择与停用保留。browser从公开/mf读取，Node从Core私网/_mosaic/mf/node读取，无额外制品服务。Compose身份分卷只读，Zeabur只填写服务自己的派生身份；主密钥不交给消费端。换域名需更新已保存browser entry并重启宿主。', 'Defaults initialize absent records and preserve saved choices/disablement. Browser artifacts use public /mf paths; Node uses private Core /_mosaic/mf/node, without a separate artifact service. Compose identities use separate read-only volumes; Zeabur consumers receive only their own derived identity. Never share the master key. Update saved browser entries and restart hosts after changing domains.')]),
      section('diagnose', t('按阶段排查', 'Diagnose by stage'), [], { items: [t('页面不可达：检查进程、映射端口与前端健康。', 'Unreachable page: check processes, mapped ports and frontend health.'), t('Core不健康：查看数据库连接与版本迁移日志；不要开启synchronize。', 'Unhealthy Core: inspect database connectivity and migration logs; do not enable synchronize.'), t('写入403：检查当前角色/项目策略与配置origin，不放宽鉴权。', 'Write 403: inspect roles/project policies and configured origins, without weakening authorization.'), t('图片消失：检查媒体卷挂载、访问类型、原始地址与实际文件字节。', 'Missing image: inspect media volume, visibility, original URL and actual file bytes.'), t('重建后身份异常：核对持久化数据与原有加密/签名密钥，避免误用新环境。', 'Identity failure after rebuild: verify persistent data and original encryption/signing secrets rather than a different environment.')] }),
      section('release-boundary', t('仍需独立验证的事项', 'Separately qualified work'), [t('标准容器组合、分端MF、Notes及本地双HTTPS入口的安装/保留卷重建已有验收；实际公网Zeabur、域名/供应商回调、额外运行组合和整版Public Build发布另验。完整备份、AI翻译、仓库外制品与同页业务微前端继续延期。', 'The standard containers, split MF, Notes and two local HTTPS origins have installation/rebuild acceptance. A real public Zeabur project, domains/provider callbacks, extra runtime combinations and the complete Public Build release are qualified separately. Full recovery, AI translation, external artifacts and same-page business microfrontends remain deferred.')]),
    ],
  },
  {
    id: 'basic', path: '/docs/examples/basic', group: 'examples', title: t('最小公开读取', 'Minimal public reader'),
    summary: t('使用同一业务客户端读取站点与文章，避免额外状态或数据库依赖。', 'Use one business client to read site settings and articles without additional state or database coupling.'),
    sections: [
      section('client', t('浏览器调用', 'Browser call'), [t('在已有同源API代理的应用中创建业务客户端，在交互或组件生命周期中调用读取函数。不要把localhost:8084写死进发布的浏览器包。', 'Create a business client in an application with a same-origin API proxy and call it from interaction or lifecycle code. Do not hard-code localhost:8084 into a deployed browser bundle.')], { example: 'browser' }),
      section('render', t('消费结果', 'Consume the result'), [t('使用items渲染列表；detail为null时显示不存在；请求抛错时显示可重试故障。正文只能来自可信的已清洗内容链路。', 'Render items as a list, show missing content for a null detail, and offer retry for thrown request failures. Render HTML only through a trusted sanitized content pipeline.')], { links: [link('/docs/sdk/articles', '实际文章读取结果', 'Actual article results'), link('/docs/sdk/site', '站点读取', 'Read site settings')] }),
    ],
  },
  {
    id: 'advanced', path: '/docs/examples/advanced', group: 'examples', title: t('SSR、身份与缓存组合', 'Combine SSR, identity and caching'),
    summary: t('公共内容和请求级身份分别处理，避免把个人会话放入共享客户端。', 'Handle public content and request-scoped identity separately rather than storing sessions in a shared reader.'),
    sections: [
      section('public-ssr', t('公共内容客户端', 'Public content client'), [t('使用绝对地址和明确超时创建公开读取器；不附加个人Cookie。React cache可合并同次渲染，不作为跨请求内容缓存。', 'Create an anonymous reader with an absolute endpoint and explicit timeout. Do not attach personal Cookies. React cache may memoize one render request, not become a cross-request content cache.')], { example: 'server' }),
      section('request-auth', t('请求级认证客户端', 'Request-scoped authentication'), [t('每次传入本次请求Headers创建认证客户端。宿主在可写响应中完成刷新，再让服务端消费更新后的Cookie。不要在模块全局保存某个用户身份。', 'Create the auth client from the current request Headers. The host refreshes Cookies in a writable response before server consumption. Never store one user’s identity in a module-global client.')], { example: 'authServer' }),
      section('translation-races', t('实际词条场景', 'Real translation behavior'), [t('词条页面分别展示SSR与CSR读取。切换语言时只接受当前选择的响应；清缓存后旧请求不能污染新缓存。失败时保留内置文案与重试入口。', 'The translation page separates SSR and CSR reads. Accept only responses for the current selection; cleared caches cannot be repopulated by older requests. Keep built-in copy and retry after failures.')], { links: [link('/docs/sdk/i18n', '运行SSR/CSR演示', 'Run SSR/CSR examples')] }),
    ],
  },
  {
    id: 'integrations', path: '/docs/examples/integrations', group: 'examples', title: t('现有独立应用接入参考', 'Existing independent application integration'),
    summary: t('通过Shell和业务自有MF体验真实用户CRUD、隔离、公开发布及容器持久化；仓库外交付仍单独验证。', 'Use Shell and the business-owned MF to try real user CRUD, isolation, publication and container persistence. External delivery is qualified separately.'),
    sections: [
      section('run-reference', t('运行仓库内参考', 'Run the workspace reference'), [t('源码方式先构建Shell/Auth/content MF及ServerSDK，再构建Notes应用。按参考配置专属身份、API和自有数据文件并登记映射。标准Docker可直接叠加docker-compose.notes.yml，Core初次配置Notes；内部8186端口不直接公开。', 'For source development, build Shell/Auth/content MF and ServerSDK, then Notes. Configure its dedicated identity, API and owned data file and register mappings. Standard Docker can add docker-compose.notes.yml for initial Core registration; do not expose raw port 8186.')], { command: 'pnpm --filter @mosaic-base/notes-example build\npnpm --filter @mosaic-base/notes-example test\nmx-env run --no-global -- pnpm --filter @mosaic-base/notes-example start' }),
      section('register', t('登记公开与管理入口', 'Register public and management entries'), [t('当前目录一行一个entryType。Notes公开Zone和管理embed分别登记，指向同一后端；按参考设置scope、target、权限与grants。主站路径/公开API经Gateway，不逐条向Core加业务Controller。', 'Each directory row has one entryType. Register separate public Zone and admin embed entries targeting the same backend, with the reference scope, targets, permissions and grants. Site pages and APIs go through Gateway without per-business Core controllers.'), t('公开路径/notes与/api/notes/notes只返回明确发布内容；私有页面/notes/mine及其详情通过/api/notes/mine完成用户CRUD。管理入口为/embed/mosaic-notes-admin。Portal目录有60秒TTL，Gateway每次仍检查启停。', '/notes and /api/notes/notes expose only explicitly published content. /notes/mine and detail pages use /api/notes/mine for private user CRUD; administration is /embed/mosaic-notes-admin. Portal discovery has a 60-second TTL; Gateway still checks enablement per request.')]),
      section('verify', t('验证当前闭环', 'Verify the current workflow'), [t('经受控管理创建并发布公开记录；普通用户通过Shell取得notes.personal SDK，创建、读取、修改和删除私有笔记。后端从已验证会话限定realm/userId，拒绝匿名、他人读写及伪造归属。实际验收覆盖登录回跳、SSR续期、重启保留与停用拒绝。', 'Publish records through delegated management. A signed-in user obtains notes.personal from Shell to create, read, update and delete private notes. The backend constrains realm/userId from the verified session and rejects anonymous/cross-user requests and supplied ownership. Acceptance covers login return, SSR renewal, restart persistence and disablement.')]),
      section('skill-and-next', t('生成起点与后续范围', 'Scaffolding and follow-up scope'), [t('mosaic-app-development Skill生成包含Shell启动器和自有MF构建的workspace起点；仍需按自己的业务修改模型、迁移和页面。Notes已有容器示例，仓库外SDK/package/MF制品、独立部署与升级完整交付另按T17验证。', 'The mosaic-app-development Skill generates a workspace starting point with Shell bootstrap and business MF build. Adapt its model, migrations and pages. Notes has a container example; external SDK/package/MF artifacts, independent deployment and upgrades are qualified separately under T17.')], { links: [link('/docs/sdk/server', '当前身份与嵌入合同', 'Current identity and embed contracts'), link('/docs/guides/deployment', '部署边界', 'Deployment boundaries')] }),
    ],
  },
];

export function docLocale(value: string | null | undefined): DocLocale { return value === 'zh-CN' ? 'zh-CN' : 'en-US'; }
export function documentForPath(path: string): Document | undefined { return documents.find(document => document.path === path); }
export function docHref(path: string, locale: DocLocale): string {
  const [pathAndQuery, hash] = path.split('#', 2);
  const pathname = pathAndQuery.split('?')[0];
  if (pathname !== '/docs' && !pathname.startsWith('/docs/')) return path;
  return `${pathname}?locale=${locale}${hash ? '#' + hash : ''}`;
}
export function searchDocuments(query: string, locale: DocLocale): { document: Document; section: DocSection; excerpt: string }[] {
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const results = documents.flatMap(document => document.sections.map(section => {
    const body = [...(section.paragraphs || []), ...(section.items || [])].map(copy => copy[locale]).join(' ');
    const searchable = `${document.title[locale]} ${section.title[locale]} ${body} ${section.example ? examples[section.example] : ''} ${section.command || ''}`.toLocaleLowerCase();
    if (!words.every(word => searchable.includes(word))) return null;
    const position = Math.max(0, body.toLocaleLowerCase().indexOf(words[0]) - 30);
    return { document, section, excerpt: body.slice(position, position + 140) || document.summary[locale] };
  }).filter((item): item is NonNullable<typeof item> => item !== null));
  return results.slice(0, 12);
}
