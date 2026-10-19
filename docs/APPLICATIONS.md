# 基座应用接入

Mosaic Base通过SDK/HTTP和服务目录承载独立应用。当前可复用入口为[独立参考站点](../packages/mosaic-site/README.md)、[持久化笔记示例](../examples/mosaic-notes/README.md)和[应用开发Skill](../.agents/skills/mosaic-app-development/SKILL.md)。它们分别展示现有站点消费平台能力、应用自己持有数据与受控管理，以及Agent按规范创建扩展。

Mosaic Shell作为MF提供者/组装者和统一SDK入口的边界，见[架构](../openspec/changes/archive/2026-10-17-headless-capability-foundation/architecture.md)与[设计](../openspec/changes/archive/2026-10-17-headless-capability-foundation/design.md)。独立[最小宿主](../examples/mosaic-shell/README.md)、[参考站点](../packages/mosaic-site/README.md)和Notes已消费正式分端配置与MF；标准部署组合见[自部署指南](SELF_HOSTING.md)，Notes按可选编排加入。

管理后台的MF应用映射可设置`entryServiceKeys`，显式关联已登记的页面/管理服务条目，最多32个且包含当前owner；相同URL不会自动归为同一应用。它只属于运维元数据，不授予权限、不改变Gateway target，也不进入browser/Node bootstrap。省略该字段的MF选择更新保留额外关联，显式空数组移除额外关联；当前owner始终是直接关联。修改沿用应用的`expectedRevision`，关联变化也会推进同一管理修订。

默认主站是 Mosaic Site，页面通过 Mosaic Shell 消费能力。Notes 用于展示独立业务和自有数据，Shell Example 用于展示最小宿主，均不是主站的替代品。Portal 是服务端接入层，不提供业务页面；默认与主站组合为一个进程，也支持独立 renderer。

## 数据与能力边界

| 内容 | 归属与消费方式 |
| --- | --- |
| 页面、固定导航与业务交互 | 应用维护，不把个性化布局塞入通用站点配置 |
| 公开站点、文章与词条 | 业务SDK读取；SSR绝对API地址、公开客户端无身份，请求级memo；词条缓存按应用选择 |
| 用户登录与身份 | 独立AuthSDK/AuthUI，服务端客户端按请求创建；资源声明自己的项目/目录范围 |
| 应用业务表与迁移 | 应用自有数据库，自己负责持久化/版本与安装幂等，不连接平台表或其它业务库 |
| 页面/API路由 | 平台登记scope/target，Gateway通配转发，本地业务路由与权限由应用声明 |
| 管理入口 | 目录权限决定能否进入；120秒限定身份经SDK实时自省，业务读写权限仍分别检查 |

当前SDK导出和用法以[业务SDK](../packages/client-sdk/README.md)、[AuthSDK](../packages/auth-sdk/README.md)、[ServerSDK](../packages/server-sdk/README.md)与[管理嵌入协议](../packages/admin-embed/README.md)为准。不要重新拼一套认证接口或让菜单显隐代替服务端授权。

## 当前可运行形态

独立参考站点承载首页/博客/文档、SSR/SEO、发布媒体、多语言与身份，通过Shell取得所选MF SDK；Portal只承担服务端页面/API/Zone接入与可写Cookie交接。应用不连接平台数据库；开发专用的延期业务示例不属于公开功能。

Mosaic Notes拥有自己的SQLite文件和事务迁移。公开列表为无应用脚本的服务端HTML，只展示管理员明确发布的记录；私有页面通过Shell消费自有`notes.personal` MF，为真实用户提供CRUD。私有数据按已验证的realm/userId限定SQL，与发布记录分表。管理页继续提供受控CRUD/发布，继承宿主主题和语言，后端校验签名Gateway上下文及限定身份。Node22的实验SQLite只属于这个单进程参考，不扩大基座部署支持矩阵。

