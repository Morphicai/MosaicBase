# 应用运维与工作台验收

## 基线与调用盘点

初始基准为 `61c45e9`（管理员会话阶段已完成），关系与CAS切片为`d6647e2`，聚合/诊断初始切片为`ca7e261`。本变更尚在实施，当前记录不表示新工作台已经可用。仅使用内存/临时数据库、自建服务和新浏览器，不连接体验数据或读取已有凭据。

`application-operations.sqlite.spec.ts` 在修复前复现了以下问题；目前已经改为防止回归的断言，不能把此处的初始缺口理解为仍然存在：

- 真实迁移SQLite中，两个操作者从同一服务快照编辑，后提交的旧页面可静默覆盖已经修改的名称，当前没有配置修订保护。
- `resolveGatewayTarget`先检查scope owner，再检查所选Plane target；停用owner会关闭自己的入口及显式引用其target的入口。同baseUrl、独立scope/默认target的条目继续可用，不能按URL归组或宣称全部关闭。
- 健康检查用可控网络响应重现迟到覆盖：新503结果先返回，旧成功结果后返回，当前Map最终错误地变为健康。

关联事实：FederationApplication保存appId、owner及双端MF选择；服务目录独立保存scope/targets/entryType/parentKey。`parentKey`是菜单分组，不等于应用owner或授权关系。browser/Node bootstrap已逐字段投影，管理关系不进入该投影。现有工作台只有文章入口与账号信息，没有业务待办聚合。

配置写入包括ServiceRegistry的登记/修改/删除/Discovery/回滚、manifest批准和已接受的展示字段更新、部署初始组合；探测与manifest拉取时间、错误和install状态是观察元数据。新配置修订不能借这些观察时间实现，也不能用提交时读取最新版本来绕过比较。

## 实施约束

新增入口关联使用独立管理元数据列，当前owner始终是直接关联；额外入口必须显式登记，不修改SDK运行配置。新列未配置时表示没有额外关联，不回填旧JSON、不按URL猜测，也不为旧请求添加兼容端点。当前写入协议将同步仓库内调用方。

后续需要完成配置CAS、关系校验、主动诊断的并发/总期限/迟到保护、单条目影响确认、按权限逐来源的summary、双语shadcn界面和真实T17/当前生产形态验收。

## 已实现的关系管理切片

- 通过现有迁移新增服务配置修订列和独立的可空关联元数据列；不改写MF运行配置JSON，不迁移体验库。配置写入比较捕获的行id与修订，防止陈旧覆盖及同名条目删除重建后的误写；观察元数据不推进配置修订。
- MF管理读写显式关联，校验登记存在/格式/数量，去重；owner作为现有直接关系总会列出，只持久化额外入口。只更新MF选择时可以保持运维关联，显式空列表移除额外入口；应用`expectedRevision`继续保护该修改。
- 后台MF应用编辑使用shadcn Checkbox选择额外入口，双语文案；Node/browser bootstrap继续逐字段投影，不携带这些管理元数据。
- 关系管理的领域SQLite测试8项已通过；新关系界面仍待真实浏览器与生产验收，本切片不代表整个变更闭环。

## 当前状态核验（2026-10-19）

- 配置CAS已同步当前Admin/BFF、声明批准/拒绝、Discovery、部署引导及生产验收调用。Shell、Notes、Site验收脚本补齐服务基线；同时修正这些脚本中仍使用旧词条写入和文章发布/预览协议的调用。连续操作使用明确快照或上次成功返回的修订，不在通用请求函数中代填最新值。
- 初始切片的服务治理/Federation回归为20套件241项通过，Admin/BFF为59项通过，Admin类型检查通过。新增控制器依赖曾使3个套件编译失败，已同步测试构造调用并复跑。这些定向结果不代表整个仓库CI通过；最终边界复核见下文。
- Core生产构建已通过；构建之后仍有聚合/诊断改动，本轮未重建包含全部新接口的最终生产容器，既有D阶段镜像不能作为E验收证据。
- `scripts/application-operations-backends-acceptance.mjs`在自建MySQL 8.4上6组通过：现有迁移新增管理列、独立连接并发仅一个写入成功、观察/no-op不改变修订、同名重建身份、额外关联持久化且不泄漏bootstrap、迁移down/up保留原运行配置。容器/卷自动清理；未访问既有数据库。
- 新HTTP检查测试覆盖响应体超时、1MiB上限、重定向拒绝、父取消、非法JSON安全错误和最多3并发。底层检查通过不等于应用诊断的总期限已通过。

