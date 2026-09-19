# Requirements Document

## Introduction

在验证 `onboarding-seed-abstraction`（Spec 6）描述的 SQLite 安装向导问题时，
用户进一步提出："后续如何维护 onboard，内置子应用如何 onboard"。排查现有
服务注册机制（`op_sys_service_registry` 专表 + `.well-known/optimus-manifest`
拉取协议）后发现两类此前从未被拍板过的缺口：

1. **子应用没有"自己完成初始化"的能力**。现状的 manifest 拉取
   （`ServiceManifestService.fetchOne()`）只解决"这个服务自称有什么能力"
   这一件事（权限资源声明、入口形态自报），从未涉及"这个服务需要预置什么
   数据才能工作"。子应用自己的角色/权限种子数据目前只能靠人工操作或者
   完全没有，跟 `optimus-api` 自己的系统种子数据（`onboarding-seed-
   abstraction` 处理的范围）是两条互不相通的路。
2. **`docs/INFRASTRUCTURE_ABSTRACTION.md` §十四**记录的"服务注册表内置/
   非内置分离"是一个悬置的架构待办：现状 `op_sys_service_registry` 是
   100% 数据库驱动，连 `optimus-api` 自己这一行都靠种子 SQL 或人工登记，
   种子没跑或者这一行被误删，平台连自己都从服务目录里消失。§十四 记录了
   四个未决问题（合并优先级、写路径要不要拦截内置 key、文档表述要不要改、
   内置/非内置边界怎么划）但明确"本轮不实施"。

用户要求"用解耦的方式实现，任何子应用都可以，这样以后就可以走子应用的
发现到注册到安装的流程"，并且"内置子应用也需要改造成和数据库无关的
形式"。经过多轮讨论，确认了以下设计方向，本 spec 是这些讨论的正式落地：

### 设计依据：为什么是 reconcile loop，不是"已安装"布尔值

最初设想是"平台记一个 `installed` 布尔值防止重复安装"，但这是反模式——
布尔值语义卡死在"装过/没装过"两态，无法表达"部分完成、需要补齐"这类
中间态，也无法在子应用的声明变化后自动感知需要重新安装。改用
**Kubernetes Operator 的 reconcile loop 模式**：持续比较 desired state
（子应用 manifest 声明的期望安装内容）与 observed state（平台记录的
实际安装结果），每轮自动补齐差异。特性是幂等、自我修复、持续运行，
天然对齐"全自动、幂等仅一次触发、失败后台自动重试补齐"这条用户已确认
的验收标准。

### 设计依据：为什么发现起点仍是人工登记 `baseUrl`

调研了微服务自动发现的行业标准做法（microservices.io 的 Self Registration
/ 3rd-party Registration 两大模式）后确认：**没有一个成熟系统做到完全
零配置发现**，起点永远需要一次显式声明。现有 manifest 拉取协议本身已经
是 3rd-party registration 模式（平台主动拉取，子应用不需要凭据即可接入），
这个选择正确、不需要改造。本 spec 收窄的是"登记之后"这一段——从"人工把
16 个字段填完才算登记"简化为"只声明 `key` + `baseUrl` 两个最小锚点，
剩下的字段全部靠拉取自动补齐"。

`key` 不能来自 manifest 自报：`validateOwnership()` 拿 `row.key` 做权限码
命名空间的信任锚点，如果 `key` 也来自子应用自报，一个第三方服务可以在
自己的 manifest 里声明 `key: "optimus-api"` 借壳伪装成一方服务。`key`
必须先于第一次 manifest 被信任之前就钉死，只能人工/配置给出。

### 设计依据：为什么内置应用要拆成两类处理，而不是整体挪配置

审计现有 8 条内置服务种子数据（`db/service_ops_tables.sql`）发现它们
分成两种性质：

- `optimus-api`/`optimus-ui`/`optimus-next`/`agent-service`
  （`entry_type = "none"`）：**没有任何字段会被平台在运行时写回**——
  它们不接 manifest 拉取（现有 `MANIFEST_ENTRY_TYPES` 已经排除
  `entry_type = "none"`），`baseUrl` 只由部署拓扑决定。这四个适合整体
  挪到 JSON/环境变量声明，随代码走、部署即生效、不可被误删。
- `partner-service`/`marketing-service`（`entry_type = "embed"`）：
  即使是自己团队写的代码，一旦接入 manifest 拉取和本 spec 新增的 install
  reconcile 流程，`manifestFetchedAt`/`installStatus`/`fingerprint` 这些
  字段**每一轮都可能被平台写回**。JSON 文件只能表达"期望声明"这一半，
  写不回"上次拉取成功于几点"——这两个不能挪去配置声明，但可以做到"仅
  `key` + `baseUrl` 的存在性由配置自动登记，可变内容仍靠数据库记录"，
  从而免去人工先手动登记这一步。

