# 新后台实现与验证清单

本页核对 mosaic-admin 的真实工作区、Core/BFF 调用和已有验收。整体发布进度只在 [主需求 §9](../PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度) 维护。`/demo/*` 是界面外观稿，不作为真实业务实现或验收证据。

清单以源码和各模块的实际验收记录为依据；Setup 已补充 2026-10-15 production 进程验收，其余行不自动视为本轮重新验证。历史验收证明其记录日期、代码和环境下的行为；后续实现仍存在时可作为依据，但公开发布必须在同一候选版本复验。

“已实现”来自源码直接观察；“已验证”指所链接验收记录明确描述的检查，本次不重新证明历史测试。对未找到足够记录的动作标记为待验，不断言它从未被任何人测试过。

## 如何读验证状态

| 表述 | 含义 |
| --- | --- |
| 真实浏览器验收 | 记录中实际操作新后台或访客页面并核对结果，注明是否临时数据库、示例服务或真实供应商 |
| 真实 API / SQLite 验证 | 请求或数据库行为已测，但不自动表示用户在新界面完成过全部操作 |
| fixture / 单元验证 | 验证局部边界或错误分支，不代表生产部署或供应商可用 |
| 实现存在、证据不足 | 可见源码与调用，尚无足够的对应操作验收记录 |
| 未实现 / 延期 | 真实工作区没有该能力，或按产品决定暂不开放 |

## 真实工作区的功能与证据

