# 现有C端应用的拆分与分层

本页是[最终架构](architecture.md)和[业务设计](design.md)的迁移附录，基于当前`packages/optimus-next`的源码及调用方。P4 已拆出 packages/mosaic-site 参考站点与 packages/optimus-next 服务端 Portal，具体证据见 verification-p4.md；本文中的迁移前路径用于说明拆分依据。目标平台运行时SDK统一MF交付，Shell既提供又组装MF；下表中的现有包用于内部实现迁移，不形成业务直接装包的平行运行入口。

## 1. 当前一个工程里有哪些职责

当前Next工程同时承担参考站点页面、浏览器状态/Provider、页面SSR/SEO、SDK接线、同源API代理、Zone入口分流、Cookie交接与开发演示。`app/layout.tsx`和`proxy.ts`各自跨越多个责任边界，应拆其内部职责，而不是整个目录机械搬迁。

| 代表入口 | 当前混合内容 |
| --- | --- |
| `src/app/layout.tsx` | 按请求创建Auth客户端、读取站点和metadata、装配Auth/Theme Provider、挂载站点布局与调试工具 |
| `src/app/LayoutClient.tsx` | 站点配置更新、URL语言判定、Header/Footer选择、登录嵌入页的特定布局 |
| `src/proxy.ts` | 生产调试页拦截、站点语言/旧内容路径重定向、Zone发现/转发、会话刷新、渲染请求头 |
| `src/lib/public-content.ts` / `cms-text.ts` | SDK读取、请求memo、文章/语言/404与文案回退语义 |
| `src/app/api/[...path]/route.ts` | `/api`同源转发、二进制请求体及响应流、适用响应头/Set-Cookie交接 |

## 2. 目标分层及其职责

下图展示代码依赖与能力消费关系。SSR、浏览器是执行环境，层级按职责划分；后面的请求流另行表达网络路径。

```mermaid
flowchart TB
  subgraph CLIENT[应用与C端运行]
    APP[业务页面：首页 / 博客 / 文档 / 用户界面]
    COMPOSE[站点装配：Next路由 / 布局 / metadata / 页面SSR]
    SHELL[Mosaic Shell：启动 / 能力上下文 / 应用衔接 / 状态]
    KERNEL[最小运行上下文：实例范围 / 显式创建与释放]
    CAP[能力实现：Auth / 词条 / 内容 / 媒体 / 偏好]
    SDK[已有SDK与明确分端的HTTP适配]
    APP --> COMPOSE --> SHELL --> KERNEL
    KERNEL --> CAP --> SDK
    LOADER[MF提供 / browser MF / Node MF / SDK门面]
    SHELL --> LOADER -->|取得factory| KERNEL
  end
  WEB[Portal / Web Gateway：浏览器同源接入]
  CORE[Core本地API / Core Gateway]
  SERVICE[平台与独立业务服务 / 各自数据]
  SDK -->|浏览器请求| WEB --> CORE
  SDK -->|SSR经私网服务入口| CORE
  CORE --> SERVICE
```

| 层 | 负责什么 | 不应放入的具体内容 |
| --- | --- | --- |
| **业务页面层** | 首页、文章列表/详情、文档、登录/资料展示，页面交互及具体布局 | 服务私网地址、平台数据库操作、MF加载细节 |
| **站点装配与框架适配层** | 将页面挂到Next路由，组装布局与可选Provider；SSR请求、metadata、sitemap、404/错误页面与水合 | 认证会话签发、业务服务目标解析、平台级依赖运行机制 |
| **Mosaic Shell** | 独立前端宿主和MF提供者/组装者；启动应用、管理基础上下文、按名称提供选定MF SDK及可选框架适配 | 默认官网内容、固定Header/Footer、文章slug/博客SEO规则、业务表 |
| **无头能力运行层** | 约定类型、作用域隔离、显式创建/释放与错误；首版不做依赖图/版本校验 | Next/React/DOM、固定Auth或HTTP服务、某个站点的路由树 |
| **能力实现与SDK层** | 将现有实现封装为MF，消费Shell注入的http/storage等上下文；分开公开/用户请求客户端和服务身份 | 应用页面、后台页面布局，以及共享单例中的用户Cookie |
| **Web接入层** | Portal同源API转发、页面/资源接入、Zone前缀分流、可写响应边界的Cookie交接 | C端页面组件、browser Provider、具体业务接口实现或逐条业务路由表 |
| **平台与业务服务层** | Core本地平台API；Core Gateway解析服务目标并检查启停/入口身份；目标服务执行业务授权和数据操作 | 站点布局和浏览器MF/UI生命周期 |

后台首版只保存MF条目和应用能力映射，消费者刷新/重启后读取；不建设版本、发布或实例反馈系统，也不进入每次业务调用链。业务权限仍由服务端执行。

## 3. Shell、参考站点与Next如何对应

**Mosaic Shell是独立的基座工程，参考站点是使用Shell的应用组合，Portal是服务端Web入口。** Shell提供自己的构建入口和最小可运行组合，证明它可以不加载官网/博客/文档而启动；参考站点拥有实际页面与站点构建，装配Shell并消费能力。两者不能以只剩一个库而没有可运行宿主，或仅重命名现有工程来交付。

