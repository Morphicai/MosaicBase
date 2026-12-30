# 首个 Public Build 需求

> 状态：需求草案，供确认发布范围；不表示能力已经实现或验收。
>
> 目标：一个月内交付可自部署的开源版本与官方演示站。
>
> 发布后追加交付：更新商业计划书，形成产品介绍、演示和后续推广材料。
>
> 时间假设：以 2026-10-04 为起点，目标窗口截至 2026-11-04；投入、技术方案和实施估算尚未确定。
>
> 用户明确要求与补充事项分别标明。Mosaic Base名称、MIT许可方向、Next/shadcn后台和默认部署组合已定；版权主体已确认 Morphix；公开安全渠道、依赖风险与实测发布范围继续按任务落实。

本文只定义首版要求与验收标准。当前实现见 [现状总览](public-build/CURRENT_STATE.md)、[后台实现与验证清单](public-build/ADMIN_FUNCTION_VERIFICATION.md)；[v2基线快照](history/public-build/BASELINE_V2_2026-10-05.md)只用于历史追溯和回退参考。

## 1. 产品目标与使用者

首版应让开发者和运营者用本项目维护一个真实的官网与博客，并管理对应的配置和用户。

| 使用者 | 必须能完成的事情 |
| --- | --- |
| 自部署者 | 按文档安装、初始化、配置域名、维护数据并恢复故障 |
| 管理员 | 管理站点配置、运营人员、权限、C 端用户与认证来源 |
| 内容编辑者 | 编辑文案和文章、上传媒体、预览、发布与撤下内容 |
| 网站访问者 | 访问官网和博客、切换语言、使用当前站点已发布的登录方式 |
| 开源开发者 | 启动开发环境、理解模块边界、通过 API/SDK 接入并提交问题或改动 |

成功链路：全新环境安装 → Setup → 配置站点 → 编辑与发布内容 → 官网/博客展示 → 用户与权限管理 → 保留卷重建验证 → 体验与反馈。完整备份与跨实例恢复按用户决定延期，保留未验事实。

首版面向单个自部署实例的完整使用。多租户云平台、应用市场和任意页面搭建器属于后续范围。

## 2. 对用户八项要求的检查

| 用户提出的要求 | 检查结论 | 首版落实方式 | 对应需求 |
| --- | --- | --- | --- |
| UI 靠近主流方案，拥有自己的设计语言，使用 shadcn/ui | 方向明确；组件基础与品牌设计需要同时完成 | 用 shadcn/ui 建立项目组件与设计规范，覆盖首版核心页面及交互状态 | PB-02 |
| 后台可能采用 Next，未来支持 Multi-Zones | Next 是优先评估方案，尚未确定；采用 shadcn/ui 本身不要求迁移框架 | 先验证核心页面、编辑器、权限与供应商面板的迁移成本；保留独立应用接入边界 | PB-02、决策 D-03 |
| C 端多语言用 CMS，后台用 JSON | 需要区分可运营内容、文章译文和系统提示 | CMS 管理网站内容及译文；后台界面使用本地字典；C 端必要提示具备本地兜底 | PB-07 |
| 优化品牌与 Logo，统一产品称呼 | 已定 Mosaic Base；品牌资产按当前指南交付 | 确定一个对外名称和产品说明，统一页面、元信息、文档与发布资产 | PB-01 |
| 作为 CMS 用于官网、博客、配置和用户管理 | 是首版业务主线；需要明确每条链路的起点与终点 | 内容发布、媒体、网站展示、配置生效、两类用户及权限各自形成可验证闭环 | PB-03 至 PB-08 |
| 至少支持 Docker 部署 | 必须通过全新安装验证；现有 Docker 文件不足以证明可部署 | 提供版本化镜像、Compose、初始化、数据卷、健康检查与域名配置文档 | PB-09、PB-10 |
| 关键信息脱敏，代码开源 | 必须覆盖源码、Git 历史、镜像、日志和演示数据；还缺许可证选择 | 完成秘密与个人信息检查、依赖及许可核对、生产安全配置和开源入口 | PB-11、PB-13 |
| 开始宣传，完成 Public Build 闭环 | 宣传需要落到安装、体验和反馈入口 | 官网、演示、快速开始、发布说明、已知限制、问题反馈及维护入口同时可用 | PB-12、PB-14 |

## 3. 优先级与需求边界

- **P0：建议的首版发布门槛。** 来源标为“用户要求”的内容来自已表达目标；标为“补充”的内容是本轮提出的必要配套，待整体需求基线确认。
- **P1：首版可争取的增强。** 只在 P0 能按时交付时进入范围。
- **后续：单独立项。** 不因已有代码或旧任务仍在进行，就自动成为本次发布前提。
- **发布后必做：用户明确追加的交付。** PB-16 在 Public Build 之后单独排期与统计，不增加首版发布门槛。

以下需求定义可观察结果。技术文档负责框架、数据模型与模块方案；OpenSpec 负责执行任务和具体行为场景。

### PB-01：产品定位与品牌（P0，用户要求）

- 确定唯一的对外名称、产品介绍和首版适用场景；“CMS”能否准确表达产品由定位决定。
- 提供原创 Logo 的矢量资产、字标、favicon 及浅色/深色使用规范，明确资产使用权。
- 官网、后台、登录入口、页面标题、社交分享、README、截图和镜像说明使用统一品牌。
- 自部署者能替换站点名称、Logo 与域名。平台品牌与部署者自己的站点品牌有明确区分。
- 内部包名、仓库名和身份协议标识是否更名由技术方案决定，不把对外品牌统一扩大为全库重命名要求。

验收：首次访问者能理解产品用途，核心入口名称一致；替换站点品牌后前台正确展示。

### PB-02：界面与后台（P0，用户要求；可用性为补充）

- 采用 shadcn/ui 作为新界面的组件基础，定义颜色、字体、间距、圆角、密度、图标和状态规范。
- 核心入口覆盖 Setup/登录、工作台、内容、分类、媒体、站点配置、多语言、管理员/角色、C 端用户和认证来源。
- 保留现有服务端权限与认证边界；后台框架调整不得改变账号归属或把管理员与 C 端用户混为一类。
- 提供加载、空数据、错误、成功、会话过期和无权限状态；保存与发布结果清晰，离开有未保存改动的页面时能感知风险。
- 官网与登录在移动端可用；后台核心工作流在桌面可用，窄屏仍能完成基础操作。拟定检查宽度为 360、768、1440 CSS 像素。
- 核心交互可用键盘操作，焦点可见、表单有标签、状态不只靠颜色表达；常规文本对比度至少 4.5:1，大文本至少 3:1，按 [WCAG AA 对比度说明](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) 的适用范围检查。
- 发布入口只暴露本版能完成的流程；缺少依赖时给出配置说明，实验入口和演示占位页不混入默认导航。