**这正好回答了 §十四 悬置的边界判据**：不是"谁写的代码"，是"有没有
运行时会变化的观测状态"。凡是进入 manifest/install 流程的服务，不论
是否为自己团队交付，都统一走数据库；不接入该流程、且字段永不由平台
写回的，才挪去配置声明。

## Glossary

- **Manifest**: 子应用在 `.well-known/optimus-manifest` 端点自报的能力
  声明（权限资源、入口形态、本 spec 新增的 `install` 段），由平台定时
  拉取（现有 `ServiceManifestService`），不是子应用主动推送。
- **Install_Declaration**: Manifest 中新增的 `install` 字段，子应用借此
  声明"我需要一次安装/初始化动作"，形如 `{ required: true, version: N }`。
  `version` 不参与信任判等（同现有 `revision` 字段的处理原则），平台判等
  只看声明内容的指纹。
- **Desired_Install_State**: 某一时刻 Install_Declaration 的内容（及其
  指纹），代表"子应用希望被安装成什么样子"。
- **Observed_Install_State**: 平台记录的"上一次尝试调用安装端点的结果"
  （成功对应的指纹、时间、失败原因），落在 `ServiceRegistryEntity` 新增
  列，不是子应用真实内部状态的镜像，只是"平台调用历史"的缓存。
- **Install_Reconciler**: 持续比较 Desired_Install_State 与
  Observed_Install_State、在不一致时触发安装调用的组件（新增
  `ServiceInstallReconcilerService`），复用现有 manifest 拉取的 60 秒
  节拍，不新增独立定时器。
- **Discovery_Anchor**: 一次子应用接入所需的最小人工输入——仅 `key` +
  `baseUrl` 两个字段，区别于现状 `POST /api/service/:key` 要求填写的
  完整 16 字段登记。
- **Builtin_Core_Service**: `entry_type = "none"` 且不接入 manifest/
  install 流程的平台自身组成部分（`optimus-api`/`optimus-ui`/
  `optimus-next`/`agent-service`），字段永不由平台在运行时写回，本 spec
  改为 JSON/环境变量声明，不占用 `op_sys_service_registry` 数据库行。
- **Builtin_Subapp**: 随平台代码一起交付、但接入 manifest/install 流程
  的应用（现状的 `partner-service`/`marketing-service`），`key`/`baseUrl`
  由配置自动登记（免去人工首次登记），可变观测状态仍落数据库，与
  第三方动态接入的应用走同一条 Install_Reconciler 路径，无特殊待遇。

## Requirements

### Requirement 1: Manifest 协议扩展支持 install 声明

**User Story:** 作为需要在 onboard 阶段自动完成初始化的子应用开发者，
我希望能在自己的 manifest 里声明"我需要一次安装动作"，不需要平台额外
理解我的业务细节。

#### Acceptance Criteria

1. WHEN 子应用在 `optimus-manifest.json` 中声明 `install: { required:
   true, version: <number> }` THEN 平台的 manifest 解析器 SHALL 识别
   该字段为 Install_Declaration，落入 `ServiceRegistryEntity.manifest`
   列的 `install` 子字段，与现有 `permissions` 等自声明字段同等对待
2. WHEN 平台判断 Desired_Install_State 是否发生变化 THEN 判等 SHALL 只
   基于 `fingerprint(declared.install)` 的内容指纹，SHALL NOT 依赖子应用
   自报的 `install.version` 字段——验证依据不能交给被验证方，这是对
   现有 `manifestFingerprint` 判等原则的延续
3. WHEN 子应用未声明 `install` 字段或声明 `required: false` THEN 该服务
   SHALL 被 Install_Reconciler 直接跳过，不产生任何安装相关的调用或
   状态写入
4. IF `install` 字段的值不符合期望形状（如 `required` 非布尔值）THEN
   平台 SHALL 按现有 manifest 解析失败的处理方式（`reject`，记录
   `manifestError`），不将其误判为已声明 `install`

### Requirement 2: 新增 Observed_Install_State 存储与状态机

**User Story:** 作为需要理解"某个子应用安装到哪一步了"的管理员，我希望
这个状态是清晰的多态记录，而不是一个不能表达中间态的布尔值。

#### Acceptance Criteria

