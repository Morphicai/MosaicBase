# Design

## Context

目前 Core 按应用返回 `{shell, bindings, modules}`，内置 SDK 为每个消费者重复登记。Default Site 托管官方 Browser 制品，Portal 透传 `/mf/`，Core 另有 Node 制品入口。Shell 是库和 MF 生产者，没有页面、进程或端口。新架构由 Core 管全局注册表及制品，Portal 提供公开入口，业务应用（包括 Default Site）按能力名消费。动机见 [Proposal](proposal.md)。

## Goals / Non-Goals

**Goals:** 一处登记能力归属、契约和发行；允许独立消费者按同名能力取得同一个生效实现；保证同包、双端与 SSR 快照的一致性，并让平台制品脱离 Default Site。

**Non-Goals:** 不做逐应用映射或覆盖、自动版本协商、跨实例热切换、依赖求解、制品自动清理或新增制品服务。不迁移变更前的数据、配置和接口。服务登记、页面/API/管理入口、登录域与后端授权仍由各自领域负责。

## Decisions

### 1. 能力是消费单位，MF 包是发行单位

| 对象 | 唯一键 | 用途 |
| --- | --- | --- |
| 发布主体 | 不可复用的 `publisherId` | 绑定服务实例与独立分配的 `publisherKey`；服务注销后保留归属记录 |
| 能力 | `capabilityId` | 稳定消费名、所属生产者、契约主版本和支持的运行端 |
| 生产者 | 不可复用的 `producerId` | 同一 MF 包的发行单位，声明多个能力，在每个运行端有一个容器名 |
| 包发行 | `(producerId, releaseVersion)` | 不可变的能力声明、各端 Manifest/导出、完整制品摘要及相关审核结果 |
| 生效快照 | 单调递增的 `registryRevision` | 全局记录各生产者选定的包发行，投影为按能力名查询的 Browser/Node 视图 |

Shell、HTTP、语言等共享一个 Shell 容器；词条、站点配置、文章和动态内容共享一个内容容器。现有加载器按 Manifest `globalName` 注册，一个容器名不能同时指向两个不同入口。因此同一生产者的有效导出和全部目标端必须同批切换；不能只把文章切到新内容包、词条仍留在旧包。需要独立发布和停用的扩展从一开始拆成不同生产者。注册表校验每份快照每端的容器名和入口唯一对应；Browser 和 Node 分别验证实际构建命名及远程入口，不能仅靠改能力别名规避冲突。不引入同容器多版本或强制覆盖 MF runtime。

平台发行索引管理官方生产者的名字和所有权，Core 在空库引导前就预留官方容器名及其前缀，也预留 `platform.*`、`auth.*`、`site.*`、`i18n.*`、`content.*` 和首批内置 ID：`platform.shell`、`platform.http`、`platform.locale`、`platform.storage`、`auth.client`、`site.config`、`i18n.messages`、`content.articles`、`content.dynamic`。扩展只能用规范化小写 ASCII ID `app.<publisherKey>.<capability>`，MF 容器名使用平台为其生产者分配的独立命名，禁止扩展自选或复用官方名、其他主体的名。非法大小写、空白或空段直接拒绝。

业务可发布 `app.editor-tools.articles`，调用方自行选择；`content.articles` 始终指向官方能力。平台预留能力只能由可信发行路径写入和切换；普通管理 API（含超级管理员通过同一入口操作）不得抢注、替换、停用、改地址、转移或删除。可信来源是安装或升级时提供的官方发行索引与产物，不能由发布声明自填或靠普通后台授权提升。干净安装引导官方版本；重复引导只补齐缺项，不覆盖显式切换、回退或扩展状态。

### 2. 注册、审核、启用与回退

Mosaic 声明描述“是什么、怎么调用”；MF Manifest 描述加载入口和暴露。本例中两个独立能力共用一个包。首个生效发行固定每个能力的生产者、接口主版本及端集合；后续发行不能悄悄修改或移除已生效的契约。可以添加新 ID；若回退到早于某扩展能力引入的包，该能力会从新快照移除，后台须在回退前展示影响。内置包回退仍须提供当前安装所必需的官方能力。破坏性 API 用新 ID 显式接入，不覆盖旧契约。

