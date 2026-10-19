# 应用运维与工作台验收

## 基线与调用盘点

初始基准为 `61c45e9`（管理员会话阶段已完成），关系与CAS切片已提交为`d6647e2`，聚合/诊断仍在未提交工作树中。本变更尚在实施，当前记录不表示新工作台已经可用。仅使用内存/临时数据库、自建服务和新浏览器，不连接体验数据或读取已有凭据。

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
- 当前工作树的服务治理/Federation回归为20套件241项通过，Admin/BFF为59项通过，Admin类型检查通过。新增控制器依赖曾使3个套件编译失败，已同步测试构造调用并复跑。这些定向结果不代表整个仓库CI通过。
- Core生产构建已通过；构建之后仍有聚合/诊断改动，本轮未重建包含全部新接口的最终生产容器，既有D阶段镜像不能作为E验收证据。
- `scripts/application-operations-backends-acceptance.mjs`在自建MySQL 8.4上6组通过：现有迁移新增管理列、独立连接并发仅一个写入成功、观察/no-op不改变修订、同名重建身份、额外关联持久化且不泄漏bootstrap、迁移down/up保留原运行配置。容器/卷自动清理；未访问既有数据库。
- 新HTTP检查测试覆盖响应体超时、1MiB上限、重定向拒绝、父取消、非法JSON安全错误和最多3并发。底层检查通过不等于应用诊断的总期限已通过。

## 聚合/诊断/影响预览切片（2026-10-19）

- 新增`GET /api/system/service-applications/:appId/operations`（service:read）：按显式owner/entryServiceKeys聚合，逐维度返回配置/健康/manifest/install/Gateway四Plane/MF选择与模块缺失；悬挂关联显示missing不按URL归并，加载维度无消费者证据恒为unobserved。bootstrap防泄漏由Federation既有测试覆盖。
- 新增`POST /api/system/service-applications/:appId/diagnose`（service:read）：仅目录登记目标，并发3+总预算15s，阶段为既有3s health/manifest检查，带安全下一步；不接受任意URL、不执行远程MF、不写业务；即时检查不回写探测面板，迟到轮次不覆盖。
- 新增`GET /api/system/services/:key/impact`（service:read）：单条目影响静态投影，只列显式关联应用与gatewayTargets直接引用，返回configurationRevision/serviceId作为确认CAS基线；预览后目标被改的确认按409拒绝且不覆盖新编辑。
- Admin/BFF同步：operations/impact按读授权，diagnose为POST但按service:read授权且Origin检查不跳过；未知路径404。后台影响确认对话框（2.3后半）与summary工作台（3.x）尚未实现。
- 验证：`application-operations.sqlite.spec.ts`10项真实SQLite场景通过（聚合维度/悬挂键/同URL不合并/诊断边界/影响预览与409）；service-ops+federation 20套件241项、Admin/BFF 60项、Admin类型检查、Core nest build通过。未做真实浏览器与生产容器验收；本切片不代表整个变更闭环。
- 核验期间观察到同目录另一路执行继续添加诊断/影响预览；需按明确代码快照复验，不能混用修改前后的结果。本轮只保存调用同步和状态记录，不把仍在修改的接口标为闭环。

## 尚未完成与下一个验收出口

1. 主动诊断当前仍调用会落库生效声明的`ServiceManifestService.fetchOne`，而接口使用服务读取权限；应改为不应用配置的检查，并验证只读角色不能借诊断改动生效配置。
2. `checkNow`尚未传递应用级父取消信号；总预算到期时，正在进行的health检查可能继续执行，尚未开始的条目也未完整返回超时/跳过结果。需要真实慢响应及多条目验收，而非只确认存在15秒计时器。
3. 单条目影响预览已有初始代码，候选digest确认、当前配置变化409、回读与MF已加载边界仍未完整交付；不提供假原子的整应用启停。
4. 按权限逐来源的真实工作台、来源失败与单独重试、双语shadcn界面、窄屏/键盘、T17与当前生产组合及保留卷重建仍未验收。
5. 全仓权限快照扫描器重复识别路由、完整MySQL结构对齐和Auth夹具CI仍按[开源准备](../public-build-open-source-readiness/tasks.md)处理，不因本轮定向检查通过而补勾。

顺序为：先收口应用聚合/诊断与单入口控制，再接真实工作台，最后统一完成浏览器与同版生产验收、规范同步和归档。当前不需要用户提供额外凭据；真实云账号和公网部署仍是已明确分开的后续验收。