1. WHEN 定义 `ServiceRegistryEntity` 的新增列 THEN 该实体 SHALL 包含
   `installStatus`（取值 `not_declared`/`pending`/`in_progress`/
   `installed`/`failed`）、`installFingerprint`、`installedAt`、
   `installFailedAt`、`installError` 五个字段，且 SHALL 与现有
   `manifest*` 字段组物理分列，不得复用同一组列表达两种不同性质的状态
2. WHEN 一次安装调用正在进行 THEN `installStatus` SHALL 先被置为
   `in_progress`，且 Install_Reconciler 在该状态下 SHALL 跳过对同一
   服务的重复触发，直到该次调用结束（成功或失败）为止——这是防止 60
   秒节拍内网络请求未返回时被重复触发的并发保护
3. WHEN 一次安装调用失败 THEN `installFingerprint`/`installedAt` SHALL
   保留上一次成功安装对应的值不被清空，SHALL NOT 因为一次网络抖动就让
   "已装好"的记录变成"没装过"
4. WHEN 一次安装调用成功 THEN `installStatus` SHALL 置为 `installed`，
   `installFingerprint` SHALL 更新为本次 Desired_Install_State 的指纹，
   `installFailedAt`/`installError` SHALL 被清空

### Requirement 3: Install_Reconciler 幂等自动触发安装

**User Story:** 作为平台维护者，我希望子应用的安装动作能全自动完成，
不需要人工点击安装按钮，也不会因为周期性轮询而被重复触发。

#### Acceptance Criteria

1. WHEN Install_Reconciler 按 60 秒节拍运行 THEN 它 SHALL 遍历所有
   `enabled = true` 且成功拉取过 manifest 的服务，SHALL NOT 按
   `entryType` 过滤——安装是否推进与该服务的入口审批状态（`entryType`
   是否已被管理员批准展示菜单/路由）无关，两者是独立关注点
2. WHEN 某服务的 Desired_Install_State 指纹与 `installFingerprint` 相等
   THEN Install_Reconciler SHALL 直接跳过该服务，不发起任何网络调用——
   这是 reconcile loop"desired 没变、observed 已追上"时零成本的核心特性
3. WHEN 某服务的 Desired_Install_State 指纹与 `installFingerprint` 不
   相等（首次接入，或子应用升级后 `install` 声明内容变化）AND 当前
   `installStatus` 不是 `in_progress` THEN Install_Reconciler SHALL
   触发一次安装调用
4. WHEN 触发安装调用 THEN 平台 SHALL 以 `POST` 方式请求子应用固定路径
   `.well-known/optimus-install`（不允许子应用在 manifest 里自定义
   该路径——固定路径是为了不让"声明一个任意可写端点"本身成为攻击面）
5. WHEN 安装调用失败 THEN Install_Reconciler SHALL NOT 做指数退避或
   额外重试逻辑，SHALL 依赖下一轮 60 秒节拍的自然重试——这与现有
   `ServiceManifestService.recordFailure()` 对拉取失败的容忍策略一致

### Requirement 4: 安装端点采用匿名访问，幂等责任归子应用

**User Story:** 作为第三方子应用开发者，我希望接入这套协议不需要跟平台
预先商定任何密钥，安装端点被重复调用不应该产生副作用。

#### Acceptance Criteria

1. WHEN 子应用实现 `.well-known/optimus-install` 端点 THEN 该端点
   SHALL 允许匿名访问，不要求平台传递任何共享密钥或 Token，平台侧
   SHALL NOT 对该调用施加 IP 白名单、请求签名校验等任何身份验证机制——
   延续现有 manifest 端点"三方团队零凭据接入"的原则，验证责任完全
   在子应用自己的幂等实现（Requirement 4.2），不在传输层
2. WHEN 该端点被调用多次（无论是平台重试还是并发请求） THEN 子应用
   SHALL 自行保证多次调用与一次调用的最终效果一致，不产生重复数据或
   报错——幂等实现是子应用自己的职责，平台不代为保证，也不因此在自身
   侧引入额外的分布式锁机制
3. WHEN 子应用的幂等实现完成 THEN 该端点 SHALL 返回明确的成功/失败
   状态（HTTP 状态码），供 Install_Reconciler 判断 Requirement 2 中
   `installStatus` 应置为 `installed` 还是 `failed`

### Requirement 5: Discovery_Anchor——最小人工登记 + 首次接入同步快路径

**User Story:** 作为接入一个新第三方子应用的管理员，我希望只需要填写
两个字段就能完成接入，不需要等待一分钟的后台轮询才能看到结果。

#### Acceptance Criteria

