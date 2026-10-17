# Mosaic Shell 正式实施计划

日期：2026-10-17。产品代码基准`e33fb12`；P1基础实现及[P2配置管理](verification-p2.md)已验收，P1见[证据](verification-p1.md)，后续范围仍按清单推进；不修改体验数据。需求见[提案](proposal.md)及[能力spec](specs)，设计见[design](design.md)、[架构](architecture.md)和[C端源码拆分](client-decomposition.md)，唯一执行勾选入口为[tasks](tasks.md)。

## 1. 目标与实施方式

应用通过独立Mosaic Shell消费真实MF SDK，管理员可登记和替换能力，参考站点与Zone保留完整用户流程。Shell保持无头，基础能力可替换也可不选；管理器只负责映射、加载、实例和错误，不建设版本/依赖/发布治理。

[原型](prototype/README.md)验证了browser/Node MF、React接入、状态范围及失败恢复，但API/身份是夹具，不能代替真实平台集成。P1–P6正式实现与阶段验收已完成，最终证据见[P6](verification-p6.md)；其它任务保留其独立状态。原15个大任务细化为36项，拆细不代表完成量增加。

沿用一个OpenSpec主变更，按六阶段逐个闭环。每阶段独立提交并记录验收；阶段完成允许继续推进，不代表整个主变更可归档。全部适用任务完成、正式规范同步后再归档。

```mermaid
flowchart LR
  P1[P1 真实词条消费] --> P2[P2 后台登记与替换]
  P2 --> P3[P3 真实认证]
  P3 --> P4[P4 现有站点迁移]
  P4 --> P5[P5 Zone用户业务]
  P5 --> P6[P6 部署交付]
  P6 --> T17[T17 仓库外接入]
```

顺序依据：先证明SDK能消费真实Core，再提供后台配置；迁移站点前验证认证及Next接入，减少登录/SSR回归。随后用独立业务检验边界，最后验收同一候选的部署。静态准备可以并行，完成判断按依赖顺序。

## 2. 阶段交付与出口

| 阶段 | 使用者可以完成什么 | 主要spec | 阶段出口 |
| --- | --- | --- | --- |
| P1 | 最小应用读取后台维护的真实中英词条 | headless-capability-runtime、federated-capability-loading、shell-sdk-composition、client-sdk、i18n-public-read | browser/Node MF、React接入、无Auth/无storage组合及真实Next最小production接续通过 |
| P2 | 后台登记MF并替换应用默认实现 | capability-module-management、service-ops-workspace | 保存→持久化→bootstrap→刷新/重启→原业务使用新实现，权限拒绝有效 |
| P3 | 通过选定Auth SDK登录、续期和退出 | auth-provider-extension、headless-capability-runtime、client-sdk | 真实平台Session、身份变化清理与受控Node Provider准入通过 |
| P4 | 使用迁移后的首页、博客、文档、媒体和个人中心 | client-application-host、portal-content-rendering、shell-sdk-composition | 站点功能/SSR/SEO不丢失，独立参考应用与服务端Portal职责明确 |
| P5 | 经Zone管理自己的Notes数据 | zone-user-workflow、service-ops-workspace | CRUD、双用户授权、深链/登录回跳、持久化与停用拒绝通过 |
| P6 | 当前源码部署后完成首次安装和使用 | 上述spec的组合验收 | 无Redis默认组合、分端MF、干净Setup、卷重建、文档及同候选证据齐备 |

### P1：真实词条消费

闭环：临时Core建立独立namespace/中英词条→最小宿主加载Shell/词条MF→React和Node调用真实公开API→后台修改词条→后续读取新值。

- 建立`@mosaic-base/shell`独立工程/构建、MF runtime、默认http/storage及宿主工具，交付可运行最小宿主，不能只有库或重命名旧Next工程。
- 抽出结构化HTTP/存储契约。现有`BaseHttpService`带自动续期/重放，领域SDK依赖具体class，必须先解耦并同步调用方，避免无Auth应用产生认证请求；现有需要认证的调用同步显式接线并回归，不等P3再修复已有流程。
- 复用真实`I18nSDK`的`load(namespace, locale)`、`t(namespace, key, locale)`、`clearCache()`，原型`load(locale)`不直接升级成正式接口。
- 最小组合只选择HTTP/词条；另验storage范围/零值/TTL与缺失依赖。React入口预加载，组件同步Hook取实例，开发者维护扩展类型。
- 提前运行真实Next最小页面的production构建/启动与客户端接续；不依赖远程RSC或Next MF页面插件。完整站点迁移留P4。