验收：用户连续完成首次安装、编辑发布、配置和用户管理；指定宽度下无阻断操作的遮挡或页面横向溢出，宽表格可在自身容器滚动。

新后台已经采用 Next App Router 与应用内官方 shadcn；Tiptap为编辑内核，不新增自建基础组件库。Multi-Zones/module的进一步拆分按后续范围处理。

### PB-03：内容编辑与发布（P0，用户要求；发布隔离与保存反馈为补充）

- 支持文章标题、摘要、正文、封面、分类、slug 和基本 SEO 信息；具备列表、筛选和分页。
- 通用站点名称、描述和SEO可维护，文章内容由发布工作区管理；个性化首页/页脚编排不进入通用站点配置，按独立内容能力与SDK扩展。
- 支持保存草稿、预览、发布、编辑已发布内容和撤下；当前草稿与对外已发布版本明确区分。
- 修改已发布文章形成草稿，显式发布后更新公开内容；草稿、预览和历史未发布版本不进入匿名 API、sitemap 或共享缓存。
- 明确 slug 冲突、缺失字段、无效内容和重复提交的反馈；保存失败不能清空尚未保存的编辑内容。

验收：文章 v1 发布后，保存 v2 草稿时访客仍看到 v1；授权预览能看到 v2；发布后更新为 v2；撤下后匿名访问不可读。

### PB-04：媒体（P0，用户要求的配套补充）

- 上传、选择和引用图片，上传失败时可理解原因；定义允许类型、文件大小和服务端校验。
- 媒体文件与元数据均持久化，容器重建后可访问，域名与对象存储 URL 不写死为开发机器地址。
- 公共网站图片可以公开读取；私有文件和备份不因公开媒体能力而暴露。
- 删除媒体前提示已知引用或说明对既有内容的影响，避免无提示的破坏；允许录入有意义的图片替代文本。

验收：上传图片并发布到文章，重建容器后文章和图片仍可访问；删除引用中的图片得到明确处理提示。

### PB-05：官网、博客与 SEO（P0，用户要求；索引与刷新为补充）

- 官方官网与博客使用本平台维护的实际内容；文章列表、详情、分类、分页和不存在页面能正确工作。
- 匿名首次请求的 HTML 包含已发布正文及必要元信息，阅读正文无需等待客户端 JavaScript 再获取全部内容。
- 提供真实域名、title、description、canonical、社交分享信息、robots 与包含已发布内容的 sitemap。
- 内容发布、撤下和站点配置更新后，在承诺的时间内对前台生效；缓存策略不能使草稿公开，也不能串用用户或语言的数据。
- 后台、预览、认证回调和开发演示页面不进入公开内容索引；未找到内容返回正确的 404 状态。

验收：检查原始 HTML、公开 API、sitemap 和不同语言页面；发布/撤下后刷新结果一致。建议首版内容生效上限为 60 秒，实施前确认具体承诺。

### PB-06：站点与配置管理（P0，用户要求；可见范围为补充）

- 可维护公开URL、Logo、按语言的站点名称/描述/SEO、默认语言与启用语言。页首导航固定；`home`、`footer`、`navigation` 已从站点契约和存储移除，个性化内容后续通过内容层与SDK扩展。
- 配置有格式校验、保存结果与生效范围说明；首次站点初始化后不因缺失开发集合而出现阻断页面的错误。
- 公开展示配置与服务端秘密分开；C 端仅能获取允许公开的字段。
- 公开URL与媒体引用必须合法，不形成可执行脚本或暴露凭据；敏感配置仅授权管理员可修改。

验收：修改配置后网站正确更新，匿名 API 和浏览器源码不包含服务端秘密。

### PB-07：多语言（P0，用户要求；译文与回退语义为补充）

- 拟定首版中文和英文为验证基线；网站可配置默认语言与启用语言。
- 网站可运营文案与内容由 CMS 管理；后台静态 UI 文案由本地 JSON 管理，不要求先配置 CMS 内容才能使用后台。
- 文章具备语言、译文关联与各译文发布状态；后台能区分缺失译文、草稿和已发布译文。
- 明确缺失翻译的行为：网站短文案可按默认语言回退；未发布的文章译文不伪装成已发布版本，也不生成错误的语言索引。
- URL、页面语言、日期格式、canonical、hreflang 与 sitemap 一致；切换语言时尽可能保留对应内容位置。
- 网站加载、错误等必要提示具备本地兜底；CMS 请求失败不能使整个页面失去基本提示。

验收：同一文章两种译文可分别编辑与发布；语言切换正确；缺失或未发布译文的展示与索引行为符合约定。

人工词条管理与文章译文独立：管理工作区提供多语言编辑、导入导出，公开 API 与 SDK 支持少量 C 端文案消费，见[词条闭环验收](../openspec/changes/archive/2026-10-10-public-build-i18n-admin-parity/verification.md)。AI 翻译等待 Agent 基础。

### PB-08：账号、权限与认证管理（P0，用户要求；管理恢复为补充）

- 管理员和 C 端用户分开管理；运营人员能按角色访问内容和配置，服务端验证每个操作的授权。
- 管理员能维护基本资料、角色和启停状态；被停用的用户不能继续执行受保护操作。
- C 端用户列表能识别内部账号、外部身份来源及已有绑定关系；只向有权限者展示必要个人信息。
- 首次部署可完成管理员创建和基本账户使用，无需外部云认证或邮件/SMS 凭据。
- 复用现有认证供应商和 form / redirect / custom-ui 边界；供应商返回方式和交互要求，平台负责发布、身份归属与会话。
- 管理员能接入、查看可用方式、启停和发布；SDK/UI 只暴露当前项目已发布方式，未配置的第三方能力不阻断基础 CMS。
- 提供忘记管理员密码时的受控恢复流程，允许部署者通过可信服务器权限恢复，不依赖预设通用密码或匿名恢复接口。

验收：管理员、编辑者、匿名访客分别验证允许与拒绝操作；停用后失去受保护访问；管理员恢复后可重新登录。

已有供应商能力按实际配置与证据说明。本版不新增“每种云登录都必须试登录才能发布”的门槛，也不强制使用管理 OAuth。

### PB-09：Docker 安装与运行（P0，用户要求；运行支持矩阵为补充）