1. WHEN 管理员发起一次新服务接入 THEN 系统 SHALL 只要求提供 `key` 与
   `baseUrl` 两个字段（Discovery_Anchor），`trustLevel`/`grants` 等其余
   字段 SHALL 有安全默认值（`trustLevel = "third-party"`、
   `grants = []`），不强制在接入时填写
2. WHEN Discovery_Anchor 提交后 THEN 系统 SHALL 同步（不等待下一轮 60
   秒节拍）执行一次 manifest 拉取，并在拉取成功后同步触发一次
   Install_Reconciler 对该服务的安装判断
3. WHEN 拉取到的 manifest 包含现有 `REVIEW_FIELDS`（`entryType`/
   `pathPrefix`/`apiPathPrefixes`/`permCode`）THEN 这些字段 SHALL 按
   现有裁决机制进入 `manifestPending`，`entryType` 的落地值 SHALL 先
   保持安全默认 `"none"`，直到管理员批准
4. WHEN Requirement 5.2 描述的同步流程完成 THEN 系统 SHALL 向管理员
   返回一个组合结果，包含 manifest 拉取结果与安装结果两部分，不得只
   反馈其中一项让管理员误判另一项已经完成
5. WHEN 某服务从未成功拉取过 manifest（`manifestFetchedAt IS NULL`）
   THEN 该服务 SHALL 被纳入 `ServiceManifestService.fetchAll()` 的
   拉取范围，不受现有 `entryType IN (embed, zone)` 过滤条件排除——
   否则一个刚接入、`entryType` 还是默认值的新服务永远拉不到首次
   manifest，形成先有鸡先有蛋的死锁

### Requirement 6: Builtin_Core_Service 迁移至配置声明，不占数据库行

**User Story:** 作为平台维护者，我希望平台自身核心组成部分（不接入
manifest/install 流程）不依赖种子 SQL 或数据库行才能被服务目录识别，
避免种子没跑或数据被误删导致平台"连自己都找不到"。

#### Acceptance Criteria

1. WHEN 系统启动完成 THEN `optimus-api`/`optimus-ui`/`optimus-next`/
   `agent-service` 四个 Builtin_Core_Service 的 `key`/`name`/`baseUrl`/
   `healthPath`/`toolsPath` 等字段 SHALL 从新增的配置声明（JSON 或
   环境变量映射，非数据库）读取，不依赖 `op_sys_service_registry`
   表中是否存在对应行——这一约束只在系统启动完成后成立，不要求在
   启动过程中的任意中间时刻都已生效
2. WHEN `ServiceRegistryService` 的读路径（`listToolProviders()` 等
   现有消费方法）被调用 THEN（且仅在被调用时）其返回结果 SHALL 是
   配置声明的 Builtin_Core_Service 与数据库中动态服务的合并视图；
   WHERE 同一个 `key` 同时出现在配置声明与数据库中 THE 配置声明
   SHALL 优先生效——本条不要求系统在读路径未被调用的任何时刻主动
   维护这份合并视图
3. WHEN 管理员尝试通过现有 `upsert()`/`remove()` 写路径修改或删除某个
   Builtin_Core_Service 的 `key` THEN 系统 SHALL 拒绝该操作并返回明确
   错误，防止出现"配置与数据库两个事实源互相矛盾"的状态
4. WHEN 种子 SQL 未执行或数据库中对应行被删除 THEN Builtin_Core_Service
   SHALL 仍能被 `listToolProviders()` 等消费方法正确识别，探测/Agent
   工具发现等既有能力 SHALL NOT 因此失效——这是本 Requirement 要修复的
   核心问题（对应 §十四 记录的"平台连自己都会从服务目录消失"）

### Requirement 7: Builtin_Subapp 的 key/baseUrl 自动登记

**User Story:** 作为维护 `partner-service`/`marketing-service` 这类随
平台代码交付的子应用的开发者，我希望它们的接入不需要管理员在 onboard
时手动填写登记信息。

#### Acceptance Criteria

1. WHEN 系统启动 THEN 应用 SHALL 读取一份新增的 Builtin_Subapp 配置
   声明（仅含 `key` + `baseUrl`），对配置中列出、但
   `op_sys_service_registry` 表中尚不存在对应行的服务，SHALL 自动插入
   一条最小记录（`enabled = true`，`entryType` 待 manifest 拉取后再
   升级）
2. 无论 `op_sys_service_registry` 表中是否已存在该 `key` 对应的行，
   系统 SHALL 为每个 Builtin_Subapp 配置项定义一次登记更新判断动作
   （registry_update_action）：IF 该行已存在 THEN 该动作 SHALL 判定为
   "跳过"，不覆盖已有的观测状态（`manifest*`/`install*` 等字段）；
   IF 该行不存在 THEN 该动作 SHALL 判定为"插入"（Requirement 7.1）——
   两种分支都必须由同一个判断动作覆盖，不能只在"行已存在"时才存在
   这个判断逻辑