出口：原始HTML含真实词条；CSR切换/清缓存后更新、不串语言；MF/HTTP故障明确且可恢复、无本地SDK后备；公开SSR不带用户Cookie，无Auth组合不触发认证请求。P1使用显式启动配置，P2切至正式bootstrap后移除临时接线，不保留并行回退。

### P2：后台登记与替换

闭环：管理员登记默认/自定义MF→给两应用选择不同实现→保存回读→刷新browser/重启Node→原业务调用生效→错误配置失败→手动改回恢复。

交付两个小配置模型、管理API/分端投影、MF列表与应用映射区。复用`platform:service:read/write`、后台中英和官方shadcn；MF不是假服务，不新增健康/安装/业务路由。

出口：配置重启保留、新能力不重建Shell、未配置/错误导出可识别、引用删除返回冲突、停用阻止后续加载；保存、加载和服务健康分别表达；匿名/只读修改拒绝。

### P3：真实认证

闭环：选定Auth MF真实登录→请求作用域Node SDK读取同一用户→可写响应边界续期/交接Cookie→退出→旧实例/用户缓存结束，后端拒绝受保护操作。

复用现有AuthClient、ServerAuthClient、AuthUI和Core Session。宿主订阅身份失效，身份变化后重建Shell；同用户续期不无条件清缓存。跨标签页只传播失效信号，不传播凭据。

受控Node MF Provider为独立验收门：部署明确选择的Driver进入现有Registry/contract suite；Connection或管理字段不能触发任意Auth代码下载。使用本地测试Driver检验真实Core事务/Session，明确上游证明是测试夹具，不声称外部云供应商验收完成。不替换Auth Core。

出口：登录/续期/退出和第二标签页重校验有效；双用户/匿名并发不串身份；过期/重放/非法证明/来源停用拒绝；释放取消订阅；秘密/Cookie不进入公开配置或产物。

### P4：现有站点迁移

闭环：后台维护品牌/词条、发布文章/上传图片→独立参考应用显示当前语言正文与图片→文档/搜索/SDK示例→个人中心登录/读取/退出。

按[C端源码拆分表](client-decomposition.md)迁移：Shell独立；应用维护页面/布局/SSR/SEO/URL语言；Portal保留API、Zone/资源分流和Cookie。优先保持当前部署进程数，分层不强制新容器。

出口：首页、博客列表/详情/预览、双语文档/搜索、媒体、语言、身份和SEO逐项回归；原始HTML有正文/图片，缺失/撤下/缺译文为真实404，故障不伪装404。固定导航/页脚留应用；公开图片字节可访问、私有媒体拒绝，不为无消费者的媒体功能新造SDK。

SSR传递同次渲染的安全browser映射/首屏数据，客户端不另取变化映射；可选能力失败不抹正文。迁移受影响的直接SDK装配，同步消费者/文档/检查脚本并删除旧委托；未迁移入口如实保留阶段状态。

### P5：Zone用户业务

闭环：统一路径进入Notes→登录回原地址→新建/读/改/删自己的记录→第二用户拒绝→独立重启保留→停用后旧页面/API拒绝。

复用`examples/mosaic-notes`，前端消费Shell，增加其业务自有MF SDK验证扩展。后端保留自有数据/迁移与服务/用户校验，不接Core Entity/平台数据库。跨Zone是新文档/上下文，不要求保留主站React树。

出口：深链/查询/资源/刷新/返回主站/续期通过；双用户及匿名授权有效；平台/应用分别重启后数据保留；新增本地路由不逐条登记。仓库内验收不替代T17。

### P6：部署交付

闭环：同候选构建镜像→空卷启动→Setup自设管理员→配置/发布/图片/词条→参考站点/Notes使用→保留卷重建→真实回读。

复用Docker/Compose/Zeabur形态，默认无Redis，沿用当前默认文件存储，不加必需制品服务。browser入口/chunk从公开源真实可达，Node源按内部入口部署；分别验证外部/内部域名与容器网络，不让浏览器访问容器localhost/私网地址。