| 功能 / 路径 | 已实现的能力 | 验证到哪一层 | 还缺什么 |
| --- | --- | --- | --- |
| Setup `/setup` | 创建站点/首个管理员，重复安装和并发保护；英文默认数据，双语内容保留 | [基础验收](../../openspec/changes/archive/2026-10-06-public-build-admin-foundation/verification.md)、[种子验收](../../openspec/changes/archive/2026-10-11-english-bootstrap-defaults/verification.md)，以及[Setup独立验收](../../openspec/changes/archive/2026-10-15-public-build-setup-closure/verification.md)：正常production入口、迁移、真实Redis/验证码、临时SQLite、重启与中英文；并发HTTP测试另有覆盖 | 当前完整 production Docker/Compose 空卷初次 Setup；完整首次使用 onboarding 不是现有 Setup 本身 |
| 登录、导航、退出 | 验证码/密码、HttpOnly Cookie、权限导航、过期/停用拒绝、故障重试 | 基础验收含正常验证码登录、退出和权限/故障；[BFF 测试](../../packages/mosaic-admin/tests/session.test.ts)验证 Origin、HTTPS Cookie、故障/过期 | 公网 HTTPS/origin；改密/重置绑定凭据版本并撤销旧身份；普通退出只清当前浏览器Cookie，没有设备会话管理页 |
| 个人资料与帮助 `/personal` | 当前主体资料、自主改密、会话与恢复说明；无用户管理权限也可自助 | [个人账户验收](../../openspec/changes/archive/2026-10-15-public-build-account-workspace-closure/verification.md)：真实SQLite、12项浏览器、旧身份撤销与中英/键盘/窄屏 | 没有设备会话管理页；外部自省缓存按TTL感知撤销 |
| 工作台 `/` | 真实账号信息、文章入口和权限提示 | 浏览器进入/身份回读已验收，见基础验收 | [工作台源码](../../packages/mosaic-admin/src/app/%28workspace%29/page.tsx)没有业务统计仪表盘；不能把预览稿统计当成已接入 |
| 分类 `/categories` | 创建/编辑/删除、树形展示、搜索、分类配置、内置分类保护；内置配置只提交允许字段 | [内容闭环](../../openspec/changes/archive/2026-10-15-public-build-content-publishing-closure/verification.md)包含网络失败/重试、实际增改删和内置描述保存；Core拒绝改内置标识与注入ID/属性；使用官方Card/Table后开发与生产无水合异常 | 文章数量统计、删除时迁移文章、展开折叠不属于当前能力；分类单页完整键盘/宽度组合另验 |
| 文章列表 `/articles` | 关键词、分类、状态/语言筛选、分页、译文状态和编辑入口 | [内容闭环](../../openspec/changes/archive/2026-10-15-public-build-content-publishing-closure/verification.md)真实分类选择、URL保留及BFF/Core匹配回读；译文列表与搜索另有历史记录 | 完整大数据量分页交互未在本轮浏览器验收 |
| 编辑器 `/articles/editor/*` | Tiptap、标题/摘要/正文、slug、分类、封面/SEO/权重、保存/发布/撤下、未保存提示；首次直接发布进入实际ID | [内容闭环](../../openspec/changes/archive/2026-10-15-public-build-content-publishing-closure/verification.md)：production后台23项浏览器，HTTP/断网保留输入并可重试，v1/v2隔离、实际SDK、真实授权预览、只读、360/768及键盘；Core33、SDK23、BFF23、Portal207 | 当前local媒体插入、封面及匿名图片已补验，见媒体行；不含全功能历史恢复或定时发布 |
| 发布隔离与授权预览 | 当前草稿/对外版本分离、签名预览、Portal 渲染、预览 noindex、发布/撤下 | [M4](../../openspec/changes/archive/2026-10-09-public-build-m4-publish-workflow/verification.md)有浏览器授权预览；[旧发布边界记录](../history/public-build/T05_CONTENT_MEDIA_ACCEPTANCE.md)与现行公开版本查询为数据层依据 | 在当前新后台 + local provider + production 镜像完整复验 v1→v2草稿→预览→发布→撤下及缓存时限；旧 Quill/MinIO 验收不能代替它 |
| 版本与定时发布 | 编辑页显示当前/公开版本摘要；模型含 scheduledAt | [编辑页源码](../../packages/mosaic-admin/src/components/article-editor-form.tsx)可见实现 | **没有完整历史版本列表、取回/回滚、内容差异高亮或完整定时发布界面**；模型字段不算已完成工作流 |
| 文章译文 | 同组新建译文、独立编辑/发布/撤下、缺失状态、语言内slug、前台译文切换 | [内容闭环](../../openspec/changes/archive/2026-10-15-public-build-content-publishing-closure/verification.md)实际中英分别发布/撤下，SDK不暴露草稿，已发布译文列表实时变化；SEO/sitemap历史验收另有记录 | 更多语言代码可保存，Portal全部界面翻译未完成 |
| 媒体 `/media` 和选择器 | 明确公开/私有上传、原名和完整对象键、HTTP搜索/筛选/分页、拥有者预览/复制/打开、正文插图与封面；失败保留和重试 | [当前媒体验收](../../openspec/changes/archive/2026-10-15-public-build-media-closure/verification.md)：production后台、真实local文件/缩略图/字节、MP3/WebM播放、剪贴板降级、选择器请求次数及恢复、匿名文章图片、中英/窄屏/主题/焦点 | Docker卷重建和云存储另验；播放编码取决于浏览器；PDF/其他文件只提供打开或下载，不声称完整键盘审计 |
| 媒体权限与引用删除 | 默认私有、匿名只读登记公开对象；后台拥有者认证读取且no-store；内容版本/站点引用拦截删除 | [当前媒体验收](../../openspec/changes/archive/2026-10-15-public-build-media-closure/verification.md)：匿名/其他主体拒绝私有原图及缩略图、只读写403、未引用删除清原图/缩略图、引用409；完整Core重启后对象SHA256及权限一致 | 本地进程重启不等于Docker卷重建或完整备份恢复；远程存储未在本轮实测 |
| 站点 `/site` | 公开地址、Logo、按语言名称/描述/SEO、默认和启用语言；品牌/SEO/语言三分区 | [M5](../../openspec/changes/archive/2026-10-09-public-build-m5-site-config/verification.md)为旧较宽契约；[瘦身](../../openspec/changes/archive/2026-10-10-public-build-site-config-slim/verification.md)与[英文种子](../../openspec/changes/archive/2026-10-11-english-bootstrap-defaults/verification.md)为当前范围，含 SQLite/HTTP/Portal | 瘦身后的全部字段在当前后台真实保存→匿名 Portal/SEO 生效；旧导航/页脚保存验收已不适用，相关字段已经删除 |
| 动态词条 `/i18n` | 命名空间、词条多语言编辑、缺失筛选、备注、事务导入/导出、补缺 | [词条验收](../../openspec/changes/archive/2026-10-10-public-build-i18n-admin-parity/verification.md)：真实 SQLite、浏览器增改删/回导、只读写拒绝，增加 ja-JP 后回读 | AI 翻译延期；任意语言代码支持不等于后台静态界面已翻译成该语言 |
| 词条 API/SDK/C端 | 匿名 API、I18nSDK 缓存/清理、博客搜索提示和 `/docs/sdk/i18n` SSR 示例 | 词条验收 + [撤下回归](../../openspec/changes/archive/2026-10-11-defer-business-subapps/verification.md)包含实际 SDK 与访客消费 | 独立 CSR 应用接入尚无同范围浏览器案例；目标译文缺失时 API 的中文源文回退与站点默认语言独立 |
| 运营账号 `/users` | 创建/编辑/角色绑定、启停/删除保护、确认后随机临时密码重置 | [用户权限验收](../../openspec/changes/archive/2026-10-15-public-build-users-access-closure/verification.md)：production后台22项浏览器，实际账号登录、失败保留、重置旧身份失效；Core31项、回归51项、BFF22项、CLI19项 | 本机恢复只支持SQLite；临时口令不强制单次使用，批量导入不在当前界面范围 |
| 角色 `/roles` | CRUD、动态授权目录、权限勾选、绑定删除保护 | [用户权限验收](../../openspec/changes/archive/2026-10-15-public-build-users-access-closure/verification.md)：界面创建/编辑/授权/回读，目标账号实际登录、解绑失权、删除账号释放绑定；真实SQLite验证名称筛选与分页 | 沿用既有非超管不可自绑新角色/修改自身角色权限的策略；更高级委托授权不在本轮 |
| C端用户 `/client-users` | 列表/详情/来源、启用/停用 | [用户权限验收](../../openspec/changes/archive/2026-10-15-public-build-users-access-closure/verification.md)：后台发布原生方式，实际AuthSDK注册/登录，读取用户详情，停用后SDK及受保护接口拒绝，启用后重新登录 | 未提供完整删除、账号归属人工迁移或所有外部供应商验收 |
| 认证 `/auth-providers` | 来源接入/配置/检查、方式导入、项目发布/预览、目录/策略、争议、归档、readiness与可用供应商设置 | [认证闭环](../../openspec/changes/archive/2026-10-10-public-build-auth-console-parity/verification.md)：9项真实浏览器/本地 AuthSDK、38项Core、13项BFF；来源创建、目录创建、发布、注册登录、吊销、恢复暂停 | 策略修改/争议操作等高级动作的逐项浏览器验收；Better Auth远程设置、云授权、邮件/SMS、秘密轮换未在此次新后台验证 |
| 服务治理 `/services` | 登记/发现、状态、manifest审批、安装重试、事件、启停/删除、核心服务保护 | [服务验收](../../openspec/changes/archive/2026-10-10-public-build-service-ops-parity/verification.md)：真实示例服务、Gateway及13项浏览器；Core/Gateway222项、BFF14项 | 多机公网/HTTPS和部署后的实际探测；不代表三个业务服务已验收或开放 |
| 嵌入 `/embed/{key}` | 权限菜单、服务限定120秒身份、续期、主题/语言、同源及第三方隔离 | [嵌入验收](../../openspec/changes/archive/2026-10-10-public-build-admin-embed-parity/verification.md)：24项生产后台浏览器，真实 Node示例服务与临时SQLite | 示例数据为进程内存；不代表三个业务、全部子应用界面或 module loader已完成 |
| 后台中英/主题/控件 | 本地JSON、shadcn/Radix、标准表头/留白、浅深主题、部分移动/键盘检查 | 新界面验收21项，最新撤下回归32项；[组件审计](ADMIN_UI_COMPONENT_AUDIT.md)为检查约定 | 不含 `/demo` 或外部子应用；未完成每页360/768/1440、完整键盘、对比度、性能和所有错误态的统一验收 |