首期保留Next作为参考站点的框架：`app/**/page.tsx`、`layout.tsx`、metadata和SSR入口由站点工程维护，Shell提供环境适配与能力组合，不在内核模拟Next路由器。Next专用适配在明确入口隔离，普通browser/Node能力不引入Next类型与全局对象。

SSR代码属于应用：博客详情的文章取数、404、hreflang和标题仍由参考站点的服务端页面负责；身份初始化则通过请求作用域能力获取，再将可安全公开的状态交给浏览器。这里的“服务端页面”与Portal网关有不同责任，保留SSR不意味着把全部前端又放回Portal。

Mosaic Shell的React绑定/可选Provider服务于启动与上下文，UI骨架由消费应用决定。参考站点可以组装固定官网页头，工作台可组装侧栏；它们都不成为Shell启动的必需条件。继续采用应用内官方shadcn，不创建通用自定义UI组件库。

首版Zone拥有完整页面文档及自己的框架运行时。跨Zone导航由Web入口和Gateway分流，进入业务应用后，主站React树已经退出；需要公共能力的业务显式装配对应Shell/能力适配，不假设主站Header或Provider自动跨页面保留。深度同页UI挂载仍是后续业务微前端范围，能力MF不承担加载Next页面文件的功能。

## 4. 现有代码迁移归属表

以下为迁移前 packages/optimus-next 的源码归属表；参考站点对应路径现位于 packages/mosaic-site，API/Zone/Cookie 接入改由 Portal 的 src/server.ts/main.ts 实现。

| 当前代码 | 目标归属 | 拆分处理 |
| --- | --- | --- |
| `src/app/[locale]/page.tsx`、`blog/**`、`preview/**` | 参考站点 | 页面与SSR一起迁移，保留语言/发布/预览边界 |
| `src/app/docs/**`、`components/docs/**` | 参考站点的文档功能 | 保留双语目录、搜索、代码示例及真实SDK演示，继续与检查脚本共用来源 |
| `products`、`use-cases`、`pricing`等页面 | 参考站点 | 作为站点可选内容，不成为Shell能力 |
| `app/layout.tsx`的`html/body`、metadata和站点框架胶水 | 参考站点的Next装配 | 保留Next根布局语义；站点品牌与内容由应用选择 |
| 同一根布局中的能力/Provider初始化 | Shell装配入口＋能力适配 | 按所选能力创建Provider；Auth/Theme未启用时不初始化对应服务 |
| 同一根布局中的请求身份读取 | Shell的Next/request适配＋Auth能力 | 每请求创建身份客户端，公开内容读取器不携带用户身份 |
| `LayoutClient.tsx`、`Header/Footer`、`primary-nav.ts`、`site-chrome.ts` | 参考站点 | 固定导航与品牌展示留在应用，不导入Shell内核 |
| `app/auth/**`、`profile/**`、`AuthDialog.tsx` | 参考站点的可选认证页面/UI | 保留当前AuthSDK/AuthUI；浏览器回跳恢复与页面归UI，协议回调/会话签发继续归认证服务 |
| `platform/server.ts` | 拆成应用配置与平台能力实现 | 网关地址/应用身份由组合提供；SDK构造由适配器负责，不形成带用户Cookie的全局单例 |
| `public-content.ts`、`cms-text.ts` | 通用SDK调用部分进入能力实现；文章/404/文案回退留应用 | 不把文章slug、博客namespace或页面错误语义塞入运行内核 |
| `lib/seo.ts`、`sitemap.ts`、`robots.ts`、`app/manifest.ts`等 | 参考站点 | 保留canonical、hreflang、公开索引和私有/预览排除；静态品牌资产按应用构建发布 |
| `lib/locale.ts`、`ui-text.ts`、语言切换组件 | 能力处理词条与偏好；站点处理内容URL与UI | `/blog`语言前缀和文档`?locale`是当前站点规则，不设为所有应用通用规则 |
| `design-system/ThemeProvider.tsx` | 主题/偏好能力＋站点UI适配 | 状态存取和主题解析可复用；DOM/class/CSS变量在browser适配，布局/设计tokens由应用选择 |
| `components/article`、`marketing`、`oss`、`dynamic-content` | 参考站点的功能组件 | 先保留真实使用组件；跨应用实际复用时才提取，图文展示不进入无头内核 |
| `app/api/[...path]/route.ts` | Portal / Web Gateway | 保留二进制/流式转发、Cookie/响应头交接，不搬到浏览器Shell |
| `app/api/health/route.ts` | 对应运行进程的健康入口 | Portal和SSR应用分别报告自己的存活，不以Portal健康代表所有应用正常 |
| `proxy.ts` | 按职责拆分，见下表 | 不能整个留在Portal或整个迁到Shell |
| `src/sdk/**`、旧API封装及开发演示 | 按调用方清理/归档或迁入开发示例 | 目标生产消费者经Shell取得MF SDK；有延期调用的代码保留明确状态，不机械复制旧委托层 |

