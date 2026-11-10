# Tasks

## 1. 路由与注册契约

- [x] 1.1 壳保留路由清单单源:`RESERVED_PREFIXES` 升级为壳路由清单(补 `/profile`,随壳路由同源维护),注册拒绝逻辑落地(验证:service-registry 测试含 `/profile`、`/api` 拒绝用例,全绿)
- [x] 1.2 Core `pathPrefix` → `pathPattern`:语法子集校验(静态/`:param`/结尾 `*`)、归一化、唯一索引、旧值兼容折算(验证:service-registry 与部署文件测试覆盖合法/非法 pattern、重复拒绝、旧注册可读,全绿)
- [x] 1.3 Portal 分发内核:pattern 匹配 + 具体度优先级(静态>参数>通配,长者胜),保留 `pathPrefix-static/` 资产约定,保留路由优先(验证:分发单测覆盖具体度裁决、`/*` 组合、保留路由不被抢、未命中落壳)
- [x] 1.4 管理台注册体验:pattern 输入、遮蔽警告、试配工具(输入 URL 展示命中链)(验证:试配工具对 spec 三组优先级场景给出与分发一致的结果)

## 2. 壳收敛

- [x] 2.1 全局导航数据驱动:导航项来自注册/组合数据并随启停联动,替换 `primaryNav()` 硬编码(验证:导航=zone-routes 注册投影驱动[menuTitle/sortOrder 入投影],navItemsFromZoneRoutes 单测覆盖标签解析/去重/排序/启停;运行级联动在 4.2 联测)
- [x] 2.2 首页兜底渲染器:site.config + content.dynamic 驱动内容;支持 `/` 精确条目整页接管(验证:首页改为 home.* 动态词条驱动+引导态,营销硬编码组件移出壳;`/` 接管由波 1 分发支持,运行验证归 4.2)
- [x] 2.3 空态/404 本地化:未命中与停用业务 URL 回落壳空态/404(验证:本地化 not-found 测试 47/47 绿;回落语义由分发兜底,停用运行验证归 4.2)

## 3. 业务迁出

- [x] 3.1 blog 业务镜像:页面集迁出(`app/[locale]/blog`)、注册组合 `/blog` + `/:locale/blog/*`、语言前缀与无前缀跳转行为保持(验证:zone-blog next build 绿,bare-path 307 按壳 proxy 原语义实现;语言跳转/SEO 运行回归归 4.2。偏差:preview 路由随 ArticleContent 迁入,注册多一行 `/:locale/preview/*`,是否进默认组合待 4.2 裁决)
- [x] 3.2 docs 业务镜像:页面集迁出(`app/docs/**`)、注册 `/docs/*`(验证:zone-docs next build 24 路由绿、content.test 4/4 随迁通过)
- [x] 3.3 marketing 业务镜像:products/use-cases/pricing/components 等营销页迁出(Mosaic 自有业务,进参考组合示例、不进默认最小组合)(验证:zone-marketing next build 6 路由绿;注册四行示例在 examples/zone-businesses;运行死链检查归 4.2)

## 4. 收敛与验收

- [x] 4.1 content MF 收敛:评估 `mosaic_i18n` 单产物在页面迁出后的剩余消费面,按需拆分或保留(验证:浏览器侧取数回归通过,记录结论)(2026-11-10 收口:保留单产物——消费面=壳 chrome+各应用能力取数,真实浏览器 MF 加载全 200 零错误,结论与证据见 verification)
- [x] 4.2 双组合验收:带/不带可选业务两形态过 P0(probe)、Setup/登录、内容/媒体、语言跳转、metadata(验证:两组合各自跑通验收清单,结果记录进 verification)(2026-11-10 收口:P0 8/8、参考组合 HTTP+浏览器套件+隔离验收全绿、最小组合引用同日 consolidate 记录;媒体字节级验证因 dev 栈存储环境阻塞,如实记录;联测中根修跨语言软导航留旧铬 bug 并重写 locale-navigation 契约)
- [x] 4.3 文档同步:实施完成后同步公开文档(SDK、应用接入、部署、参考站说明)并按治理规则归档本 change(验证:check:docs、openspec validate 通过,change 归档)(2026-11-10:APPLICATIONS/SELF_HOSTING/portal README 拆分后事实同步,归档 archive/2026-11-10-split-c-end-business)