## 未完成或暂不开放的真实功能

| 范围 | 事实与去向 |
| --- | --- |
| 表单、数据集合、字典、短链、ShortToken、操作日志、Agent管理页 | 旧后台或底层可能保留实现，新后台只有相关 `/demo` 外观稿，没有真实业务工作区；按[功能去向表](ADMIN_MIGRATION_REFERENCE.md)后续处理 |
| 备份管理与完整恢复 | 新后台未提供完整工作区，T09明确延期；容器卷持久化必须单独验收，不能当跨实例恢复 |
| 合伙人、营销、订单 | [撤下验收](../../openspec/changes/archive/2026-10-11-defer-business-subapps/verification.md)确认默认清单为空，旧Gateway/身份入口404，源码/业务数据保留；不显示“敬请期待”菜单 |
| 旧演示活动 | 已退役，不恢复；独立嵌入开发示例为 `examples/mosaic-service` |
| 浏览器测试入口 | test:e2e已接回foundation-acceptance并通过综合UI回归；test:setup验证正常production安装；所有命令需要满足对应构建/浏览器/Redis条件 |

## 发布前需要补的证据

1. 当前生产 Docker空卷首次安装、真实验证码、非root数据卷、媒体字节与重建持久化。历史Docker记录存在，但“已初始化测试库”不是首次Setup通过。
2. 站点配置逐字段保存/公开SDK/SEO生效、词条独立SSR/CSR与高级认证动作。账号/角色/C端用户已有独立写流程验收。
3. 当前候选整合后的内容/媒体回归与跨页面体验；本地媒体字节/权限/重启、内容发布隔离已完成各自模块验收，不代替同版Docker或全页检查。
4. 构建上下文、镜像、公开内容安全与秘密边界；依赖按生产可达范围核对，不沿用旧漏洞总数或过时suite数。
5. 同一候选版本的A-01–A-12验收、公开资料和演示部署。备份延期与原PB-10门槛需显式对齐，不伪造已完成恢复。

以上缺口并不要求重做已验收模块；详细顺序见 [执行计划](EXECUTION_PLAN.md)。
