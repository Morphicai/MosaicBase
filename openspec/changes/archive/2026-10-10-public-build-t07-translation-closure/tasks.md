# Tasks：T07 多语言闭环（后台译文工作区 + C 端语言体验）

> 需求：docs/public-build/tasks/07-localization.md；验收 A-05、A-10 长文案部分。
> 起点是一次只读审计（Portal 14 条差距）+ 后台核对，不凭文档判断。底座（分语言数据、发布隔离、语言路由、站点文案按语言）已存在，本变更补「编辑者怎么维护译文」和「访客怎么走完英文流程」。

## A. 后台：译文工作区（mosaic-admin + Core）
- [x] 语言列表读站点配置的启用语言与默认语言（走公开站点接口，编辑者无 `platform:document:read` 也能用），不再写死
- [x] 编辑页「语言与译文」重做：当前语言只读；按启用语言逐行显示 当前 / 已发布 / 草稿 / 缺失；已有译文给「编辑」链接；缺失译文给「创建译文」
- [x] 创建译文：同译文组、目标语言、沿用 slug 与分类与封面、复制原文为**草稿**起点，跳转到新译文编辑页，并明确提示「已复制原文，请翻译后再发布」
- [x] 去掉会误导的语言标签页（点一下只改界面状态、保存后后端并不改语言）
- [x] Core 文章列表项带 `translations: [{id, language, status}]`（一次额外查询，不 N+1）
- [x] 列表页新增「译文」列：每个启用语言一个状态徽标，缺失显示 `—`，可点进编辑/创建

## B. C 端（optimus-next）
- [x] 文章页语言切换：指向对应译文自己的 URL（slug 可不同），隐藏没有已发布译文的语言；无登记信息的页面行为不变
- [x] 文章页写死的 Author / Published / Views / Tags、预览横幅、AuthDialog、404 页接入 ui-text（中英）
- [x] 404 页「回到首页」带访客当前语言前缀
- [x] 所有页面与 sitemap 增加 `x-default` hreflang（文章仅当默认语言译文已发布才输出）
- [x] sitemap 不再列出无语言前缀、中英混杂的静态模板页（/products /pricing /docs/*）；兜底配置不再指向它们
- [x] 上述逻辑有单元测试（optimus-next 18 套件 189 条）

## A+. 验证中发现并修复
- [x] Core 后台文章列表 `GET /article` 完全忽略 `language` 与 `translationGroup`（编辑页取「同组译文」时拿回整张表）→ 支持两者过滤，带 4 条会因缺陷而失败的测试
- [x] BFF 把所有 409 都当成「系统已安装」→ 只在 `setup/` 路径下才这样映射，slug 冲突等带着 Core 的原因返回
- [x] 编辑页没有「撤下」按钮（`archive` 只有函数没有入口）→ 增加撤下（带确认）
- [x] 富文本编辑器重复注册 Link 扩展，Tiptap 在控制台警告并让 Next 开发浮层常驻「1 Issue」→ 关掉 StarterKit 自带的 Link、显式 `immediatelyRender: false`
- [x] API 的 6 个文章套件与站点集成套件因 `sanitize-html` 的 ESM 依赖无法在 Jest 加载 → Jest 配置里用 babel 转译这条依赖链并映射 `entities` 子路径，两个 Babel 插件声明为 devDependencies，lockfile 经 frozen 校验

## C. 验证（A-05）
- [x] 真实浏览器 + 真实后端：后台创建中文文章 → 创建英文译文 → 仅发布中文（英文 404、不在 hreflang/sitemap）→ 发布英文（两语言可读、hreflang 与 x-default 正确）→ 文章页切换语言落在译文 → 撤下英文（切换器不再提供英文、sitemap 去掉）
- [x] 未登录访客视角；缓存不串语言（中文页只含中文、英文页只含英文）
- [x] 360 / 768 / 1440 宽度下长英文标题与导航不溢出（A-10）
- [x] verification.md 如实记录未验证项

## 明确不做（沿用 T07 非目标）
- AI 自动翻译、超过两种语言、按 Accept-Language 自动协商、地区分站
- 标签筛选（`/blog?tag=` 目前被忽略，属内容模型问题）、页面级缓存/性能（`no-store`）
- `/pricing`、`/docs`、`/profile` 等模板页的整体翻译（只保证它们不进入语言索引）