~~~yaml
producer: editor-tools-sdk
release: 1.2.0
targets:
  browser:
    bundleDigest: "sha256:<approved bundle digest>"
    manifest: mf-manifest.json
capabilities:
  - id: app.editor-tools.articles
    contractMajor: 1
    description: Read editorial article labels
    usage: "await (await shell.getSdk('app.editor-tools.articles')).list()"
    exposes: { browser: "./articles" }
  - id: app.editor-tools.labels
    contractMajor: 1
    description: List available article labels
    usage: "await (await shell.getSdk('app.editor-tools.labels')).list()"
    exposes: { browser: "./labels" }
~~~

1. **识别发布者。** 通过注册服务与显式发布授权建立发布主体。扩展发布凭据绑定不可复用的发布主体和对应服务实例，不从可复用的 `serviceKey` 派生；现有只签名服务名的令牌不能单独用于发布或领取发布凭据。正常部署沿用存续服务的主体，注销撤销发布资格；同名新服务不继承旧命名空间或能力，可以获准使用未占用的 `publisherKey`。首版不转移归属。发布写入在事务中再次确认主体和权限有效。
2. **提交声明和制品。** 上传包含 Manifest、入口与所需 chunk 的完整包，按目标端验证文件集合和摘要。先验归属和保留名，用唯一约束登记生产者、能力 ID 和包版本（明确的 `MAJOR.MINOR.PATCH`）。相同发布主体提交同一包版本，若规范化声明及各端摘要一致，返回原发行；任一发布字段或字节变化返回 `409`，不同主体即使内容相同也不得认领。首次登记或重试均不改变生效快照。
3. **检查与审核。** 检查打包文件、目标端、入口与导出声明。拒绝从控制面接受任意可执行源 URL、越出制品边界或缺文件的产物。结构检查不证明 SDK 真能兼容使用；审核须关联同一制品摘要及实际消费者契约测试证据。Shell `createShell` 的启动 ABI、Auth 的 `createAuthShellHost` / `renewServerSession`、通用 `createSdk` 等官方入口分别验证。审核和诊断不在平台控制面执行扩展代码。通过审核的 Browser 扩展会在消费页面以该页面的权限运行，因此只批准可信发布者和制品；不把基座当作扩展沙箱。
4. **启用。** 先把完整验证的制品放入持久化不可变位置；从未生效的候选制品不能从消费入口取到。随后 Core 在同一事务内确认仍获审核批准、全部目标端与契约就绪、容器名无冲突、预期全局修订匹配，再写包版本选择、新快照和审计。过期修订一律先报冲突，即使请求值现在已是生效版本；只有当前修订上的同值操作不产生新修订。制品放置失败、版本冲突或事务失败均不改变当前目录。
5. **回退或停用。** 回退产生更新的全局修订，指向完整、仍获准、仍有制品的上一选定包；扩展停用由新快照取消整个生产者。服务停用撤销其发布/API 权限，已获准并托管的发行是否从新快照移除，仍由单独的 MF 操作决定。已发快照的制品继续保留，停用不收回已经取得的代码；私有 Node 权限撤销可拒绝后续文件请求，包括旧快照。首版不自动回退、热更新或回收已发布制品。

### 3. 运行端、快照与权限

Core 从同一修订返回内网 Node 投影及对应的公开 Browser 投影；公开查询只返回生效 Browser 描述，任何调用者都不需要逐应用的版本选择。应用仍传自己的服务身份、API 地址、登录域、存储分区和每请求上下文。Shell 启动适配器用原生 fetch 获取快照并加载 `platform.shell`，之后按需加载请求的 SDK。宿主带有期望的 ABI 或声明能力契约主版本时，加载器在调用前校验。宿主未请求 Auth 不初始化 Auth，没有存储适配器不加载存储。

~~~ts
const snapshot = await readRegistrySnapshot({ target, serviceIdentity });
const shell = await startShellFromRegistry(snapshot, { appId, apiBaseUrl, realmKey });
const articles = await shell.getSdk('content.articles');
await articles.list({ language: 'zh-CN', page: 1, pageSize: 10 });
~~~