- 提供版本化镜像、Compose 与示例配置；说明安装、启动、停止、查看日志、域名/HTTPS 和外部回调地址。
- 给出默认 CMS 部署组合，所需基础服务由文档或编排明确提供；订单等可选业务不应增加基础安装的必填秘密。
- 缺少必要配置时有明确错误，Setup 完成后关闭再次初始化入口；重复启动不重置账号、权限或内容。
- 数据库结构使用现有 TypeORM 迁移维护，发布配置不依赖生产自动 synchronize，也不维护手工建表的第二套结构。
- 数据库、媒体、配置及供应商所需持久化数据有明确卷与权限；服务健康检查反映是否能提供核心功能。
- 明确支持的系统、CPU 架构、数据库/存储组合、版本、资源要求和网络依赖，只对实际验证的组合宣称支持。
- 默认不主动使用部署者未配置的第三方付费或云服务；开发固定凭据和验证码直通不能进入公开部署配置。

验收：不借用本机 node_modules、开发数据库、现有会话或隐藏配置，在选定的新环境完成安装、Setup、编辑发布和容器重建。

### PB-10：数据可恢复与版本维护（完整恢复延期）

首个 alpha 按用户决定延期完整备份与跨实例恢复，以下恢复要求保留为后续目标，不作为本轮发布门槛。版本标识、迁移说明、数据与密钥边界及 A-08 保留卷持久化仍必须满足；不得把现有卷重建标为完整恢复。

- 提供数据库、媒体、必要配置和秘密的备份/恢复说明，并说明哪些部分需要单独保管。
- 至少完成一次把备份恢复到另一个干净实例的演练；恢复后管理员可登录，内容和媒体一致。
- 给出版本标识、迁移执行与失败诊断方法；首次 alpha 就明确破坏性变更公告、升级前备份和失败后恢复策略。
- 可移出自己的内容、媒体和必要配置；首版允许采用已验证的备份或导出流程，不要求另建跨 CMS 迁移平台。
- 一旦真实用户开始使用，不能沿用“旧测试数据随时清理”的规则处理用户数据；旧 dev 数据和公开用户数据分别说明。

验收：备份与恢复的操作流程可由另一名使用者复现；数据库备份成功不能代替媒体和完整实例恢复的证明。

### PB-11：开源与公开运行的安全（P0，用户要求；运行保护为补充）

