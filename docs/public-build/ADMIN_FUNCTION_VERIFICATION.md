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
| Setup `/setup` | 创建站点/首个管理员，重复安装和并发保护；英文默认数据，双语内容保留 | [基础验收](../../openspec/changes/archive/2026-10-06-public-build-admin-foundation/verification.md)、[种子验收](../../openspec/changes/archive/2026-10-11-english-bootstrap-defaults/verification.md)，以及[Setup独立验收](../../openspec/changes/archive/2026-10-15-public-build-setup-closure/verification.md)：正常production入口、迁移、真实Redis/验证码、临时SQLite、重启与中英文；并发HTTP测试另有覆盖 ；[T18当前生产组合](../../openspec/changes/archive/2026-10-19-storage-multi-connection-management/verification.md)补验新卷Setup、无Redis与保留卷重建 | 完整首次使用onboarding不是现有Setup本身；公网/额外CPU另验 |
| 登录、导航、退出 | 账号密码、自适应计算验证、HttpOnly Cookie、权限导航、过期/停用拒绝 | [登录保护验收](../../openspec/changes/archive/2026-10-17-admin-login-altcha/verification.md)：production Core/Admin，无 Redis，真实自动计算、重启、重放拒绝与双语/暗色/键盘/窄屏；[BFF 测试](../../packages/mosaic-admin/tests/session.test.ts)验证 Origin、HTTPS Cookie、故障/过期 | [当前镜像已补验](../../openspec/changes/archive/2026-10-18-mosaic-site-shell-closure/verification.md)，公网 HTTPS 另验；BFF 网络对端额度共享；普通退出只清当前浏览器 Cookie |
| 个人资料与帮助 `/personal` | 当前主体资料、自主改密、会话与恢复说明；无用户管理权限也可自助 | [个人账户验收](../../openspec/changes/archive/2026-10-15-public-build-account-workspace-closure/verification.md)：真实SQLite、12项浏览器、旧身份撤销与中英/键盘/窄屏 | 没有设备会话管理页；外部自省缓存按TTL感知撤销 |
| 工作台 `/` | 真实账号信息、文章入口和权限提示 | 浏览器进入/身份回读已验收，见基础验收 | [工作台源码](../../packages/mosaic-admin/src/app/%28workspace%29/page.tsx)没有业务统计仪表盘；不能把预览稿统计当成已接入 |
| 分类 `/categories` | 创建/编辑/删除、树形展示、搜索、分类配置、内置分类保护；内置配置只提交允许字段 | [内容闭环](../../openspec/changes/archive/2026-10-15-public-build-content-publishing-closure/verification.md)包含网络失败/重试、实际增改删和内置描述保存；Core拒绝改内置标识与注入ID/属性；使用官方Card/Table后开发与生产无水合异常 | 文章数量统计、删除时迁移文章、展开折叠不属于当前能力；分类单页完整键盘/宽度组合另验 |
| 文章列表 `/articles` | 关键词、分类、状态/语言筛选、分页、译文状态和编辑入口 | [内容闭环](../../openspec/changes/archive/2026-10-15-public-build-content-publishing-closure/verification.md)真实分类选择、URL保留及BFF/Core匹配回读；译文列表与搜索另有历史记录 | 完整大数据量分页交互未在本轮浏览器验收 |
| 编辑器 `/articles/editor/*` | Tiptap、正文/SEO/封面、保存/发布/撤下；编辑修订、稳定命令、409保留输入/比较/明确加载、丢失响应后不重复创建 | [内容安全验收](../../openspec/changes/archive/2026-10-19-content-editing-publication-safety/verification.md#8-最终交付与限制)：真实双用户、生产源码13组、默认无Redis当前镜像30组；旧状态不能覆盖或发布另一人的草稿，支持中英/主题/360px/键盘 | 完整历史管理界面、自动保存和实时协同未纳入；旧后台只同步安全协议 |
| 发布隔离与授权预览 | 明确versionId发布；预览绑定文章/快照/语言，后续草稿不漂移；无管理员会话、no-store/noindex | [内容安全验收](../../openspec/changes/archive/2026-10-19-content-editing-publication-safety/verification.md#8-最终交付与限制)：真实SDK/Portal/Site、篡改/跨语言拒绝、旧版本清理410与重新生成提示；保留卷替换后仍读取原签名快照 | 凭据仍可能早于到期因历史清理而失效，不建立无限保留或预览租约 |
| 版本与计划时间 | 内容版本追加写；历史读取/比较、复制恢复/清理和计划API使用文章CAS；当前UI显示编辑/公开摘要 | [内容安全验收](../../openspec/changes/archive/2026-10-19-content-editing-publication-safety/verification.md#8-最终交付与限制)：SQLite/MySQL独立连接、计划审计/硬删除、回执与历史归属通过 | 没有完整历史列表/差异高亮/恢复界面或定时发布调度工作流；字段与底层API不等于完整产品界面 |
| 文章译文 | 同组独立编辑/发布/撤下、缺失状态、语言内slug；从指定快照以单个Core命令创建，slug选择及原回执稳定 | [内容安全验收](../../openspec/changes/archive/2026-10-19-content-editing-publication-safety/verification.md#8-最终交付与限制)含译文响应丢失、slug占位/源/目标删除与重复命令；基础中英发布/撤下与SDK隔离见[内容闭环](../../openspec/changes/archive/2026-10-15-public-build-content-publishing-closure/verification.md) | 更多语言代码可保存，不等于Portal全部界面已翻译；AI翻译延期 |
| 媒体 `/media` 和选择器 | 明确公开/私有上传、原名、稳定平台键与连接/状态、HTTP搜索/筛选/分页、拥有者预览/复制/打开、正文插图与封面；失败保留和重试 | [当前媒体验收](../../openspec/changes/archive/2026-10-15-public-build-media-closure/verification.md)：production后台、真实local文件/缩略图/字节、MP3/WebM播放、剪贴板降级、选择器请求次数及恢复、匿名文章图片、中英/窄屏/主题/焦点 ；[T18当前生产组合](../../openspec/changes/archive/2026-10-19-storage-multi-connection-management/verification.md)包含Local/RustFS双连接与原图/独立缩略图桶 | 当前Linux arm64的Local/RustFS与卷重建已验；四家云账号、公网与其他CPU另验；播放编码取决于浏览器，PDF/其他文件仅打开或下载，完整键盘审计不由本项扩大 |
| 媒体权限与引用删除 | 默认私有、匿名只读登记公开对象；后台拥有者认证读取且no-store；内容版本/站点引用拦截删除 | [当前媒体验收](../../openspec/changes/archive/2026-10-15-public-build-media-closure/verification.md)：匿名/其他主体拒绝私有原图及缩略图、只读写403、未引用删除清原图/缩略图、引用409；完整Core重启后对象SHA256及权限一致 ；[T18当前生产组合](../../openspec/changes/archive/2026-10-19-storage-multi-connection-management/verification.md)含双用户/realm拒绝、存储停用恢复及容器重建 | 四家云账号和整站备份恢复仍未验；实际范围分别记录，不能用RustFS代替云账号 |
| 存储连接 `/storage` | 多连接候选保存/测试/应用、默认/用途路由、生命周期影响确认、操作恢复、独立读写权限 | [T18当前生产组合](../../openspec/changes/archive/2026-10-19-storage-multi-connection-management/verification.md)：后台/真实SDK/C端19组浏览器及当前镜像23组生产组合，包含CAS、私有隔离和保留卷重建；细项以验收记录为准 | R2/Supabase/AWS S3/TOS真实账号、Zeabur公网及多副本独立待验；不自动转换体验媒体 |
| 站点 `/site` | 通用品牌/SEO/语言；管理修订与旧保存409、输入比较/明确采用、语言影响签名确认、未保存文案保护与媒体分权 | [配置安全验收](../../openspec/changes/archive/2026-10-19-managed-configuration-change-safety/verification.md)：真实双用户、语言影响变化拒绝、SiteSDK/Portal公开形状、实际图片和无Redis同版容器/保留卷 | 导航/页脚固定；停用语言保留文章/词条但移除站点文案；公网和额外CPU另验 |
| 动态词条 `/i18n` | namespace/key、逐语言编辑/缺失提示、词条CAS、逐键逐语言导入差异/清除提示、签名确认与整批事务 | [配置安全验收](../../openspec/changes/archive/2026-10-19-managed-configuration-change-safety/verification.md)：两操作者冲突与明确采用、预览后变化/删除重建/错误批次/响应丢失、只读/中英/主题/窄屏和同版容器持久化 | merge只补空、replace仅替换文件列出的完整译文与备注，未列键保持；AI翻译延期 |
| 词条 API/SDK/C端 | 公开源文回退、namespace/locale隔离与TTL、指定范围refresh、同页独立SSR/CSR与Shell/MF消费 | [配置安全验收](../../openspec/changes/archive/2026-10-19-managed-configuration-change-safety/verification.md)：后台保存后的新SSR与真实CSR显式刷新、旧在途隔离、失败不伪装空成功；同版重建后保持值 | 不向所有已打开应用自动推送；调用方决定缓存时限及刷新时机 |
| 运营账号 `/users` | 创建/编辑/角色绑定、启停/删除保护、确认后随机临时密码重置 | [用户权限验收](../../openspec/changes/archive/2026-10-15-public-build-users-access-closure/verification.md)：production后台22项浏览器，实际账号登录、失败保留、重置旧身份失效；Core31项、回归51项、BFF22项、CLI19项 | 本机恢复只支持SQLite；临时口令不强制单次使用，批量导入不在当前界面范围 |
| 角色 `/roles` | CRUD、动态授权目录、权限勾选、绑定删除保护 | [用户权限验收](../../openspec/changes/archive/2026-10-15-public-build-users-access-closure/verification.md)：界面创建/编辑/授权/回读，目标账号实际登录、解绑失权、删除账号释放绑定；真实SQLite验证名称筛选与分页 | 沿用既有非超管不可自绑新角色/修改自身角色权限的策略；更高级委托授权不在本轮 |
| C端用户 `/client-users` | 列表/详情/来源、启用/停用 | [用户权限验收](../../openspec/changes/archive/2026-10-15-public-build-users-access-closure/verification.md)：后台发布原生方式，实际AuthSDK注册/登录，读取用户详情，停用后SDK及受保护接口拒绝，启用后重新登录 | 未提供完整删除、账号归属人工迁移或所有外部供应商验收 |
| 认证 `/auth-providers` | 来源/项目、原生及本地供应商、策略/争议、版本化settings、中英插件描述、准确就绪边界及源生命周期 | [当前认证验收](../../openspec/changes/archive/2026-10-15-public-build-auth-integration-closure/verification.md)：production后台34项、真实Better Auth/Portal/AuthSDK、两种审查与不转移/重放、策略保护、加密/不回显、版本冲突/重启、Callback复制、已用拒删/未用删除；Core50、供应商13、AuthSDK24、契约33、BFF28、Portal218 | 真实云授权、SMTP/SMS投递、云凭据轮换及多实例设置同步另验；人工恢复本身不属于审查记录能力 |
| 服务治理 `/services` | 登记/发现、状态、manifest审批、安装重试、事件、启停/删除、核心服务保护 | [当前服务验收](../../openspec/changes/archive/2026-10-15-public-build-service-extension-closure/verification.md)：23项production浏览器、真实编辑/回滚/错误竞争；Core/Gateway228项、BFF29项 | 多机公网/HTTPS和部署后的实际探测；不代表三个业务服务已验收或开放 |
| MF与应用映射 | 简单登记、分端能力选择；模块/应用读修订、更新与两类删除CAS、key重建保护、输入比较 | [配置安全验收](../../openspec/changes/archive/2026-10-19-managed-configuration-change-safety/verification.md)：引用/target/owner/grant边界、真实双用户/只读、公开投影及保留卷后管理员选择 | 保存不代表旧实例生效；browser刷新/Node重启；版本兼容与热替换治理延期 |
| 嵌入 `/embed/{key}` | 权限菜单、服务限定120秒身份、续期、主题/语言、同源及第三方隔离 | [当前嵌入验收](../../openspec/changes/archive/2026-10-15-public-build-service-extension-closure/verification.md)：30项production浏览器，真实SDK/后端、错误恢复与隔离/续期/只读/停用 | 示例数据为进程内存；不代表三个业务、全部子应用界面或 module loader已完成 |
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
2. 后台0–8板块已有各自模块验收；当前进入C端基座应用化、独立持久化应用验证与Skill。
3. 当前候选整合后的内容/媒体回归与跨页面体验；本地媒体字节/权限/重启、内容发布隔离已完成各自模块验收，不代替同版Docker或全页检查。
4. 构建上下文、镜像、公开内容安全与秘密边界；依赖按生产可达范围核对，不沿用旧漏洞总数或过时suite数。
5. 同一候选版本的A-01–A-12验收、公开资料和演示部署。备份延期与原PB-10门槛需显式对齐，不伪造已完成恢复。

以上缺口并不要求重做已验收模块；详细顺序见 [执行计划](EXECUTION_PLAN.md)。