## 聚合/诊断/影响预览切片（2026-10-19）

- 新增`GET /api/system/service-applications/:appId/operations`（service:read）：按显式owner/entryServiceKeys聚合，逐维度返回配置/健康/manifest/install/Gateway四Plane/MF选择与模块缺失；悬挂关联显示missing不按URL归并，加载维度无消费者证据恒为unobserved。bootstrap防泄漏由Federation既有测试覆盖。
- 新增`POST /api/system/service-applications/:appId/diagnose`（service:read）：仅目录登记目标，阶段为health和manifest检查；初始切片对只读与总期限的覆盖不足，实际修复和证据见下方边界复核，不能只因存在计时器而认定总期限通过。
- 新增`GET /api/system/services/:key/impact`（service:read）：单条目影响静态投影，只列显式关联应用与gatewayTargets直接引用，返回configurationRevision/serviceId作为确认CAS基线；预览后目标被改的确认按409拒绝且不覆盖新编辑。
- Admin/BFF同步：operations/impact按读授权，diagnose为POST但按service:read授权且Origin检查不跳过；未知路径404。后台影响确认对话框（2.3后半）与summary工作台（3.x）尚未实现。
- 验证：`application-operations.sqlite.spec.ts`11项真实SQLite场景通过（聚合维度/悬挂键/同URL不合并/诊断边界/影响预览与409）；service-ops+federation 20套件241项、Admin/BFF 60项、Admin类型检查、Core nest build通过。未做真实浏览器与生产容器验收；本切片不代表整个变更闭环。
- 核验期间观察到同目录另一路执行继续添加诊断/影响预览；需按明确代码快照复验，不能混用修改前后的结果。本轮只保存调用同步和状态记录，不把仍在修改的接口标为闭环。

## 诊断边界复核与修复（基准ca7e261）

| 初始漏检及其原因 | 实际失败证据 | 修复与防回归位置 |
| --- | --- | --- |
| diagnose按读取权限授权，误将复用现有拉取器视为只读 | 独立内存库执行一次诊断，生效声明被改写、修订从1变2；新增配置不变断言先失败 | 单独的`inspectOne`只做有界HTTP/解析/归属检查；完整比较目录行与历史记录，编译产物重验修订保持1 |
| 底层HTTP超时与并发测试通过，尚未覆盖整个诊断链 | health未传父取消信号，队列到期后未返回全部关联条目 | 父取消传到health/manifest；预建全部结果；真实HTTP慢服务、12个关联、最多3并发与队列完整性测试 |
| serviceManagement辅助函数通过，被误当作BFF已接通 | 从真实BFF HTTP入口请求新接口返回404，总分发条件缺少service-applications | 补总分发；HTTP回归同时验证获权访问、无权403、错误Origin、任意URL请求体400及未知路径404 |

- 诊断只检查捕获的服务行；检查期间配置修订或行id变化，返回`superseded`，不继续访问替换目标、不把旧成功显示成当前成功。
- 总期限测试仅把应用的15秒计时器压缩为150毫秒，单个HTTP检查的3秒期限保持真实；证明父期限会中断正在进行的请求，不是等待各自超时。未开始的关联逐条显示跳过；未增加测试绕过开关。
- Core服务治理/Federation回归20套件243项通过。Admin/BFF新增总入口回归后61项通过，类型检查通过；保留现有Origin和读取/写入分权。
- 独立工作目录的完整Nest构建通过，核对491个JS产物及main/应用运维入口存在。编译后的服务在独立内存库重验诊断不改变生效声明或配置修订。没有重建/替换体验服务或读取真实dotenv。
- 共享目录在并发修改期间曾缺少Core关键dist产物，因此本次验证使用独立工作目录；没有仅凭共享构建命令的退出码推断可运行，也未确认该产物缺失的全部原因。
- 本节记录隔离API/BFF和构建验证，不代表真实管理浏览器、T17及当前容器组合已验收；整个E阶段仍保持实施中。