- 检查当前源码、Git 历史、分支/标签、文档、fixture、截图、日志和构建镜像中的秘密与非必要个人信息。
- 确认暴露的有效凭据先撤销或轮换，再处理残留；删掉当前文件不能被当成泄露已经解决。[GitHub 官方处理说明](https://docs.github.com/en/code-security/tutorials/remediate-leaked-secrets/remediating-a-leaked-secret)
- 秘密仅保留在受保护的部署配置或现有秘密存储中；API、SDK、浏览器包、错误信息和普通日志不返回秘密值。
- 公开部署使用明确的 HTTPS、Cookie、跨域、登录限流与回调策略；发布镜像中不带开发认证绕过。
- 对富文本、图片、链接和自定义内容执行服务端验证与安全处理，发布内容不能在访问者或后台会话中执行任意脚本。
- 核对依赖及镜像风险，修复首版可达的高风险问题；剩余风险有证据与处置说明，不按告警数量直接判断已安全。
- 记录最基本的关键操作：谁发布/撤下内容、谁修改权限或认证配置、结果和可追踪的请求标识。

验收：秘密检查、越权/未登录访问、恶意内容、生产认证策略及敏感响应检查有实际结果。

### PB-12：官方演示（P0，用户要求；数据边界为补充）

- 官方演示与自部署使用同一发布版本，官网说明能对应到版本和实际能力。
- 官网运营数据与公开演示数据有明确权限边界；演示访客不能修改官网、供应商秘密、管理员或真实用户数据。
- 选定只读浏览或受限可编辑的演示方式，明确能体验哪些流程。写入演示需有可重复的数据重置/清理机制。
- 演示采用专用内容和账号，不公开维护者的真实个人信息；不能调用真实付费渠道或向任意地址批量发送通知。
- 安装入口、文档、源码和反馈入口从演示页面可以找到；临时故障时有清晰提示与排查入口。

验收：以公开演示身份验证可体验的操作和不能越过的边界；官方站维护账号不作为公开演示账号。

### PB-13：开源交付与开发者接入（P0，用户要求；许可与接入文档为补充）

- 确认项目开源许可证，并核对依赖、组件、字体、图标和品牌资产的许可与必要声明。
- README 包含定位、截图、演示、快速开始、支持范围和已知限制；提供安装、配置、故障排查与版本说明；明确完整备份恢复延期和持久化边界。
- 提供明确的开发启动命令、环境变量模板和最小内容 API/SDK 使用示例；认证扩展复用现有适配器文档。
- 代码仓库、版本标签、镜像和 Release 可互相对应；依赖与基础镜像版本受控，构建可复现。
- 提供贡献说明、问题反馈模板和私密安全漏洞报告渠道；对外能力描述经实现与验收核对。

验收：首次接触项目的人只依靠公开材料可完成安装和一次 API/SDK 调用，无需维护者临时发送私有配置。

### PB-14：发布、宣传与反馈（P0，用户要求）

- 提供简明的产品介绍、核心场景、演示截图/视频、安装入口、版本说明与公开路线图。
- 清楚标注 alpha 属性、已知限制、支持渠道、支持范围和后续重点。
- 用户能提交可复现问题、功能建议和安装失败信息；反馈可转入后续任务并在版本说明中跟踪处理结果。
- 说明演示站使用的数据与第三方认证来源；若有遥测或分析，明确采集范围，默认不静默收集自部署者的内容和秘密。
- 宣传材料与演示、文档和发布版本一致。准备材料与向外部平台发帖分别执行，外部发布按用户授权进行。

验收：用户从介绍页进入演示或安装，完成一个任务后能找到反馈方式；发布说明能回答当前可用能力与已知限制。

### PB-15：质量与验收证据（P0，交付必需补充）

- 首版范围内的构建、类型检查与必要测试有明确结果；遗留全库问题与本次阻断问题分别记录。
- Agent 通过现有 CLI 组合真实 API 调用，验证允许、拒绝与状态变化；CLI 不变成固定业务场景引擎，不要求介入 CI。
- 浏览器验证表单、编辑、上传、登录和语言切换；Docker 验证安装、持久化和恢复。fixture 与真实供应商结果分别标明。
- 核心页面记录在声明的机器/网络条件下的加载与交互表现；不凭主观“很快”作性能结论，也不在测量前虚构承诺。
- 故障日志能定位请求及失败阶段；公开错误不暴露调用栈或秘密，使用者有最小排查流程。

验收：下面的主场景都有可复现结果、版本与限制；文档链接检查通过不代表业务验收通过。

### PB-16：商业计划书与产品演示材料（发布后必做，用户新增要求）

- Public Build 后更新原商业计划书，反映实际产品定位、使用者、需求场景、已发布能力、差异化与开源价值。
- 更新必要的市场/竞品证据、商业模式、路线图和验证计划；事实、未来规划与商业假设明确区分，数字有来源。
- 提供可编辑的商业计划书与演示材料、可分发版本、一页产品介绍和可复现的实机演示脚本；截图和链接对应实际发布版本。
- 确定材料面向开发者/客户/合作方/投资者中的哪些受众，以及公开分发范围；内部财务、私人联系人与秘密不进入公开版或开源仓库。
- 基于原稿核对变更；本仓库尚未定位原商业计划书，原稿位置、版本和格式在本任务实施前确认。

验收：完成一次目标受众演示走查，材料、产品与入口一致，可编辑源稿和分发版本可交付。商业材料更新不阻塞首版发布。

## 4. 补充事项为何属于首版

| 原要求容易遗漏的部分 | 缺少它会发生什么 | 最小交付 |
| --- | --- | --- |
| 首次使用与空数据 | 安装成功但默认页面或集合不存在，无法开始使用 | Setup、必要结构、空状态和可选示例内容 |
| 发布版本与缓存更新 | 改草稿直接影响官网，或发布后一直看不到内容 | 草稿隔离、授权预览、发布/撤下后的刷新约定 |
| 媒体与完整恢复 | 重建容器后图片消失，只有数据库备份仍无法恢复网站 | 持久化媒体和整套恢复演练 |
| 管理员账号恢复 | 没接邮件服务时忘记密码只能删库 | 依赖可信部署权限的恢复流程 |
| 译文关系与索引 | 切换按钮有了，文章、URL 和搜索引擎语言仍不一致 | 译文状态、缺失规则、语言 URL 与索引 |
| 演示数据边界 | 公共账号能修改官网或读取真实配置 | 独立权限/数据范围，必要时使用专用演示实例 |
| 许可、历史秘密与真实能力说明 | 代码公开后使用权不明，秘密仍有效，功能承诺失真 | 许可证、凭据处置、版本与证据核对 |
| 受控维护与数据归属 | 用户无法搬走数据，版本更新失败后无法恢复 | 可导出/备份、迁移说明和恢复策略 |

## 5. 首版验收主场景

| 场景 | 操作与预期 | 主要证据 | 覆盖需求 |
| --- | --- | --- | --- |
| A-01 全新安装 | 公开文档 → Docker → Setup → 管理员登录 → 空站点可用；重复初始化被拒绝 | 干净部署、浏览器、CLI | PB-08、PB-09、PB-13 |
| A-02 内容发布 | 创建分类/文章 → 上传封面 → 存草稿 → 预览 → 发布 → 公开列表与正文可读 | 浏览器、CLI、原始 HTML | PB-03、PB-04、PB-05 |
| A-03 发布隔离 | 发布 v1 → 保存 v2 草稿 → 匿名仍见 v1 → 发布 v2 → 撤下 → 匿名不可读 | CLI、缓存检查、浏览器 | PB-03、PB-05 |
| A-04 网站配置 | 修改公开地址、Logo、按语言名称/描述与SEO及启用语言 → 官网更新；固定导航不要求后台配置，公开响应不含秘密 | CLI、浏览器、HTML | PB-01、PB-06、PB-11 |
| A-05 多语言 | 维护两种译文 → 分别发布 → 切换语言；缺失译文与 sitemap 符合规则 | CLI、浏览器、索引检查 | PB-05、PB-07 |
| A-06 权限 | 编辑者可做被授予的编辑操作；配置、角色、秘密等越权请求被服务端拒绝 | 具名 CLI actor、浏览器 | PB-02、PB-08、PB-11 |
| A-07 账号与登录 | 基础登录 → 平台用户/来源可查 → 登出/停用 → 受保护访问失效；未发布方式不可用 | CLI、浏览器 | PB-08 |
| A-08 持久化与恢复 | 本轮：保留卷重建 → 管理员、内容、词条与图片仍可用；备份 → 干净实例恢复延期，保留未执行 | Docker、CLI、浏览器 | PB-04、PB-09、PB-10 |
| A-09 公开安全 | 未登录/越权请求、安全内容处理、敏感字段与生产配置检查符合约定 | 定向测试、真实请求、仓库/镜像检查 | PB-11 |
| A-10 界面可用 | 核心流程的指定宽度、键盘、空状态、失败和会话过期处理可用 | 浏览器与人工检查 | PB-02、PB-15 |
| A-11 演示边界 | 公开体验可用，不能改变官网运营数据、秘密或管理员；如允许写入则能重置 | 演示身份、实际部署 | PB-12 |
| A-12 发布与反馈 | Release、源码、镜像、官网版本一致；首次使用者完成安装并能提交问题 | 发布资产与文档复验 | PB-13、PB-14、PB-15 |

本地 dev 可用于日常 API 验收。只有全新安装、恢复和公开演示边界需要对应环境；不为每次调用创建隔离环境。

发布后验收独立统计：

| 场景 | 操作与预期 | 主要证据 | 覆盖需求 |
| --- | --- | --- | --- |
| A-13 商业与产品演示 | 核对原计划书 → 更新产品/商业内容 → 按已发布版本演示 → 走查并交付材料；事实/规划/假设清楚 | 可编辑源稿、导出版本、来源、演示脚本与走查结果 | PB-16；衔接 PB-01、PB-13、PB-14 |

## 6. 当前实现基础与已知缺口

以下为当前源码与证据核对，详细功能验证层级见 [后台清单](public-build/ADMIN_FUNCTION_VERIFICATION.md)；归档记录只证明其日期和环境，当前生产候选仍需复验。

| 范围 | 当前实现 | 本版缺口 |
| --- | --- | --- |
| 后台 | [mosaic-admin](../packages/mosaic-admin/README.md)，Next与官方shadcn；Setup、个人、用户权限、内容、媒体、站点、词条、认证及服务扩展已有独立闭环 | Portal SDK、独立持久化扩展及Skill已有验收；Docker主链已验，同版候选/公开交付继续；`/demo`不计实际功能 |
| 内容与媒体 | 版本隔离/译文/Tiptap、local原图与缩略图字节/权限/选择/引用删除、SDK及匿名图片有当前模块证据 | Docker卷重建和媒体字节已验；同一最终候选复验与完整版本恢复另行处理 |
| 官网/博客 | [Mosaic 官网](https://github.com/Morphicai/mosaic-site)、[SSR 博客](../packages/zone-content/src/app/blog/page.tsx)、[sitemap](../packages/default-site/src/app/sitemap.ts) | 当前部署后的域名/HTTPS、更新时限、完整页面可用性与公开资料一致性 |
| 安装 | [CMS Compose](../docker-compose.cms.yml)默认启动 Core、Admin、Portal、Default Site 和私有 PostgreSQL 实例，平台库与内容库分开，媒体默认使用本地卷，Redis 可选 | [PostgreSQL 空卷 Setup、登录及重建验收](../openspec/changes/archive/2026-11-28-unify-content-management-with-payload/implementation-handoff.md#第一阶段验收)已通过；公网与最终候选另验 |
| 恢复 | 旧备份模块和可信服务器CLI恢复入口保留 | T09明确延期，尚无完整跨实例恢复；不把卷重建当成整套恢复 |
| 认证 | 来源/项目/目录/策略/争议及真实本地供应商设置、Portal/AuthSDK和会话生命周期有当前证据 | 云授权、投递、真实云轮换、多实例同步分项验收；不扩充为全供应商发布门槛 |
| 质量 | 已有BFF/SQLite/SDK和真实浏览器检查，Core/后台构建记录 | 不同版本证据统一复验；全库类型/旧失败suite分类、性能与对比度仍需记录 |
| 开源/对外 | 当前指南和部分接入文档已存在，MIT方向已定 | 根LICENSE/SECURITY/CONTRIBUTING/CHANGELOG、历史秘密/镜像与生产依赖处置、公开演示和Release尚未闭环 |

## 7. 待决定事项

| 编号 | 决策 | 当前建议/限制 |
| --- | --- | --- |
| D-01 | 对外名称、定位与品牌资产 | **已定：Mosaic Base**（简称 Mosaic），独立运营，主 Logo 为紫色 A“三块俯视图”，左宽右窄、横向底座。Foundation 是可共享的技术基础，不作为本产品名或 Logo 来源。产品是可自部署的应用平台，CMS 是首个内置应用，不追加到名称。当前资产和使用规则见 [品牌指南](BRAND.md)。自有包scope已统一 `@mosaic-base/*`、根项目 `mosaic-base`；CLI/SDK导出及存量配置/协议仍按[技术标识](NAMING.md)迁移，目标CLI `mosaic`、变量 `MOSAIC_*`、请求头 `x-mosaic-*`；数据库表保留 `op_*` |
| D-02 | 开源许可证、资产许可与贡献方式 | **已定：MIT，版权主体 Morphix**，根 LICENSE 为 `Copyright (c) 2026 Morphix`，自有包一致；第三方保留原许可。贡献采用 MIT 入站，不增加强制 DCO/CLA；许可、品牌使用边界见 [第三方说明](../THIRD_PARTY_NOTICES.md) 和 [贡献指南](../CONTRIBUTING.md)。公开安全渠道与发布风险在 T10/T12 验收 |
| D-03 | 后台技术方案及页面范围 | **2026-10-05 重新决定：实现新版本后台，后续在新版本上工作**，不再沿用 `optimus-ui` 演进（其在新后台覆盖相应功能前保持原样）。当前mosaic-admin已使用Next App Router与应用内官方shadcn。真实工作区范围和未迁移页面见功能验证清单，不能用预览稿导航推断全部功能完成 |
| D-04 | Docker 支持组合与官方演示环境 | [默认组合](SELF_HOSTING.md)为 Core、Portal、Admin、Default Site、一个私有 PostgreSQL 实例、数据库认证状态和本地媒体。Redis 按需启用。平台库（TypeORM）支持 SQLite、MySQL、PostgreSQL 三种用户可选数据库，PostgreSQL 为默认内置；Payload 完整内容模式当前为 PostgreSQL-only，MySQL 部分模块存在 schema-drift 遗留、MySQL/SQLite 生产链验收待补，见[支持组合](INFRASTRUCTURE.md#default-running-combinations)。自托管以 Coolify 优先、Dokploy 第二；对象存储支持范围和公网部署按[存储指南](STORAGE.md)及[执行计划](public-build/EXECUTION_PLAN.md)验收 |
| D-05 | 首版语言、缺失译文及生效时限 | 后台界面提供中英文。内容语言由站点选择，保存时规范化语言标签。短文案按默认语言回退，未发布的文章译文维持未发布状态。内容更新的发布验收目标为 60 秒 |
| D-06 | 官方后台演示是否允许编辑 | **已定：公开演示不可编辑**（2026-10-05）。不发放管理员账号，目前演示实例由维护者自用，想编辑的人通过自部署。访客体验限于官网、博客、文档与自部署路径；后台以截图 / 视频呈现 |
| D-07 | 首版版本与维护承诺 | 已定目标 v0.1.0-alpha；公开发布时固定实际版本，用户数据保护与破坏性变化说明独立于 dev 测试数据规则 |
| D-08 | 原商业计划书、目标受众及交付/分发范围 | 材料编写前确认原稿位置/版本、受众与格式；本轮未在仓库定位原稿，不阻塞首版发布 |

这些决定用于固定需求边界。选取品牌、许可和部署环境不会被伪装成已完成的需求。

## 8. 可选增强与后续范围

P1 候选：版本记录查看与取回、多人并发编辑冲突保护、站内关键词搜索、定时发布的完整体验、更多站点模板、第三种语言、文章分享增强、更多镜像架构、额外存储部署组合。

后续独立立项：任意 Page/Block 拖拽搭建、Collection 全面重构、多租户 SaaS、应用市场、同页业务module微前端、Auth Core 独立、原生短信厂商、新的扫码/设备认证、供应商管理 OAuth、云端内置社交授权、真实支付和 AI 闭环。无头能力、双端MF与首版业务Zone及接入管理纳入T16需求，能力MF不等于同页业务微前端。

首版范围只包含与上述主场景直接有关的能力；跨模块旧待办见 [TASKS](../TASKS.md)。

## 9. 整体任务进度

**本表是整体状态的唯一入口。** 当前工作分支为main；`public-build/v2-baseline`是历史回退点，不包含后续全部交付。源代码、真实工作区和各日期验收一起核对，不能将旧基线缺失、过程稿勾选或某次测试数量当成当前完成度。

实施顺序：Setup 独立板块优先，其后逐块完成后台/API/SDK与功能验收，再根据SDK改造C端为可扩展的基座应用，最后将真实扩展流程沉淀为应用开发Skill。详见[执行计划](public-build/EXECUTION_PLAN.md)。

AI翻译等待Agent基础；T09备份恢复和三项业务服务按用户决定延期。模块验收通过不等于整版发布通过，不计算缺乏统一权重的“完成百分比”。

T14理念博客与T15开发者文档已交付。T16已完成仓库内六阶段闭环：独立Shell/MF、简单登记与应用映射、认证生命周期、独立默认站/服务端Portal、Notes用户流程及生产容器安装/重建。T17已完成本地仓库外应用/package/MF制品、独立部署与升级验收。版本/兼容/依赖和复杂发布治理仍延期。Zeabur已停服，真实公网部署改按[自托管多供应商决策](public-build/ITERATION_DIRECTION_20261021.md)在最终部署环节验收；当前本地双HTTPS与ARM64/SQLite/local验收不代替公网部署、其它运行组合或T10–T12整版公开交付。

**2026-12-14 应用交付预发布**。[Mosaic Base v1.2.0](https://github.com/Morphicai/MosaicBase/releases/tag/v1.2.0) 已公开，单镜像 `ghcr.io/morphicai/mosaic:1.2.0` 支持 amd64 和 arm64。[单镜像冒烟测试](https://github.com/Morphicai/MosaicBase/actions/runs/49271623960)已通过，安装与交付文档可从发布页访问。A-01–A-12 整版验收和官方只读演示仍按原计划推进。

**2026-12-24 共享 Dev**。集成版本 `bfc2ec7d` 已部署，管理员登录、已有导航菜单读取及公开 Portal 菜单渲染通过。同一部署宿主使用同版镜像，在隔离环境验证了菜单写入与权限、应用登记及内容发布经 Gateway 可读。Commerce 通过独立部署配置启用。P4 通过隔离环境验收并归档，Paddle 一次性沙箱与履约交接已于 2026-12-29 归档，固定月付也已归档。完整 Public Build 仍按 A-01–A-12 验收。[共享 Dev 证据](../openspec/changes/archive/2026-12-24-add-commerce-product-content/handoff.md#2026-12-24-共享-dev-验收) · [P4 验收](../openspec/changes/archive/2026-12-24-add-commerce-product-content/tasks.md#交接验收对照) · [Paddle 一次性归档](../openspec/changes/archive/2026-12-29-add-commerce-paddle-checkout/tasks.md) · [Paddle 月付归档](../openspec/changes/archive/2026-12-30-add-commerce-paddle-subscriptions/tasks.md)。

**2026-12-08 公开状态只读复核**：`Morphicai/MosaicBase` 为 PUBLIC，`main` 为 `5f4b4c0f`；Git 标签已有 `v1.0.0`–`v1.1.10`，其中 `main` 比 `v1.1.10` 前进 2 个提交，GitHub Releases 仍为空。GHCR 的单镜像与四个分角色镜像均可匿名读取 `latest`、`sha-5f4b4c0fe0b6`、`1.0.0` 和 `1.1.10`；镜像版本标签不带 `v` 前缀，`v1.0.0`/`v1.1.10` 形式的镜像标签返回 404。当前单镜像 `latest` 与 `sha-5f4b4c0fe0b6` manifest 相同，均含 amd64/arm64；[main 单镜像 CI](https://github.com/Morphicai/MosaicBase/actions/runs/48044277234) 的构建和 smoke 均成功。Private Vulnerability Reporting 仍为 disabled。`portal.dev.example.test` 与 `admin.dev.example.test/login` 匿名 GET 为 200，Setup 状态显示已初始化；它们是开发体验站，不是已通过 T11 同版只读验收的官方演示。上述事实分别证明源码可见、标签/镜像可读取和开发站可访问，不合并冒充完整 Public Build。

| 任务 | 可交付结果 | 依赖 | 当前状态 | 剩余范围 / 限制 | 依据 |
| --- | --- | --- | --- | --- | --- |
| [T01 范围与技术决策](public-build/tasks/01-release-baseline.md) | 首版范围、技术与部署方向 | 无 | **方向已定** | 备份延期已明确反映到 PB-10/A-08/T10/T12；版权为 Morphix，自有 MIT 与第三方许可分开说明 | [当前计划](public-build/EXECUTION_PLAN.md)、D-01–D-08 |
| [T02 Docker与首次安装](public-build/tasks/02-runtime-install.md) | 干净部署、Setup、登录、持久化 | T01 | **本地生产安装已验收，公开部署另验** | [当前生产容器验收](../openspec/changes/archive/2026-10-15-public-build-production-install-closure/verification.md)覆盖空卷/真实验证码、镜像依赖与隔离、缩略图/字节、配置/身份和保留卷重建；公网HTTPS与同版候选另验 | [Docker记录](../openspec/changes/archive/2026-10-09-public-build-t02-docker-install/verification.md)、[Zeabur入口/空卷验收](../openspec/changes/archive/2026-10-16-zeabur-deployment-kit/verification.md)、[部署指南](SELF_HOSTING.md)、[local/RustFS最终镜像验收](../openspec/changes/archive/2026-10-16-storage-s3-provider-expansion/verification.md)、[默认无Redis与可选Redis验收](../openspec/changes/archive/2026-10-16-optional-redis-runtime/verification.md) |
| [T03 品牌与组件](public-build/tasks/03-brand-design-system.md) | 品牌、官方shadcn、主题与组件用法 | T01 | **后台模块已验收** | 没有自建UI组件包；全页/跨应用/对比度及公开品牌使用声明仍需相应验收 | [品牌](BRAND.md)、[界面验收](../openspec/changes/archive/2026-10-11-admin-ui-language-component-parity/verification.md) |
| [T04 入口与权限](public-build/tasks/04-admin-workspace.md) | Setup/登录、权限导航、退出/错误 | T01、T03 | **基础模块已验收** | Setup production进程/迁移/真实验证码/重启已补验；个人资料/改密/帮助已有新验收，改密/重置撤销旧身份；独立设备明细管理与公网部署另验 | [基础](../openspec/changes/archive/2026-10-06-public-build-admin-foundation/verification.md)、[Setup](../openspec/changes/archive/2026-10-15-public-build-setup-closure/verification.md)、[嵌入](../openspec/changes/archive/2026-10-10-public-build-admin-embed-parity/verification.md) |
| [T05 内容与媒体](public-build/tasks/05-content-media-publishing.md) | 分类、编辑、媒体、预览、发布/撤下 | T04 | **PostgreSQL 内容闭环已验收，整版候选待复验** | 内置内容、站内自定义模型及独立应用自有内容均已通过验证。元数据从草稿到发布更新各处引用，固定预览保留签发值。高级模型能力见[后续范围](../openspec/changes/archive/2026-11-28-unify-content-management-with-payload/tasks.md#后续范围)，外部对象存储按[供应商清单](../openspec/changes/storage-cloud-provider-verification/tasks.md)验证 | [空卷与三层内容最终复验](../openspec/changes/archive/2026-11-28-unify-content-management-with-payload/implementation-handoff.md#最终交付复验)、[字段引用验收](../openspec/changes/archive/2026-11-27-add-content-field-metadata-references/tasks.md#验收记录) |
| [T06 配置与官网博客](public-build/tasks/06-site-config-portal.md) | 通用配置、SSR、SEO与语言URL | T03、T05 | **已实现，部分验证** | [当前站点闭环](../openspec/changes/archive/2026-10-15-public-build-site-settings-closure/verification.md)已验全部通用字段、实际SDK/匿名品牌SEO、语言启停/回退/即时重定向；公网域名/HTTPS与最终候选另验 | [瘦身](../openspec/changes/archive/2026-10-10-public-build-site-config-slim/verification.md)、[英文默认](../openspec/changes/archive/2026-10-11-english-bootstrap-defaults/verification.md) |
| [T07 多语言](public-build/tasks/07-localization.md) | 文章译文、UI双语、动态词条与SDK | T06 | **主链已验收，完整体验未验** | [当前词条SSR/CSR验收](../openspec/changes/archive/2026-10-15-public-build-i18n-runtime-closure/verification.md)已验证独立消费/缓存/回退/重试和管理保护；编辑器窄屏/失败已有内容验收；模板页整体翻译与全键盘/性能仍需候选复验 | [译文](../openspec/changes/archive/2026-10-10-public-build-t07-translation-closure/verification.md)、[词条](../openspec/changes/archive/2026-10-10-public-build-i18n-admin-parity/verification.md)、[后台双语](../openspec/changes/archive/2026-10-11-admin-ui-language-component-parity/verification.md) |
| [T08 用户与认证](public-build/tasks/08-users-auth-management.md) | 账号/角色、C端用户、来源/项目与恢复 | T04 | **本地闭环已验收，云方式分项验证** | [账号权限新验收](../openspec/changes/archive/2026-10-15-public-build-users-access-closure/verification.md)覆盖新后台完整写流程、角色/实际登录、随机重置和CLI恢复、C端用户/实际AuthSDK启停；[当前认证验收](../openspec/changes/archive/2026-10-15-public-build-auth-integration-closure/verification.md)补齐策略/争议、真实本地供应商settings/Portal/SDK/吊销；云授权/投递/轮换仍分项验收；[身份架构重构](../openspec/changes/identity-source-method-application/tasks.md)（来源→方式→应用三层+统一链）已完成 P1/P2 并经独立黑盒复验（2026-11-03），剩余抽包（3.1/3.2）与文档重写（4.1） | [用户API验收](../openspec/changes/archive/2026-10-09-public-build-t08-users-auth/verification.md)、[认证主链](../openspec/changes/archive/2026-10-10-public-build-auth-console-parity/verification.md)、[功能清单](public-build/ADMIN_FUNCTION_VERIFICATION.md) |
| [T09 完整备份恢复](public-build/tasks/09-backup-recovery.md) | 干净实例恢复内容与图片 | T02、T05 | **明确延期** | 无完整跨实例演练；不得声称卷重建即完整恢复 | [待办](../TASKS.md) |
| [T10 开源准备](public-build/tasks/10-open-source-readiness.md) | 许可、安全处置与公开接入资料 | T01–T08；T09明确延期 | **源码已公开，开源准备尚未全部收口** | 2026-12-08 实测仓库为 PUBLIC，GHCR 镜像可匿名读取；Morphix MIT/分发声明、既有脱敏扫描与CI基线仍按归档证据追溯。私密报告渠道已选定 GitHub Private Vulnerability Reporting，但实测仍 disabled，不能声称报告渠道已经可用；公开资料的全新环境安装复核、最终同版交付与公网演示继续分别在 T10–T12 验收 | [文档入口](README.md)、[安全报告](../SECURITY.md)、[当前计划](public-build/EXECUTION_PLAN.md) |
| [T11 官方演示](public-build/tasks/11-official-demo.md) | 同版公网只读体验与资料 | T06–T10 | **开发体验站可访问，官方只读演示未验收** | 2026-12-08 匿名 GET 开发站首页和后台登录页均为 200，Setup 已初始化；未据此推断匿名只读范围、写入拒绝、数据边界或候选版本。官方演示仍需同版域名/HTTPS、只读体验和 Setup 关闭验收；不外发管理员账号 | D-06、[任务要求](public-build/tasks/11-official-demo.md) |
| [T12 整版发布](public-build/tasks/12-public-release.md) | 同版场景、标签/镜像/文档与反馈 | T01–T11，明确延期除外 | **v1.2.0 已预发布** | A-01–A-12 整版验收和同版官方演示待验收 | [主场景](#5-首版验收主场景)、[发布指南](RELEASING.md) |
| [T13 商业与演示材料](public-build/tasks/13-business-plan-product-presentation.md) | 按已发布产品更新商业与演示资料 | T12 | **发布后，未开始** | 原稿/受众/格式仍需明确，不阻塞首版开发 | D-08 |
| [T14 Mosaic理念博客](public-build/tasks/14-mosaic-blog.md) | 真实反映分层与组合的中英文章及流程图 | T05–T07 | **已交付，本地体验站已发布** | 三组中英正文、封面/流程图与真实CMS/SDK/字节/译文/索引验收完成；公网发布仍按T11/T12 | [博客验收](../openspec/changes/archive/2026-10-16-public-build-mosaic-story/verification.md) |
| [T15 开发者文档](public-build/tasks/15-developer-documentation.md) | 按用户任务组织的文档、当前API/SDK与可运行示例 | 当前SDK、T14叙述；T16/T17随交付完善 | **已交付，开发/生产文档验收通过** | 21个双语文档、真实导航/目录/搜索、12段编译及适用读取通过；外部云授权、全新安装复验与后续扩展不由文档验收代替 | [文档验收](../openspec/changes/archive/2026-10-16-public-build-developer-docs/verification.md)、[SDK入口](SDK.md) |
| [T16 无头基座与接入管理](public-build/tasks/16-portal-application-base.md) | 可插拔能力、双端MF、独立C端基座、接入管理与Zone用户流程 | 当前SDK/Auth/Portal/服务治理、T15 | **仓库内闭环已验收** | 六阶段与默认无Redis生产组合通过，Mosaic Site 主站的安全双语故障提示、主题和显式恢复已补验；实际公网部署、额外CPU/数据库/云账号及T17另验；复杂MF治理延期 | [主站收尾](../openspec/changes/archive/2026-10-18-mosaic-site-shell-closure/verification.md)、[正式SDK组合规范](../openspec/specs/shell-sdk-composition/spec.md)、[设计记录](../openspec/changes/archive/2026-10-17-headless-capability-foundation/design.md)、[生产验收](../openspec/changes/archive/2026-10-17-headless-capability-foundation/verification-p6.md) |
| [T17 外部开发者扩展](public-build/tasks/17-external-developer-extension.md) | 仓库外应用/package/MF开发、交付、部署、集成和升级走查 | T15、T16及真实交付制品 | **本地独立交付已验收** | 9包实际制品、外部生成/SDK包/第二Next安装与构建8组、无Redis正式镜像业务39组通过，含SSR/CSR/双用户/只读、故障恢复、MF第二版、保留卷重建和停用隔离；公共发布/公网及额外运行组合另验 | [接入指南](DEVELOPER_KIT.md)、[验收](../openspec/changes/archive/2026-10-19-external-application-delivery/verification.md)、[应用Skill](../.agents/skills/mosaic-app-development/SKILL.md) |
| [T18 多存储连接与动态配置](history/public-build/STORAGE_MANAGEMENT_REQUIREMENTS.md) | 多连接并存、动态上传路由、文件归属与配置安全切换 | T05、现有存储适配与权限 | **已闭环（本地生产组合）** | 21项任务完成：后台/SDK/实际C端19组浏览器验收；当前Linux arm64三应用镜像与真实RustFS的23组新卷安装、多桶/切换、权限、Logo及保留卷重建通过。默认无Redis/local无需存储根密钥；云账号/公网部署仍独立待验 | [当前指南](STORAGE.md)、[实际证据](../openspec/changes/archive/2026-10-19-storage-multi-connection-management/verification.md)、[归档任务](../openspec/changes/archive/2026-10-19-storage-multi-connection-management/tasks.md)、[云端待验](../openspec/changes/storage-cloud-provider-verification/tasks.md) |
| [T19 业务操作安全与管理体验](history/research/BUSINESS_IMPROVEMENT_PLAN_2026-10-19.md) | 内容编辑/发布、词条/站点/MF控制、管理员会话、应用运维与工作台 | 现有后台/API/SDK、T16/T18；外部案例使用T17 | **已完成：A–E闭环** | 内容快照/发布安全和配置修订/签名影响确认/SDK刷新已验收；B含独立SQLite/MySQL26项、生产源码62组与同版无Redis容器32组；T17外部交付已完成；D管理员会话/恢复含生产浏览器、MySQL/Redis、默认容器44组与Redis容器33组及T17嵌入回归；E关系/配置CAS（SQLite/MySQL）、聚合/有界诊断/影响预览/工作台summary经隔离环境验证，同版`--with-notes`生产组合42/42含T17 Notes运维场景与保留卷/重启语义，迟到/并发诊断端到端5/5；未迁移体验库 | [A验收](../openspec/changes/archive/2026-10-19-content-editing-publication-safety/verification.md#8-最终交付与限制)、[B验收](../openspec/changes/archive/2026-10-19-managed-configuration-change-safety/verification.md#最终交付与限制)、[D验收](../openspec/changes/archive/2026-10-19-admin-session-account-recovery/verification.md#最终交付)、[E验收](../openspec/changes/archive/2026-10-19-application-operations-workspace/verification.md)、[总方案](history/research/BUSINESS_IMPROVEMENT_PLAN_2026-10-19.md)、[待办索引](../TASKS.md) |

### 9.1 状态含义

“模块已验收”仅说明表中具体模块与证据范围；“部分验证”表示仍缺同类功能的动作或环境；“候选复验未完成”表示不能用不同日期/不同UI/不同存储的结果合成整版通过。延期保持未完成事实。功能层证据以[后台实现与验证清单](public-build/ADMIN_FUNCTION_VERIFICATION.md)为准。

### 9.2 与基线无关、但为闭环必需的未编号工作

以下不在 T01–T12 里，但当前基线缺它则业务链路不完整：

| 项 | 现状 |
| --- | --- |
| C 端与后台接上本版数据层 | C 端数据接线、文章译文与通用站点配置已交付；动态词条由公开 API/I18nSDK 在博客提示和文档页面消费 |
| 管理端 SSO | 协议栈与 C 端完全同一份；身份架构重构（2026-11-02）后并入统一认证链：应用为一等公民数据行（Realm 持 `applicationKey`、方式经发布记录关联、完成出口按 `admin-prebind` 车道分发），独立 admin-sso begin 端点已删除。登录/票据回跳/首次登录绑定、后台「应用」分区管理域配置与管理员身份预绑定已实现并验收，Keycloak 线在新模型下复跑通过；使用说明见[管理端 SSO](AUTH_ADMIN_SSO.md)；真实飞书自建应用凭据联调待用户侧提供，见[归档任务](../openspec/changes/archive/2026-10-22-admin-sso-identity-providers/tasks.md)与[身份架构重构任务](../openspec/changes/identity-source-method-application/tasks.md) |
| 租户 SSO 域名路由 | B 端企业客户经 generic-oidc 自带 IdP 接入：邮箱域名路由发现（identifier-first，匿名限流、防枚举）、租户级强制 SSO（统一链服务端拦截 `ssoRequired`，入口层 + 服务端双层）与管理后台域名配置已实现，使用说明见[租户 SSO 域名路由](AUTH_TENANT_SSO.md)；Keycloak 线真实联调已于 2026-11-02 通过（路由、JIT 开户、enforced 放行与拦截），Entra ID 线待用户侧租户提供后复用同一流程验证；变更已归档，见[归档任务](../openspec/changes/archive/2026-11-02-tenant-sso-domain-routing/tasks.md) |

基础服务治理不另混入 T09 备份：`/services` 已完成登记/发现、Gateway 状态、声明审批、安装失败/重试及事件，并保护内置服务；当前编辑/回滚路由、轮询竞争和嵌入恢复已补验，见 [服务扩展验收](../openspec/changes/archive/2026-10-15-public-build-service-extension-closure/verification.md)。子应用宿主沿用该目录，不表示 module 微前端或具体业务服务的全部页面已经迁完。

### 9.3 历史记录的使用边界

早期v1使用过被否决的视觉层，v2基线又缺少当时新界面；二者均为历史时点。当前main已有mosaic-admin和C端数据接线，不再重复“新后台/Compose不存在”的旧描述。[v2快照](history/public-build/BASELINE_V2_2026-10-05.md)、[旧执行计划](history/public-build/EXECUTION_PLAN_BEFORE_REVIEW_2026-10-11.md)与[过程索引](history/public-build/README.md)供追溯。历史记录保留原限制和未完成项，不按归档数量判定Public Build完成。