3. Builtin_Subapp 与人工登记的第三方服务在 manifest 拉取、
   `REVIEW_FIELDS` 裁决、Install_Reconciler 流程上的处理方式 SHALL
   始终保持一致，SHALL NOT 有任何特殊豁免或加速路径——这一致性要求
   不以"自动登记已完成"为前提条件：自动登记完成前（该服务尚未在
   registry 中出现）它自然不参与这些流程，但一旦登记完成（无论是
   Requirement 7.1 的自动登记还是管理员的人工登记），就立即适用完全
   相同的后续处理，不存在"自动登记的服务需要额外等待期才能对齐"的
   中间状态。自动登记只解决"这一行数据从哪来"，不改变后续处理方式

### Requirement 8: onboard 阶段对内置应用触发 best-effort 同步安装

**User Story:** 作为在全新环境执行系统安装向导的运维，我希望内置子应用
的初始化能尽量在同一次 onboard 流程中完成，而不必等待后台轮询自然生效。

#### Acceptance Criteria

1. IF `POST /api/setup/initialize` 已经完成 `onboarding-seed-abstraction`
   定义的系统种子数据写入与管理员账号创建 THEN（且仅在此前提成立时）
   系统 SHALL 对 Requirement 7 描述的已自动登记的 Builtin_Subapp 逐个
   触发一次同步 manifest 拉取与安装判断（复用 Requirement 5.2 的同步
   快路径）——本条触发是 `onboarding-seed-abstraction` 流程成功之后的
   延伸动作，不要求在该流程未完成或失败时也执行
2. WHEN Requirement 8.1 描述的同步调用因目标服务尚未启动、网络不可达
   等原因失败 THEN 该失败 SHALL 被记录为该服务的 `manifestError`/
   `installError`，SHALL NOT 导致 `POST /api/setup/initialize` 本身
   返回失败状态——这是一次 best-effort 的提前尝试，不是硬依赖，失败后
   交由 Install_Reconciler 的后台轮询自然补齐
3. WHEN `POST /api/setup/initialize` 的响应返回给调用方 THEN 响应体
   SHALL 包含 Requirement 8.1 涉及的每个 Builtin_Subapp 的处理结果
   摘要（成功/失败/待重试），供运维判断是否需要人工介入排查

## 已知不在本 spec 范围内（供设计阶段参考，避免范围蔓延）

- **`optimus-api` 自身的系统种子数据（角色/权限/内置文档/字典）**——
  这是 `onboarding-seed-abstraction`（Spec 6）已经在处理的范围，与本
  spec 处理的"子应用的 manifest/install 协议"是两件不同性质的事：前者
  是 optimus-api 自己进程内的数据初始化，不涉及服务注册表；后者是平台
  与外部/内置子应用之间的协议。两份 spec 在各自文档中互相留交叉引用，
  避免被误判为同一件事
- **`trustLevel`/`grants` 的自动化裁决**——本 spec 只要求接入时给出
  安全默认值（Requirement 5.1），不要求设计一套"根据 manifest 自动
  提升信任级别"的机制，信任级别的提升继续要求管理员显式操作
- **服务下线/卸载流程**——本 spec 只覆盖"发现→注册→安装"这一侧，
  卸载（反向清理子应用已写入的数据）是一个性质不同、影响面更大的操作，
  需要独立评估
- **`partner-service`/`marketing-service` 具体的 `install` 端点实现
  内容**（即它们各自的种子数据/角色权限是什么）——本 spec 只交付协议
  本身（manifest 扩展、`ServiceRegistryEntity` 新增列、
  Install_Reconciler、discover 端点、配置声明机制），子应用侧调用
  该协议时具体安装什么内容属于各子应用自己的实现细节，不在本 spec
  验收范围
- **§十四 提到的"合并优先级"以外的其它历史遗留数据清理**——现有
  `op_sys_service_registry` 表中 Builtin_Core_Service 对应的历史种子
  行（Requirement 6 迁移后成为冗余数据）是否需要清理/迁移脚本处理，
  留给实施阶段按"顺手清理"处理，不作为强制验收项
- **子应用之间的相互依赖顺序**（如子应用 A 的安装需要等子应用 B 先
  安装完成）——本 spec 的 Install_Reconciler 对每个服务独立判断，不
  处理跨服务依赖图，如果未来出现这类场景需要独立评估