## 尚未完成与下一个验收出口

1. 单条目影响预览已有初始代码，候选digest确认、当前配置变化409、回读与MF已加载边界仍未完整交付；不提供假原子的整应用启停。
2. 按权限逐来源的真实工作台、来源失败与单独重试、双语shadcn界面、窄屏/键盘、T17与当前生产组合及保留卷重建仍未验收。
3. 全仓权限快照扫描器重复识别路由、完整MySQL结构对齐和Auth夹具CI仍按[开源准备](../public-build-open-source-readiness/tasks.md)处理，不因本轮定向检查通过而补勾。

顺序为：先收口应用聚合/诊断与单入口控制，再接真实工作台，最后统一完成浏览器与同版生产验收、规范同步和归档。当前不需要用户提供额外凭据；真实云账号和公网部署仍是已明确分开的后续验收。


## 工作台 summary 切片（2026-10-19）

- 新增`GET /api/system/workbench/summary`（登录管理端即可，分权在服务内逐来源执行）：content/i18n/storage/service 四来源先验`platform:*:read`再查询；无权来源在响应中完全不出现，不泄漏其存在。每来源`available/unavailable/checkedAt`，失败不当作0、不拖垮其他来源。
- 真实计数：草稿按文章状态机`draft`；缺译文沿"源语言有文、站点启用语言为空"的既有规则；存储按操作台账 running/pending_cleanup/attention；异常服务合并健康失败/install失败/manifest待裁决或拉取失败（按key去重，列表限5）。
- 后台首页新增真实待办区（shadcn、中英）：只渲染返回的来源卡片，不可用来源给重试，整体失败给重试；请求代次保护，慢响应被丢弃不回退。草稿卡链到`/articles?status=draft`（该筛选页已存在），缺译文按语言链到`/i18n?locale=`，存储/服务链到对应工作区。
- BFF：`workbench/summary`登录后可读；`service-applications/*`前缀此前未接入serviceManagement路由，已补上。
- 验证：workbench.service.spec 3项（无权不出现/通配全量计数合并/失败不当作0）；service-ops+federation+workbench 246项、Admin/BFF 61项、Admin类型检查、Admin next build、Core nest build通过。真实浏览器与生产组合验收（3.3/3.4）未做；应用运维聚合/诊断/影响确认的后台界面未做，本切片不代表整个变更闭环。

## 隔离环境真实验收（2026-10-19）

独立临时环境：Core 8184（全新临时SQLite `/tmp/mosaic-wb-e2e/core.sqlite`）+ Admin 8190，临时账号 wb-admin / wb-reader（角色仅`platform:content:read`）。未触碰既有开发库数据；验收分类`wb-acceptance`、文章"验收草稿"、服务`wb-owner/wb-broken`、应用`wb-app`、模块`mosaic-shell`均为临时数据。

- summary 实证：超管四来源available；新建草稿后 drafts 0→1；wb-reader 仅见`content`来源且计数一致（1），其他来源完全不出现。
- 三端点实证：operations 返回 owner(wb-owner, health ok)/entry(wb-broken, health failing)/loading 恒 unobserved；diagnose 分阶段真实结果（wb-broken health+manifest failing 带安全下一步，wb-owner health ok/manifest failing 为真实信号）；impact 列出 wb-app 显式关联。未登记的内置key做关联被正确拒绝；未知app/服务404。
- 浏览器（Playwright Chromium）7/7：中英待办区渲染、真实计数、异常服务原因徽标、草稿卡进入`/articles?status=draft`真实筛选列表且只见该草稿、英文界面切换。截图存`/tmp/mosaic-wb-e2e/shots/`（workbench-zh/en、articles-draft）。
- 未覆盖：T17真实应用多入口、四类角色全量、迟到诊断端到端、生产组合与保留卷重建（3.3后半/3.4）；应用运维聚合/诊断/影响确认的后台界面（2.3后半）。

## 应用运维与影响确认界面（2026-10-19）