当前一条目录只有一种entryType。一个应用同时提供页面Zone与嵌入管理时，按笔记示例登记两条入口，管理target指向同一后端。Portal最多按当前60秒目录TTL发现新前缀；每次转发的Gateway仍检查当前启停，不因旧路由缓存保持访问。具体配置与本地路径复用[示例登记说明](../examples/mosaic-notes/README.md#register-two-entries-for-one-application)，不为每条业务API修改Core。

公开Zone与主站同源；不把它当成不可信JS的安全沙箱。第二/第三方管理入口继续使用opaque iframe；凭据、窗口/来源、CSP和续期约束见[嵌入协议](../packages/admin-embed/README.md)。只分发本服务派生密钥，不能分发平台主密钥；内部端口限制与当前安装协议的边界见[三方接入](THIRD_PARTY_ONBOARDING.md)。

## 服务配置写入与运维读取

服务目录的创建仅登记新条目，同名条目已存在时拒绝覆盖。`GET /api/system/services`返回每行的`id`和`configurationRevision`；编辑、启停、删除和Gateway回滚须携带查看时的`expectedServiceId`和`expectedRevision`。写入成功后使用返回的新修订；409时保留输入并重新查看，不能在提交时自动读取最新修订绕过冲突。声明批准/拒绝还须携带查看时的`pendingFingerprint`作为`expectedFingerprint`。健康、拉取时间和安装观察状态本身不推进配置修订。

`GET /api/system/service-applications/:appId/operations`提供受`platform:service:read`保护的应用聚合读取；后台同源BFF路径为`/api/service-applications/:appId/operations`。它按显式关系投影入口、配置修订、最近健康/声明/安装状态和双端MF选择；Gateway的`configured`只表示路由配置可解析，不代表上游请求已成功，MF没有真实消费端反馈时显示`unobserved`。`POST /api/system/service-applications/:appId/diagnose`对显式关联的登记目标执行既有有界health/manifest检查（并发3、总预算15秒、单阶段3秒），返回分阶段结果与安全下一步；不接受任意URL、不在Core执行远程MF、不触发业务写，即时结果不回写探测面板。`GET /api/system/services/:key/impact`返回单条目影响静态投影（显式关联应用与gatewayTargets直接引用、检查时间）及确认所需的`configurationRevision`/`serviceId`基线；预览后目标被修改的确认按409拒绝。后台"MF 与应用"的应用行提供只读运维对话框，服务目录的启停/回滚/删除确认框在提交前展示该影响预览。

`GET /api/system/workbench/summary`向登录管理端返回真实待办：逐来源校验`platform:content/i18n/storage/service:read`后才查询对应计数（草稿、缺译文、未完成存储操作、异常服务）；无权来源不出现在响应中，每来源带`available/unavailable/checkedAt`，失败不当作0。后台首页按该投影渲染待办卡片，卡片只链接到已有筛选列表。

## 新增与验收

仓库外项目使用[开发kit](DEVELOPER_KIT.md)中的实际tarball和分发生成器；安装生成自己的锁文件。workspace内继续使用下述Skill调用壳，不要求外部开发者复制平台源码或挂载其node_modules。

先按用户业务写独立spec，复用相关实现/调用方。需要起点时按仓库Skill生成新包，再替换其模型/迁移/页面；生成不是对线上登记或数据修改的授权。接入后至少验证实际适用的创建/读取/修改/删除、发布隔离、权限拒绝、失败恢复、重启与停用，并核对SSR/客户端、语言、媒体及索引等被影响的消费者。

模型测试和真实平台浏览器命令见参考README；验收用临时独立平台与应用库。接口单测、mock、存在页面或内存示例不等于持久化闭环。Notes的browser/Node MF、登录回跳、页面续期、双用户隔离与重启/停用验收命令见其README；仓库外安装与部署使用开发kit的独立业务/SDK/Next流程，范围见其交付矩阵。iframe不表示module loader；Agent翻译、完整备份与延期业务仍按各自计划。