- Node 宿主首次初始化后固定修订，并按请求建立用户与语言上下文。SSR 只交接该修订的安全 Browser 投影或指向其不可变版本的引用；不得传出 Node 地址、原始头、Cookie 或凭据。同一浏览器文档中的水合、切换语言和稍后打开的登录弹窗都使用本页投影。纯 Browser 应用在新文档启动时取当前版本；SSR 应用在重启 Node 后生成采用新版本的页面。Portal 使用自己的 `mosaic-portal` 身份读取官方 Node Auth，不借 Default Site 的服务身份；滚动重启时两个进程可以暂时固定不同修订，官方发布需验证两者会话协议仍相容。
- 官方 Node 制品为共享的内网制品；读取 Node 目录须有有效服务身份和显式 `shell-config:read`。私有 Node 扩展在单独阶段开放，必须经额外信任审核，且用有效的、绑定服务实例的凭据按能力校验消费者资格。目录与 Manifest、入口、全部 chunk 都须授权，不能只依赖不公开路径。共用一个私有 Node 包的能力须有相同的授权范围；私密程度不同的能力应拆包。业务宿主在代码中显式选择并承担执行信任，Core、Portal、Admin 和 Default Site 不因扩展已注册而执行其代码。MF 读取资格不授予业务 API 权限。

### 4. 制品入口与后台职责

Core 使用持久化制品目录，Browser 与 Node 各自管理。Portal 将 `/mf/` 作为保留的 Browser 资产前缀，仅接受必要的 GET/HEAD，精确分发且不回落到 Zone 或 Default Site。版本化 URL 为已发布、不可变的完整包保留相对路径，按类型提供经过校验的文件并禁止 MIME 嗅探。Browser 不可变文件可长缓存；当前目录不缓存。Node 入口不经 Portal/Gateway 暴露，私有扩展文件不使用公开缓存。已发布制品随本次安装的持久卷保留，不由镜像或 Default Site 更新覆盖。

Admin 中的「MF 能力注册表」支持按能力名、归属、生产者、运行端、版本和状态查询。包启用、停用或回退前显示受影响能力；区分制品校验、审核、已启用、实际加载或未观测。注册表只读、扩展审核、启用/回退分别授权；服务编辑不能代替发布授权或后台审核，Core API 与 Admin BFF 执行一致检查。不引入通知流程。运维视图按明确登记的应用身份和 Zone/API/管理入口关系展示服务；可选的能力声明仅供观察，不能改变任何加载选择或授予权限。

## 风险与取舍

- 同名包混装 → 生产者级生效，实际验两个同包能力在 Browser、Node 同时加载；官方名与扩展名分别管理。
- 目录已切换但产物没准备好 → 持久化安装先完成，数据库原子提交后才可发现；失败保留原快照。
- 结构检查误当成安全或兼容保证 → 产物边界、实际合约证据和允许执行代码的信任审核分别处理。
- 全局发布影响多个消费者 → 后台先展示影响、要求预期修订，保留已发布不可变制品，使固定快照和回退可验证。

## 实施与验收顺序

1. **官方闭环。** 从空库完成 Setup；按官方包导入内置双端能力，交付 Portal 的制品入口和自己的服务身份。Shell、Server SDK、Portal、Default Site、独立部署博客、可选内置博客及开发者套件按新契约接入。空库建立服务及入口关系，直接删除旧映射表、读写 API、种子与后台配置。关闭 Default Site 后通过 Portal 验独立博客的 SSR、Browser 加载、原址切换语言、原生弹窗密码登录、会话续期及退出；全页登录和依赖 Default Site 的回调在其开启时回归。在 SSR 后和弹窗打开前切换版本，验证浏览器仍用同批快照；验证整个官方包升级、回退和持久卷重建。
2. **Browser 扩展。** 官方闭环通过后，开放受控制品提交、发布身份、审核、显式启用与后台查询。在另一独立应用按自定义 ID 实际加载已获准的 Browser 扩展，同时验证只读访问、同版本冲突、抢注和同名服务重建均符合规则。
3. **私有 Node 扩展。** 在前两阶段通过后，再验证并开放单独的 Node 授权和制品传输。选择新的双端扩展 ID（不修改已上线 Browser 能力的目标端）在第二个独立宿主验加载；Notes 用 `app.mosaic-notes.personal` 接入双端扩展，不列作首阶段内置能力。验证无授权或已撤权服务请求已知清单、入口、chunk 被拒，审批状态与修订正确控制双端切换。做完各阶段的测试再开放相应能力。
