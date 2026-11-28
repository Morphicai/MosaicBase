# Public Build 现状总览

本页描述当前main实现。`public-build/v2-baseline`只作历史回退点，见[v2快照](../history/public-build/BASELINE_V2_2026-10-05.md)。整体进度见[主需求§9](../PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度)，逐功能验证与缺口见[后台清单](ADMIN_FUNCTION_VERIFICATION.md)。历史验收只证明其日期、代码与环境；模块通过不等于候选版本或公开发布通过。

## 项目状态结论

后台核心主链已实现，多个模块已有真实浏览器、API或SQLite验收；当前阶段是补齐具体使用缺口和发布证据，尚未完成整版Public Build。不能把接口通过、页面读取、弹窗取消或示例服务可用统一写成“全部功能闭环”。

按最新顺序，独立 Setup production 进程主链已验收，个人账户、用户权限、内容发布、媒体、通用站点配置、多语言词条SSR/CSR及认证接入也已收口，服务治理与嵌入错误恢复/隔离/回滚也已完成当前验收；[Portal SDK参考应用](../../openspec/changes/archive/2026-10-15-public-build-portal-base-app/verification.md)已完成公开读取和资料/认证接线，[独立持久化应用](../../openspec/changes/archive/2026-10-15-public-build-independent-app/verification.md)与[应用开发Skill](../../openspec/changes/archive/2026-10-15-public-build-app-development-skill/verification.md)也已有真实接入验收；[Docker空卷生产安装与持久化](../../openspec/changes/archive/2026-10-15-public-build-production-install-closure/verification.md)也已验收；当前进入开源资料/安全与统一候选。

当前默认组合的依赖安全处置、分发材料与CI基线已有[内部验收](../../openspec/changes/archive/2026-10-21-public-build-open-source-readiness/verification.md)；发布剩余为私密报告渠道启用(已选定GitHub Private Vulnerability Reporting)、同版公网演示与候选整体验收，按[部署后置决策](ITERATION_DIRECTION_20261021.md)在最终环节执行；额外后台功能按产品范围继续跟踪。具体范围与证据以各板块链接的独立验收记录为准。

无头基座已按当前[应用接入](../APPLICATIONS.md)交付独立Shell、MF管理、认证、默认站/服务端Portal及Notes用户CRUD。默认无Redis生产组合、分端资源和本地双HTTPS安装/重建已有[独立验收](../../openspec/changes/archive/2026-10-17-headless-capability-foundation/verification-p6.md)；T17 的仓库外制品与独立部署也已[验收归档](../../openspec/changes/archive/2026-10-19-external-application-delivery/verification.md)。实际公网与整版发布仍单独验证。

文章编辑/发布安全与词条、站点、MF配置安全已完成当前验收，详见[业务改进方案](../history/research/BUSINESS_IMPROVEMENT_PLAN_2026-10-19.md)。仓库外应用/package/MF制品、管理员会话与受限恢复、按应用运维与真实工作台也已闭环归档（含同版--with-notes生产组合42/42与迟到诊断端到端），验收记录见[执行计划](EXECUTION_PLAN.md)与[OpenSpec归档](../../openspec/changes/archive)；不以仓库内示例代替外部交付。

## 当前后台与 C 端