- 后台"MF 与应用"应用行新增只读"运维"入口（无写权限也可用）：聚合对话框逐维度展示配置/健康/manifest/安装/Gateway/加载（恒未观测）与 MF 模块缺失；"诊断"按钮触发 Core 有界检查，分阶段回填结果与安全下一步，显示预算与检查时间；请求代次保护。
- 服务目录的启停/回滚/删除确认框新增影响预览：确认前加载直接引用（关联应用与 Gateway 引用、检查时间），预览失败显示不可用而不伪造为空；提交仍由点击时捕获的 expectedRevision/expectedServiceId 做 CAS，预览后被改按 409 拒绝。
- 浏览器实证 5/5（Playwright，隔离临时环境）：运维入口可见、双关联服务列出、逐维度与未观测、诊断回填下一步、影响预览列出引用应用。截图 operations-dialog/operations-diagnosed/impact-confirm 人工复核通过。Admin 类型检查与 61 项 BFF 测试通过。

## 生产组合验收（2026-10-19）

默认CMS Compose（Core/Portal/Admin、SQLite/local、无Redis）全新构建+全新卷+保留卷重建，总**37/37 PASS**。本变更新增5项全部通过：

- 应用聚合/有界诊断/影响预览：显式关联逐维度投影、诊断分阶段结果与安全下一步、影响列出关联应用；summary四来源available。
- 多入口隔离：同一应用再登记Zone入口并加入关联，停用Zone入口后owner与故障入口状态各自独立，不虚报全部停用。
- 单条目启停CAS：点击时基线成功停用，陈旧基线409且不覆盖；其他入口保持ready。
- 四类角色summary：i18n/service/content角色各自只见对应来源，无授权角色sources为空，不泄漏存在。
- 保留卷重建：关联配置、两个停用条目状态、修订与409语义在容器替换后保持。

过程中的真实发现已修复并记录：Core/api/health需内部凭据（探测仅对内置Core自探例外），验收健康目标改用Portal开放健康面；角色名限长2~20。本轮为默认组合（无Notes overlay）；T17场景与迟到诊断端到端在下一节补验后关闭。

## Notes 生产场景、迟到诊断端到端与 Gateway 字段修复（2026-10-19）

- 首次在 `--with-notes` 生产组合上运行 T17 运维场景即暴露真实契约分歧：`operations` 的 Gateway 投影输出 `configured`，而后台界面（application-operations.tsx）与验收 harness 均读取 `routed`——界面会恒显示"—"、验收断言失败。核实生产注册路径后确认 Notes Zone/管理入口由运行组合（deploy/runtime/composition.mjs）携带 scope/gatewayTargets 登记，Discovery manifest 不承载这些治理字段，问题仅在字段名。修复为后端统一输出 `routed`（`resolveGatewayTarget` 非空即网关当前可路由：未配置与 owner/target 已停用均为 false），同步13项真实SQLite场景断言；接口未稳定期不留旧字段别名，仓库内无其他读取方。
- 同版 `--with-notes` 生产组合验收 **42/42 PASS**（Core/Portal/Admin/Notes四镜像、全新卷+保留卷重建+Core重启）：新增"production Notes (T17) relations aggregate real zone and admin entries with routed gateway facts"覆盖 owner/entry 显式关系、page/admin 平台真实路由事实（admin 平台 target 指向 mosaic-notes 的 /manage）、加载未观测、诊断健康 ok 与影响预览 owner 关联；其余37项含默认组合既有回归与保留卷/重启语义（单条目停用经Core重启后关闭旧 Zone/API/admin 入口且业务数据保留）。
- 迟到/并发诊断端到端（隔离 Core 8184 全新临时SQLite + 受控慢上游 18194，5/5）：诊断进行中配置被改 → 该条目返回 `superseded/configuration_changed`；主动诊断不回写15s探测面板（operations 健康/manifest 投影与服务行前后逐字节不变）；10个2.5s慢目标全部入队且在总期限内完成（10031ms ≈ 4波 × 3并发），上游峰值并发6 = 诊断3 + 背景面板3。交错"旧轮次晚到覆盖新轮次"仍由真实socket单测覆盖（application-operations.sqlite.spec 迟到场景），真实HTTP迟到会被3s阶段期限截断，不在e2e伪造该交错。临时数据前缀 `wb-late-*`，验收容器与卷自动清理。
- 单测回归：`application-operations.sqlite.spec` 13/13 通过（含Gateway投影新字段名）。本轮后3.3的T17/迟到诊断缺口与3.4的同版生产证据缺口关闭。