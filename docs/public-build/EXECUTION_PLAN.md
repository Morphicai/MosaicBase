# Public Build 执行计划

本页描述 Public Build 的交付顺序；当前续接看 [恢复开发入口](#7-恢复开发入口)。整体进度以 [主需求 §9](../PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度) 为准，后台功能证据见 [实现与验证清单](ADMIN_FUNCTION_VERIFICATION.md)。更早排期见 [历史计划](../history/public-build/EXECUTION_PLAN_BEFORE_REVIEW_2026-10-11.md)。

## 1. 当前产品边界

- Mosaic Base 是可自部署的应用平台，CMS 为首个内置应用。新后台为 mosaic-admin，采用应用内官方 shadcn；现有 C 端功能保留，随后改造为基座参考应用。
- 首版基础组合为 Core + Portal + mosaic-admin，SQLite 保存业务与认证状态，本地文件存储持久化，Redis可选。Compose 与三个镜像 target 已有实现，需要验收当前版本，不能写成“尚无 Docker 文件”。
- 中英文后台静态文案、文章译文、动态业务词条为三条独立链路。新安装默认英文，中文内容仍为中文；现有配置不被默认模板覆盖。
- 站点配置维护公开地址、Logo、名称/描述、SEO 和语言；C 端导航根据服务登记组合，首页/页脚内容归内容层，见 [应用接入](../APPLICATIONS.md)。
- 合伙人、营销、订单不开放、不默认登记、不显示占位菜单；AI 翻译等待 Agent；备份恢复明确延期；旧包名/CLI/协议命名另行处理。

## 2. 管理后台、API 与 SDK 按板块闭环

实施顺序由下表固定。每个板块完成界面和 API、适用的 SDK、权限/错误行为与真实回读验收，再推进下一块；不按“前端全部做完再补接口”的方式拆开。面向部署者的 Setup/管理写接口不强行加入公开 C 端 SDK。

| 顺序 | 板块 | 本轮收口判据 |
| --- | --- | --- |
| 0 | Setup 与首次使用 | 保持当前简洁表单；production进程安装主链已验收，不扩展环境选择或多步向导；Docker部署另验 |
| 1 | 工作区与个人账户 | 补个人中心/帮助真实入口、资料与自主改密、会话与退出边界 |
| 2 | 用户与权限 | 账号/角色/C端用户完整写流程，授权后重新登录/启停及恢复语义；SDK 会话行为回读 |
| 3 | 内容发布 | 分类、编辑、发布/撤下和预览；SDK 内容/译文、错误与缓存契约；当前窄屏/键盘/失败输入保留 |
| 4 | 媒体资源 | 上传、访问、选取、引用删除、公开/私有与图片字节；适用 SDK 使用与文档 |
| 5 | 站点配置 | 通用字段的保存与公开读取契约，SDK 结果及 SEO 所需信息；固定导航不做个性化配置 |
| 6 | 多语言词条 | 人工管理、导入导出和 API/SDK；SSR/CSR、缓存/失效与失败回退的独立案例 |
| 7 | 认证接入 | 来源/项目主链与实际 AuthSDK，补必需高级操作的真实回读；云供应商按实际配置说明 |
| 8 | 服务治理与扩展入口 | 登记/安装/探测/停用、权限与限定身份；第三方隔离、续期和真实扩展示例 |

中英界面、官方shadcn、主题、键盘和约定宽度是每个板块共同验收条件。Setup至服务治理与扩展入口已完成各自独立验收，具体范围、提交和限制见[后台清单](ADMIN_FUNCTION_VERIFICATION.md)。Portal SDK、独立持久化应用与仓库Skill已有各自验收；Docker干净安装与卷重建也已有独立验收，当前进入开源资料/安全；模块通过不代替Docker和整版候选验收。

## 2.1 SDK 验证后再改造 C 端为基座应用

后台/API/SDK 阶段完成后，按已验证 SDK 的实际能力改造当前 Portal。当前Portal的站点/文章/词条公开读取与身份已改用SDK；独立应用已验证自有SQLite/迁移、页面/API与嵌入管理，见[接入指南](../APPLICATIONS.md)。

目标是把平台接入与站点业务页面分开：应用通过 SDK/公开契约消费身份、权限、配置、内容、媒体和词条；路由与后台入口按登记契约接入基座，应用持有自身业务逻辑和数据。使用者能新增一个应用并接入，无需为每个应用修改平台核心或直接访问平台表。

当前T16需求明确为无头能力内核与独立C端基座：基础能力可选，平台运行时SDK统一MF交付，Shell同时提供并组装MF。Portal仅服务端接入，C端基座拥有独立工程/构建/浏览器入口，现有站点页面迁为其上的可替换参考应用，保留SSR/SEO、文章/媒体/多语言、认证与文档。接入提供子应用管理、简单MF登记/启停与应用映射，保存后刷新或重启采用；版本/兼容/依赖和发布治理后续。首版业务沿用Zone，不能把管理iframe或能力MF等同于同页业务微前端完成。需求见[提案](../../openspec/changes/archive/2026-10-17-headless-capability-foundation/proposal.md)，分层、MF/管理/多应用与实现拆分见[最终设计](../../openspec/changes/archive/2026-10-17-headless-capability-foundation/design.md)与[目标架构](../../openspec/changes/archive/2026-10-17-headless-capability-foundation/architecture.md)。

## 2.2 从验证过的扩展流程沉淀 Skill

C 端参考应用和独立扩展示例验收后，再创建仓库内可分发的应用开发 Skill。它指导 Codex 等按同一契约理解基座、创建应用、配置 SDK、登记路由/权限、管理自身数据迁移、调试和验收。

Skill 引用正式规范、可运行模板和检查命令；不得复制一套会漂移的接口清单，不包含秘密或匿名管理凭证。[仓库Skill](../../.agents/skills/mosaic-app-development/SKILL.md)已用生成的新应用执行真实接入/发布/权限/重启验收；新增业务仍须扩展自身spec和验证。

完整版本回退、差异高亮、定时发布产品流程、统计仪表盘与已延期业务按后续明确范围处理，不抢占上述闭环工作。

## 3. T02：验证当前部署与首次安装

已有资产：根 [Dockerfile](../../Dockerfile)、[CMS Compose](../../docker-compose.cms.yml)、[自部署指南](../SELF_HOSTING.md)。[2026-10-09 Docker 记录](../../openspec/changes/archive/2026-10-09-public-build-t02-docker-install/verification.md)包含镜像、业务操作与重建，但初始化状态来自已有测试安装信息，不能替代生产全新 Setup。

当前独立变更已验收[生产安装与持久化](../../openspec/changes/archive/2026-10-15-public-build-production-install-closure/verification.md)。其同版候选复验继续覆盖：

1. 核对构建上下文、runtime 复制内容与生产配置，确认没有本机环境、数据库、媒体、开发缓存或测试认证绕过进入镜像。
2. 新源码目录、空数据卷、production 配置首次启动：状态未安装 → 浏览器 Setup → 自设账号 → 真实账号密码/计算验证登录；不使用测试预置账号或验证码绕过。
3. 创建分类/文章、上传真实图片、保存/预览/发布，匿名读取正文和图片；拒绝私有文件与未发布内容。
4. 保留卷重建，重新登录并核对文章、图片字节、站点、词条与认证配置；记录当前版本与实测平台。
5. 核对非 root 卷权限、Core 健康语义、HTTPS/origin、预览地址和运维日志。没有运行的 CPU/数据库/存储组合不承诺支持。

完整首次使用 onboarding 仍需定义最小范围。已有 Setup 可用不代表供应商引导、账户维护与首次内容发布全部顺畅。

## 4. T10–T12：公开交付

### 4.1 当前重点：基础能力收尾与部署

顺序为“Setup → 后台各板块/API/SDK/功能验收 → C端基座应用化与独立扩展验证 → 应用扩展 Skill → 当前 Docker 干净安装与持久化 → 开源与公开发布”。模块已经交付的部分保持稳定，不重复开发；范围和证据沿用实现与验证清单。

| 阶段 | 实际缺口 | 完成判据 |
| --- | --- | --- |
| T10 开源资料与安全 | 内部专项和 CI 基线已验收；已选 GitHub Private Vulnerability Reporting，尚待启用与验证 | 私密报告渠道真实可用，随后验收公网与同版候选 |
| T11 官方演示 | 没有当前版本公网同版验收证据 | 官网/博客/文档可访问，后台仅截图/视频，运营账号不外发；域名、HTTPS、数据边界验证 |
| T12 候选验收与发布 | 模块验收散落在不同日期、环境与提交 | 同一候选提交/镜像覆盖 A-01–A-12 的实际适用范围，证据、版本、发布资产与反馈入口对应 |

MIT 版权主体已确认 Morphix，自有包与分发许可同步；贡献与第三方声明见根目录资料。公开安全渠道和生产风险处置仍需实际验证。

## 5. 延期事项如何处理

T09 完整跨实例备份恢复按用户决定延期；A-08 的容器持久化仍必须验收。PB-10/A-08/T10/T12 已明确首个 alpha 的恢复延期范围；不能把未做恢复补勾或声称已支持。外部云认证、支付、AI、完整 module 微前端和 PostgreSQL runtime 不作为本轮额外功能开发。

只启动当前验收所需服务；验收使用独立临时数据，不改变已有体验库。

## 6. 产品表达与开发者使用闭环

现有后台/API/SDK、Portal参考、Notes与Skill是本轮的复用基础。按用户任务拆分新增交付，不把已有接口接线等同于完整应用宿主或仓库外接入。

| 顺序 | 工作板块 | 核心交付与检验方式 |
| --- | --- | --- |
| 1 | [T14 Mosaic理念博客](tasks/14-mosaic-blog.md) | 设计理念、内容发布链路、独立应用接入三篇中英文章与图源；走实际CMS/媒体/SDK发布和读取 |
| 2 | [T15 开发者文档](tasks/15-developer-documentation.md) | 修正占位与旧能力描述，组织安装/Setup、能力SDK、应用开发与部署排障；示例实际运行，后续交付持续回写 |
| 3 | [T16 无头基座与接入管理](tasks/16-portal-application-base.md) | 按最终MF统一SDK架构交付Shell提供/组装、默认替换、简单管理、独立站点与Zone；逐阶段验收 |
| 4 | [T17 外部扩展与部署](tasks/17-external-developer-extension.md) | 从仓库外消费实际交付SDK/package/MF制品，独立部署应用，完成登记/业务/权限/重启/更新/停用；用结果修正文档和Skill |

先建立产品叙述和基础文档，再通过真实接入发现缺口。应用是独立运行单元，package是构建时依赖，不能以包可导入证明应用可集成。C端首版使用统一站点路径打开独立Zone页面，复用已交付路由能力；完整module微前端仍按原未完成变更记录。

T14/T15交付与验收见主需求总表；T16的[需求](../../openspec/changes/archive/2026-10-17-headless-capability-foundation/proposal.md)、[方案](../../openspec/changes/archive/2026-10-17-headless-capability-foundation/design.md)、[实施计划](../../openspec/changes/archive/2026-10-17-headless-capability-foundation/implementation-plan.md)和[任务记录](../../openspec/changes/archive/2026-10-17-headless-capability-foundation/tasks.md)已归档，仓库内六阶段已交付，生产证据见[验收记录](../../openspec/changes/archive/2026-10-17-headless-capability-foundation/verification-p6.md)。T17的本地制品、外部业务SDK/Next消费者和独立容器验收已交付，接入见[开发kit](../DEVELOPER_KIT.md)。管理员会话撤销与受限恢复已完成[验收归档](../../openspec/changes/archive/2026-10-19-admin-session-account-recovery/verification.md)，应用运维与工作台（T19 E）也已完成[验收归档](../../openspec/changes/archive/2026-10-19-application-operations-workspace/verification.md)，含T17 Notes生产场景与迟到诊断端到端。整体状态只更新主需求总表。T10剩余公开渠道与T11/T12的域名、HTTPS、只读演示和同版发布验收继续有效。

## 7. 恢复开发入口

恢复时先读 [待办索引](../../TASKS.md) 和 [主需求状态表](../PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度)，再核对当前分支和相关实现。T14–T17 已有归档验收；发现具体回归或接口变化时再打开对应范围。续接应用部署请看 [部署控制面任务](../../openspec/changes/deployment-control-plane/tasks.md)；其示例域名探针与下表的公开交付分别验收。

| 顺序 | 下一步行动 | 实施前与验收要求 |
| --- | --- | --- |
| 并行 | 启用并验证 T10 私密安全报告渠道 | GitHub Private Vulnerability Reporting 需实际可用；MySQL、权限快照和认证夹具的 CI 基线已验收 |
| 发布前 | T11/T12公网与同版交付 | 验证实际域名/HTTPS、演示数据边界、同一候选提交/镜像和发布资产；本地生产验收不等于公开发布 |

T16仓库内实施已完成并归档，当前接口以[应用指南](../APPLICATIONS.md)、[SDK指南](../SDK.md)和正式规范为准。后续仍按“后台/API/SDK → 真实功能验收 → C端消费 → 文档/Skill同步”推进新业务。复杂MF治理和同页业务微前端保持各自延期边界。

AI翻译继续等待Agent基础；完整跨实例备份恢复、合伙人/营销/订单、旧技术命名统一迁移及完整module微前端保持各自延期边界。已有安装沿用本地数据与受保护配置，恢复服务按[开发入口](../../zh-CN/README.md#开发入口)与[环境说明](../ENVIRONMENT.md)，不以重新Setup或重置体验数据作为恢复步骤。

当前部署方向为自托管多供应商（Coolify/Dokploy 优先、部署后置，见[迭代方向2026-10-21](ITERATION_DIRECTION_20261021.md)）：从源码构建并按[自部署指南](../SELF_HOSTING.md)安装；历史 Zeabur 形态已冻结（[ZEABUR](../history/ZEABUR.md)）。文件与本地检查不代替实际项目、持久卷、认证回调和公网的T11/T12验收。