本地默认站、内容发布与可选博客的同版验收见[内部交付指南](../RELEASING.md#verify-internal-delivery-to-an-existing-app)。

新后台是 [mosaic-admin](../../packages/mosaic-admin/README.md)，入口为 8090，采用 Next App Router、应用内官方 shadcn 组件、本地中英文 JSON 与浅深主题。已有内容编辑/发布、真实媒体上传与选取、通用站点配置、文章译文、账号与角色、C 端用户管理。

新安装采用英文系统默认数据：Administrator、Content editor、Member 三个角色，未填写姓名时的 System administrator，以及认证目录和服务标签。新站点默认语言为 en-US，同时启用 zh-CN；欢迎文章的中文内容与英文译文分别发布，后台界面语言独立切换。升级只修改仍等于旧默认值的系统标签，已有站点语言、文章、词条与自定义名称保留。

后台实现与验证状态摘要如下。具体来源、日期和环境见[后台清单](ADMIN_FUNCTION_VERIFICATION.md)。

| 范围 | 已实现与已有验证 | 未完成或尚缺证据 |
| --- | --- | --- |
| Setup、登录与权限工作区 | 创建站点/首个管理员、计算挑战、独立持久管理会话、当前/全部退出及限时受限改密；有隔离Core/SQLite/生产浏览器和MySQL/Redis证据 | 管理会话的默认/可选Redis容器、卷重建及T17嵌入已验收，范围见[主需求表](../PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度)；公网HTTPS/origin和完整首次使用引导另验；C端Realm会话模型保持独立 |
| 分类、文章、发布与预览 | [内容安全闭环](../../openspec/changes/archive/2026-10-19-content-editing-publication-safety/verification.md)：分类/Tiptap、文章CAS、追加内容快照、明确版本发布、固定授权预览、原命令回执和译文单命令；真实SDK/SSR及无Redis容器/保留卷 | 完整历史管理/差异高亮界面和定时调度产品流程尚未交付 |
| 媒体库与选择器 | [当前闭环](../../openspec/changes/archive/2026-10-15-public-build-media-closure/verification.md)：local真实落盘/缩略图、公开/私有授权、复制降级、MP3/WebM、失败恢复、文章SDK/匿名图片、引用保护及完整Core重启字节一致 | Docker卷重建/字节已验，云存储与完整备份恢复另验；音视频编码依赖浏览器，PDF/其他提供打开或下载 |
| 站点、官网博客与SEO | [配置安全闭环](../../openspec/changes/archive/2026-10-19-managed-configuration-change-safety/verification.md)：通用品牌/SEO/语言、编辑基线、语言影响签名确认与比较/明确采用，真实SDK/匿名页面及同版容器重建 | 固定导航/页脚；站点文案停用后不会自动恢复；公网/额外CPU另验 |
| 人工词条、公开API与SDK | [配置安全闭环](../../openspec/changes/archive/2026-10-19-managed-configuration-change-safety/verification.md)：人工多语言、词条修订、签名差异确认导入、真实SSR/CSR及MF显式刷新、缓存/晚响应隔离、两类DB与容器持久化 | AI翻译延期；外部应用自行选择缓存及刷新策略，不自动全应用推送 |
| 账号、角色与C端用户 | [完整写流程已验](../../openspec/changes/archive/2026-10-15-public-build-users-access-closure/verification.md)：账号/角色CRUD和授权、目标账号登录、随机重置、启停/删除旧身份失效，实际AuthSDK用户详情和停用/重新登录 | CLI恢复仅SQLite；高级认证配置与云供应商另验，不声称临时密码强制单次使用 |
| 认证管理 | [当前认证验收](../../openspec/changes/archive/2026-10-15-public-build-auth-integration-closure/verification.md)：来源/项目/SDK、两种争议审查不转移、策略、真实Better Auth settings及Portal登录/刷新/吊销、原始origin和安全回跳、当前中英插件描述 | 实际云授权/投递/轮换、多实例同步、公网部署和完整身份恢复另验 |
| 服务治理与嵌入 | [当前闭环](../../openspec/changes/archive/2026-10-15-public-build-service-extension-closure/verification.md)：真实登记/发现、探测、审批/安装重试、回滚路由/下线、轮询竞争与失败恢复；SDK限定身份、隔离/续期/只读/主题/语言 | 公网多机部署、具体业务服务；示例内存数据和iframe协议不等于业务持久化或module loader完成 |
| MF模块与应用映射 | [配置安全闭环](../../openspec/changes/archive/2026-10-19-managed-configuration-change-safety/verification.md)：分端选择、模块/应用更新和删除修订、引用/owner/授权检查、key重建防旧编辑、公开投影及保留卷 | consumer按既有刷新/Node重启生效；仓库外交付按T17、运维聚合按后续Spec |
| 中英文界面、主题与控件 | 本地JSON、官方shadcn/Radix、表头/留白和部分移动/键盘交互有检查 | 每页360/768/1440、完整键盘、对比度、性能和错误态的统一候选验收；test:e2e已接回foundation-acceptance，独立test:setup已验收 |

明确未完成的真实功能：统计仪表盘、完整历史版本回滚、定时发布产品流程，以及表单/数据集合/字典/短链/日志/Agent等新后台工作区。`/demo`是外观稿，不计已交付功能；这些扩展不自动全部成为首版门槛。

合伙人、营销和订单业务暂为“敬请期待”：保留源码，停止默认服务登记，后台菜单与服务目录均不展示，后续逐个完成业务和界面验收再开放。旧“演示活动”已移除，嵌入协议的独立开发示例为 `examples/mosaic-service`。其他显式登记的应用仍通过通用服务目录接入。

功能边界与去向仍以 [后台功能参考表](ADMIN_MIGRATION_REFERENCE.md) 为准。旧后台已退役，尚未迁移的旧业务不属于当前交付，不恢复被否决的 `mosaic-admin` 或自建 UI 组件包。iframe 接入不表示 module loader 或 Auth Core 独立部署已经完成。

C 端由 Portal 按服务目录分发；默认站承载首页、认证和站点级入口，博客与文档由内容 Zone 承载，营销页面由独立 Zone 承载。导航按服务登记组合，Zone 按需部署，见 [应用接入](../APPLICATIONS.md) 和 [自部署指南](../SELF_HOSTING.md)。首页、博客与站点元信息读取公开配置和已发布内容；未发布内容不进入公开读取。

`/docs`提供中英安装/Setup、SDK与开发部署说明，同一正文目录驱动导航、搜索与章节锚点，文章/词条保留真实SSR/CSR示例，接口入口见[SDK指南](../SDK.md)。本地体验站的Mosaic理念博客通过正常CMS发布，图像和正文真实可读，内容源是可选择的运营资料，不由Setup导入。两项交付与限制见主需求T14/T15；C端Zone已有 Notes 完整业务参考，仓库外扩展仍按T17单独验证。

## 品牌与命名

产品为 Mosaic Base，简称 Mosaic。当前主 Logo 为 A“三块俯视图”，左宽右窄、横向底座；规则见 [品牌指南](../BRAND.md)。自有包已统一`@mosaic-base/*`，根项目mosaic-base；CLI、SDK导出、变量与协议的剩余迁移见[技术标识](../NAMING.md)。部署者已保存的品牌设置优先。

## 验证与限制

新后台通过真实 Core、独立临时 SQLite、实际示例服务和浏览器验证，不写已有开发库。当前协议与启动说明见包级 README，验收范围见对应 OpenSpec 归档。生产 Core 构建和后台生产构建与浏览器验收独立检查；定向测试不表示 API 全库类型检查通过。

| 项目 | 当前边界 |
| --- | --- |
| 外部认证 | 本地来源与 SDK 链路已验证；真实云授权、供应商凭据轮换、邮件/SMS 投递仍按部署和供应商配置验收 |
| 默认媒体存储 | 内置本地文件系统；运行配置与路径见 [部署指南](../SELF_HOSTING.md)；跨实例持久化/恢复不以图片预览通过代替 |
| Docker | core/portal/admin三target与CMS Compose已有；历史容器记录存在，当前production空卷Setup、镜像依赖/隔离与公私媒体字节/卷重建已验；最终候选/公网另验 |
| 后台使用闭环 | 个人资料/改密/帮助已有真实页和验收；账号/角色/C端用户完整写流程已有独立验收；编辑器核心窄屏/键盘/失败流程已有独立验收；服务治理/扩展入口已有当前验收，C端应用化继续推进 |
| API 类型检查 | 定向测试及生产构建通过不代替全库 tsc；旧依赖/测试类型问题独立跟踪 |
| AI 翻译 | 等 Agent 基础后再实现翻译 Agent |
| 备份恢复 | 用户明确延期，未做完整跨实例恢复演练 |
| 公网发布 | 开源资料、实际演示部署与整版候选验收仍按 T10–T12 推进 |

后续顺序见 [执行计划](EXECUTION_PLAN.md#7-恢复开发入口)，未完成扩展见 [TASKS](../../TASKS.md)。

## 后续开发与发布

剩余范围和整体状态以[主需求§9](../PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度)为准；恢复开发按[执行计划](EXECUTION_PLAN.md#7-恢复开发入口)定位当前变更。

公开源码、安全报告渠道、公网演示与统一候选分别按[开源与发布指南](../RELEASING.md)验收。已有Setup、后台与容器持久化不重复开发；完整跨实例恢复和其它延期业务保留原限制。