### `proxy.ts`需要拆成哪几部分

| 现有逻辑 | 目标归属 |
| --- | --- |
| Zone前缀发现、匹配、转交Core入口 | Portal / Web Gateway；服务目录仍是目标事实源 |
| 刷新会话并回传Set-Cookie | Portal等可写响应接入边界；由Auth服务完成刷新，refresh Cookie不交给Zone业务服务 |
| 首页/博客默认语言重定向、旧`/news`内容跳转 | 参考站点的服务端路由策略；通用网关不硬编码博客路径 |
| `x-optimus-page-path`、`x-optimus-locale`等渲染提示 | 应用框架适配需要时生成，来自实际URL/可信配置；只作渲染提示，不能充当授权身份 |
| 开发演示页生产隔离 | 各应用构建/入口自己的策略；不要求Portal了解所有应用的调试页面 |

### 根布局需要拆成哪几部分

```text
参考站点的Next根布局
  ├─ 应用SSR：读取本请求的站点/语言及所需身份
  ├─ Shell适配：准备应用组合与安全的首屏状态
  ├─ 可选Auth / Theme / i18n适配器
  └─ 站点布局：Header / 业务页面 / Footer
```

Provider顺序由应用开发者显式组装，首版不解析依赖图或自动决定排列。资料页要求认证能力，公开文章可以不装认证。公开SSR不带身份，用户请求状态只存在于请求作用域；不将React渲染cache误当成跨用户共享会话缓存。

## 5. 三种实际请求怎样走

| 场景 | 请求流 | 执行主体 |
| --- | --- | --- |
| 打开博客文章 | 浏览器→Web入口→参考站点SSR→私网SDK→Core本地内容API→HTML/水合 | 页面/SEO由站点负责，浏览器交互使用Shell装配的能力 |
| 页面中登录/读取身份 | Shell所选Auth能力→同源`/api/auth/...`→Portal→Core Auth→Cookie与结果 | Auth服务签发会话；Portal交接Cookie；Shell更新浏览器状态 |
| 进入Notes | 浏览器→Portal匹配已登记Zone→Core Gateway→Notes页面/API | Gateway选择目标；Notes校验用户/资源并使用自己的数据 |

首版MF管理只按当前entry/expose加载，不执行版本/兼容/依赖图检查；MF发生在运行宿主加载Shell及能力SDK时；平台运行时SDK统一通过MF交付。模块取得后在消费者进程中执行，通过注入http调用后端，每次业务请求不重新加载MF。内部本地factory只作实现/测试材料。

## 6. 拆分依据与落地顺序

拆分依据是变化原因、执行环境、数据归属和发布单元：站点内容变化只影响参考应用；能力实现变化不改变消费接口；浏览器适配不接触服务器秘密；入口变化不修改业务数据规则；业务独立发布不要求逐条修改平台路由。

建议按以下顺序迁移，每步保留可运行结果：

1. 建立Shell MF的独立构建、最小启动器与可运行宿主，通过MF取得默认基础/词条SDK，验证无官网/无Auth组合及引导依赖无循环。
2. 将参考站点迁成独立应用，先保留页面/SSR行为，再逐项接入Shell能力；同步文档、代码示例和导航/语言/SEO验收。
3. 将代理、Cookie交接与Zone分流留给Portal，移出站点特定规则；验证公开文章、登录回跳、API字节/流和深链仍可用。
4. 以默认/自定义词条MF与Node Auth验证统一交付和后台替换，将本次安全browser配置传给水合，兼容由开发者保证；Notes验证真实业务及双用户边界。此前只读参考不视为完整业务完成。
5. 清理实际无消费者的旧委托层，更新workspace、Docker构建与打包脚本、测试路径、文档和Skill；完成默认生产组合及仓库外消费。

迁移不先顺手改全部旧目录/CLI/协议。现有Dockerfile、生产打包、文档示例检查和认证验收脚本都引用`packages/optimus-next`，拆包时需要同步其真实入口；改包名本身不完成镜像和数据验收。

## 7. 首期交付与验证边界

拆为独立工程/构建不自动决定新增容器。保留无Redis与简洁安装，Portal可交付前端产物或分流至参考站点SSR运行单元；具体镜像组合与端口由生产验收确定。不得因保留三个旧服务名而隐藏前端未交付，也不得为了文档上的每层而增加必需服务。

验收至少覆盖：Shell独立启动/替换站点；无认证的公开SSR；文章/文档/媒体/SEO与语言保持；登录/续期/退出；Zone深链和重启/停用；浏览器产物无服务端秘密；旧路径/委托清理后真实构建和Docker可运行。本页是源码归属分析与方案，不是迁移已完成或全量死代码审计。

源码依据为本文列出的实际文件及调用方。Next的Server/Client Components和Multi-Zones边界已对照当前安装包`next/dist/docs`的相应指南；没有把规划中的远程UI、RSC或任意运行时路由挂载写成已支持能力。