出口：镜像无本机数据/秘密，browser bootstrap/HTML无Node私有配置；HTTPS/origin/API/MF资源路径一致；简洁Setup和持久化可用。未运行的CPU/数据库/云存储、公网Zeabur不写成已验。文档/Skill描述真实接口，不承诺未发布npm/镜像；T17另做仓库外安装/构建/部署。

## 3. 工程落点与依据

Shell/最小宿主落点已创建，其余仍为拟定路径；调整目录不改变行为契约。

| 实现组 | 计划落点/复用来源 | 处理方式 |
| --- | --- | --- |
| Shell与薄适配 | `packages/shell`、`examples/mosaic-shell` | runtime/manager、基础MF、types/bootstrap、React/Node入口分开，首版同一工程 |
| 业务MF | `packages/client-sdk`、`packages/auth-sdk` | 复用实现，增加分端factory；内部包/类型不形成平行运行SDK入口 |
| 配置管理 | Core新Shell配置模块、现有service-ops、mosaic-admin | 模块/应用映射独立保存，复用权限/UI，不复用字典或Gateway版本模型 |
| 站点/Web入口 | `packages/optimus-next`页面/Provider/proxy/API及Docker target | 按拆分表迁为参考应用和服务端入口，保留端口与功能契约 |
| Node认证扩展 | AuthProviderRegistry/contract及remote-sample | 受控MF装配，不改变身份准入与平台用户标识 |
| Zone验证 | Notes、server-sdk、现有Gateway | 改Shell接线，后端基础身份工具不作为C端领域SDK的替代入口 |

实现前核对（基准 e33fb12）：I18nSDK已有 namespace/locale、TTL/清缓存；HTTP当时带固定续期/重放，Next直接构造业务客户端；这些是 P1 解耦、P2 独立配置和 P4 站点迁移的源码依据，不能用原型代替正式实现。

## 4. 首版配置与接口契约

### 配置对象

| 对象 | 内容/约束 |
| --- | --- |
| MF模块 | key、名称、target(browser/node)、entry(manifest)、expose、enabled；一个key指向一个分端导出，运行时检查必要factory |
| 应用配置 | appId、名称、enabled、可选ownerServiceKey、两端Shell选择与能力映射；每端每能力一个明确选择 |
| 服务关系 | Zone沿用service key/scope/pathPrefix；MF登记不创建路由，服务下线影响关联bootstrap和后端入口 |

独立MF模块表与应用配置表，映射保存在当前应用配置中；key/appId唯一，关联/引用检查由Core维护。引用中模块删除返回409，先替换/移除引用再删；应用映射整体校验后原子保存。使用当前TypeORM迁移覆盖SQLite/MySQL，不新增PostgreSQL承诺或旧演示模型回填。

登记只管理代码地址/导出/选择，不承担通用密钥配置。HTTP基址、Cookie及私有上下文由宿主注入；公开bootstrap按允许字段投影，不返回数据库原行或Node描述。

### 拟定API

以下已在P2实施，统一使用Core现有信封；后台BFF同步受控路由，原型`/demo-admin`不迁入产品。

| 接口 | 调用者与行为 |
| --- | --- |
| `GET/POST /api/system/federation/modules` | 管理员读列表/登记，service read/write |
| `GET/PUT/DELETE /api/system/federation/modules/:key` | 读取/更新/删除；enabled表达启停，引用冲突409 |
| `GET /api/system/federation/applications` | 管理员读取应用及映射摘要 |
| `GET/PUT /api/system/federation/applications/:appId` | 读取/整体保存；首次PUT创建显式应用配置 |
| `GET /api/public/shell/:appId/bootstrap` | 匿名只读browser投影；未知/停用404，无Node地址或私有上下文 |
| `GET /api/internal/shell/:appId/bootstrap` | Node启动取node及同批browser投影；服务身份、显式shell-config:read grant、应用owner同时校验 |

Node入口复用ServiceAuth/RequireGrant/Guard，不用管理员Cookie或公网匿名读取。新grant只授予实际宿主，不因first-party默认集合自动授予；没有owner服务的纯browser应用不提供Node配置。伪造appId、普通用户、其他服务及无grant服务均拒绝。

Node在启动时读配置，失败明确报错；进程持有启动参数，每请求创建用户实例。SSR使用同批安全browser投影，后台保存不热换代码。纯browser启动/显式重启读取新配置；SSR首次水合仍用同批投影，同名entry地址改变仍需刷新/Node重启。停用不撤回已执行JS，API授权由后端执行。

### SDK与失败契约

- 底层为`getSdk(capabilityKey)`；React为预加载后的薄适配。factory接收结构化http/storage/应用与适用请求上下文，不自行创建默认transport或读全局用户。
- 词条保留namespace/locale/缓存和响应校验。模块失败无本地SDK后备；SDK就绪后API失败，应用可显示内置提示文案，但不能伪装读取成功。
- SDK失败实例和首次MF加载失败缓存分别处理；503恢复后显式重试会重新请求。成功模块不热替换；未结束加载有超时及取消/废弃结果，不永久挂起。
- HTTP无固定Auth刷新路径，不默认重放写请求；Auth接线与幂等策略显式提供。公开内容和用户读取的服务端上下文分开。
- 接口改动同步仓库消费者/示例/文档/测试；迁移后删除旧端点/别名/委托，不为假设外部消费者保留兼容层。

## 5. 验收矩阵与证据

| 编号 | 可观察结果 | 阶段 |
| --- | --- | --- |
| A01 | browser/Node真实manifest、remoteEntry/chunk，不把普通import伪装MF | P1 |
| A02 | 临时Core词条更新后SSR/CSR清缓存读取新值、不串语言 | P1 |
| A03 | 无Auth/无storage、缺失依赖、零值/TTL/范围通过 | P1 |
| A04 | React等待/错误/重试/类型扩展，真实Next最小production接续 | P1 |
| A05 | 后台登记/替换/新增/停用、引用冲突、持久化及权限拒绝 | P2 |
| A06 | Node身份/grant/owner边界、公开投影隔离、保存不热换 | P2 |
| A07 | 登录/续期/退出、双用户/匿名/双标签页、实例/缓存范围 | P3 |
| A08 | MF Driver进入真实认证事务/Session，非法/重放/停用拒绝 | P3 |
| A09 | 全站功能/SEO/404/语言与安全水合保持 | P4 |
| A10 | Zone路径、Notes CRUD/授权、重启与停用拒绝 | P5 |
| A11 | 无Redis空卷→Setup→真实使用→卷重建，分端资源可达 | P6 |
| A12 | 同候选代码/镜像/环境/步骤/限制对应，文档/SDK/Skill一致 | P6 |

每阶段记录基准commit/工作区、实际命令、API结果、适用截图、临时数据位置、fixture范围和未验项目。以结果证明闭环，不凭文件/截图/测试数量单独判断完成。

使用独立临时数据库、账号、namespace、媒体目录和应用key，不操作体验库/现有管理员会话/上传文件；只清理自建数据/进程并记录影响。既有全库失败需定位记录，不能以定向通过宣称全库通过。

## 6. 风险与后续

| 风险/条件 | 处理 |
| --- | --- |
| Next production的Node MF/客户端接续不成立 | P1最小试点定位，未通过不批量迁移，不降为仅CSR交付 |
| HTTP解耦引发Auth/内容回归 | 同步调用方及定向回归，认证策略保持显式接线 |
| 保存与运行生效不一致 | 明确刷新/重启及实际调用，不增加发布/实例治理 |
| 身份变化后旧异步结果回写 | 取消/废弃，限定应用/用户清理，后端继续授权 |
| Docker或运行条件不可用 | 完成可独立工作，明确未验环境及条件，不补勾P6 |
| 外部云身份/存储无凭据 | 用已有本地能力闭环，真实云验证保留在其延期任务 |

版本/兼容、依赖求解、完整性/签名、发布快照、实例对账、灰度/自动回退、同页UI微前端、完整Auth替换/独立部署、AI翻译及备份均保持原延期边界。T17待真实制品/接口交付后再制定仓库外实施spec。

恢复时先核对[tasks](tasks.md)与[阶段证据](verification-p1.md)，从第一个未完成任务继续；原型、SDK包级回归或P1最小宿主不替代后续完整业务验收。
