# Design Document: subapp-lifecycle-protocol

## Overview

本设计交付 `requirements.md` 确认的三件事：manifest 协议扩展一个 `install`
声明段、一个复用现有 60 秒节拍的 `Install_Reconciler`、以及服务注册表
"内置服务走配置、非内置走数据库"的分离（`docs/INFRASTRUCTURE_ABSTRACTION.md`
§十四 悬置的四个问题）。

三条主线分别落在现有代码的三个位置：

- **manifest 协议扩展**（Requirement 1-4）：`manifest.parser.ts` 新增
  `install` 到 `SELF_DECLARED_FIELDS`，新建 `ServiceInstallReconcilerService`
  被 `ServiceManifestService.fetchAll()`/`fetchOne()` 协作调用
- **Discovery_Anchor**（Requirement 5）：`ServiceRegistryService` 新增一个
  最小登记方法，`ServiceOpsController` 新增一个同步接入端点
- **配置声明分离**（Requirement 6-8）：新建 `builtin-services.config.ts`
  / `builtin-subapps.config.ts`，`ServiceRegistryService.rows()` 改造为
  合并视图，`SetupService.initializeSystem()` 尾部新增 best-effort 触发

### 与现状代码的关系

涉及改造：

- `packages/optimus-api/src/system/service-ops/service-registry.entity.ts`
  （新增 5 列）
- `packages/optimus-api/src/system/service-ops/service-registry.service.ts`
  （`rows()` 改为合并视图，`upsert()`/`remove()` 头部新增拦截，新增
  `registerDiscoveryAnchor()`）
- `packages/optimus-api/src/system/service-ops/manifest/manifest.parser.ts`
  （`SELF_DECLARED_FIELDS` 新增 `"install"`，新增 `install` 形状校验）
- `packages/optimus-api/src/system/service-ops/manifest/service-manifest.service.ts`
  （`fetchAll()`/`fetchOne()` 尾部协作调用 reconciler；`fetchAll()` 的
  查询条件新增 `manifestFetchedAt IS NULL` 分支）
- `packages/optimus-api/src/system/service-ops/service-ops.controller.ts`
  （新增 Discovery_Anchor 接入端点）
- `packages/optimus-api/src/system/service-ops/service-ops.module.ts`
  （注册新 service/entity）
- `packages/optimus-api/src/system/setup/setup.service.ts`
  （`initializeSystem()` 尾部新增 best-effort 步骤，响应体扩展）
- `packages/optimus-api/db/service_registry_install.sql`（新增列迁移，
  沿用 `service_registry_manifest.sql`/`service_registry_trust_model.sql`
  的 `ALTER TABLE` 模式）

新增文件：

- `packages/optimus-api/src/system/service-ops/service-install-reconciler.service.ts`
- `packages/optimus-api/src/system/service-ops/builtin-services.config.ts`
- `packages/optimus-api/src/system/service-ops/builtin-subapps.config.ts`

不涉及：`partner-service`/`marketing-service` 各自的 `install` 端点业务
实现（"已知不在本 spec 范围内"已声明）；`onboarding-seed-abstraction`
处理的 `optimus-api` 自身系统种子数据。

## Architecture

### 决策 1：`install` 走 `SELF_DECLARED_FIELDS`，不新增独立解析通道 —— 复用现有过滤+指纹+历史三件套

`manifest.parser.ts` 的 `SELF_DECLARED_FIELDS` 数组（现含 `name`/
`healthPath`/.../`permissions`）已经是"过滤 → 落 `declared` → 参与
`fingerprint()`"这条完整流水线的驱动源。`install` 声明的性质与
`permissions` 完全一致——都是"子应用自称的能力/需求，指纹判等，平台
不裁决内容本身"——把 `"install"` 加进这个数组，`parseV1()` 的过滤逻辑、
`fingerprint()` 的归一化逻辑、`ServiceManifestHistoryEntity` 的历史记录
全部自动覆盖 `install`，不需要另写一套。

`fingerprint()` 现在对整个 `declared` 对象计算，也就是 `install` 变化
会让 `row.manifestFingerprint`（manifest 判等的指纹）也变化——这是
故意的：`install` 内容变化本身就是一次 manifest 修订，应该被 manifest
拉取的既有幂等/历史机制感知到。但 Requirement 1.2 要求的是
"Desired_Install_State 的判等只看 `fingerprint(declared.install)`"，
这是一个**更窄**的指纹，只对 `install` 子对象计算，与 `manifestFingerprint`
是两个不同粒度的指纹，服务于两个不同的判等场景（"manifest 整体变了吗"
vs "安装声明变了吗"）——详见 Components 一节 `installFingerprintOf()`。

`install` 不进 `REVIEW_FIELDS`：`REVIEW_FIELDS` 的四个字段
（`entryType`/`pathPrefix`/`apiPathPrefixes`/`permCode`）之所以要经管理员
裁决，是因为它们会改变线上路由/入口/可达性；`install` 不改变任何线上
路由，只是触发一次对子应用自己负责的幂等调用（Requirement 4.2），不需要
裁决。

### 决策 2：`install` 字段形状错误直接复用 `parseV1()` 的 reject 分支，不引入新的裁决态

Requirement 1.4 明确"按现有 manifest 解析失败的处理方式（`reject`）"。
`parseV1()` 现有的 `shapeOfPermissions()` 就是这个先例：`permissions`
形状不对时 `parseV1()` 整体返回 `{ ok: false, reason }`，`fetchOne()`
拿到 `ok:false` 后走 `reject()`（`manifestFailedAt`/`manifestError` 记录，
留一条 `applied:false` 的历史，不碰现有 `manifest` 列）。`install` 新增一个
同构的 `shapeOfInstall()` 校验函数，同样在 `parseV1()` 内部、在
`shapeOfPermissions()` 校验之后调用，返回值同样是 `string | null`（错误
原因或通过）。

这个决策同时回答了"reject 判断逻辑放在哪一层"：放在 `manifest.parser.ts`
的纯函数层，不放在 `ServiceManifestService`/`ServiceInstallReconcilerService`
——parser 层已经是"给一份输入看输出"的判定层（文件头注释"组 6 那 11 条
反向验证几乎全落在这里"），`install` 的形状校验性质完全相同，混进
`fetchOne()` 会破坏这个分层。

### 决策 3：`Install_Reconciler` 是被 `ServiceManifestService` 调用的协作组件，不是独立 `@Interval`

用户已经拍板"复用现有 60 秒节拍"。技术选择是：`ServiceInstallReconcilerService`
**不**实现 `OnApplicationBootstrap` 也**不**用 `@Interval`，只暴露一个
`reconcileOne(row: ServiceRegistryEntity): Promise<void>` 方法，由
`ServiceManifestService.fetchAll()` 在每个服务的 `fetchOne()` 成功/
unchanged 之后紧接着调用。

为什么不是反过来（reconciler 驱动 manifest）：manifest 拉取是 install
判断的前提——`Desired_Install_State` 来自 `row.manifest.install`
（即最新一次 manifest 拉取落库的内容），如果 reconciler 独立跑一套
定时器，会出现"这一轮 manifest 还没拉到，reconciler 已经拿着上一轮的
`row.manifest` 判断"的滞后窗口，且两套定时器各自 60 秒、相位不同步，
排查时无法确定"这次没触发安装是因为指纹真没变，还是因为两个定时器
错峰了"。协作调用把这层不确定性去掉：一次 `fetchOne()` 落库完成后，
`row` 在内存里已经是最新的，`reconciler.reconcileOne(row)` 拿到的
必然是本轮刚落库的 `manifest`。

`fetchAll()` 现有实现是 `rows.map(async (row) => { ... fetchOne(row) ... })`
的并行 `Promise.all`；协作调用点在每个 `fetchOne()` 的 `try` 块内部、
成功返回之后追加一行 `await this.reconciler.reconcileOne(row)`，同样
包在同一个 `try/catch` 里——单个服务的 reconcile 异常不能掀翻整轮
拉取，这与现有"单个服务的异常不能掀翻整轮"注释的原则一致。

### 决策 4：内置服务两类拆分的合并点收在 `rows()` 一处，不在各消费方法里各自处理

`ServiceRegistryService` 现有 6 个读方法（`list`/`getByKey`/
`listEmbedEntries`/`listToolProviders`/`listZoneRoutes`/`listApiRoutes`）
全部走同一个私有方法 `rows(): Promise<ServiceRegistryEntity[]>`
（现状是 `this.repo.find({ order: {...} })`）。这是一个已经存在的单一
汇聚点——把 `Builtin_Core_Service` 配置声明与数据库行的合并逻辑放在
`rows()` 内部，6 个消费方法不用改一行，天然获得合并视图，不存在"改了
`listToolProviders()` 忘了改 `listZoneRoutes()`"这类遗漏风险。

合并规则（Requirement 6.2）："配置声明的 key 优先"用一个
`Map<string, ServiceRegistryEntity>` 实现：先把数据库行按 `key` 填入
map，再用配置声明的伪 entity 覆盖同 key 的项（`Map.set()` 后写覆盖
先写），最后 `[...map.values()]`。这保证了"数据库行存在" xor
"配置声明存在" xor "两者都存在"三种情况下配置声明始终生效，且数据库
独有的 key 不受影响。

### 决策 5：`upsert()`/`remove()` 的内置 key 拦截是方法开头一条独立判断，不进 `validate()`/`assertGroupingValid()`

Requirement 6.3 要求拦截，用户已经拍板"独立判断，不与现有 KEY_RE/
assertGroupingValid 等校验逻辑混在一起"。原因是这条判断的性质与其它
校验不同——其它校验（`KEY_RE`/`assertUrl`/`assertGroupingValid`）都是
"这份输入本身对不对"，内置 key 拦截是"不管输入对不对，这个 key 压根
不该走这条写路径"，混进 `validate(entry)` 会让 `validate()` 的职责从
"校验一个 `ServiceEntry` 的字段合法性"污染成"还要知道全局有哪些内置
key"，两个方法各管一件事更容易独立测试和阅读。

拦截写在 `upsert(key, entry, by)` 与 `remove(key, by)` 方法体第一行：
```ts
if (isBuiltinCoreServiceKey(key)) {
    throw new BadRequestException(`${key} 是平台内置核心服务，由配置声明管理，不支持通过接口修改/删除`);
}
```
`isBuiltinCoreServiceKey()` 从 `builtin-services.config.ts` 导出，是一个
纯函数（`Set.has()` 查找），不依赖数据库连接，可以在方法最开头、任何
数据库查询之前调用，做到"零数据库往返即可拒绝"。

### 决策 6：Discovery_Anchor 是 `upsert()` 之外的新方法，不是"给 `upsert()` 加一个 partial 模式"

Requirement 5.1 要求"只要求 `key`+`baseUrl`"。现有 `upsert()` 的 `validate()`
强制要求 `name` 非空（`if (!entry.name?.trim()) throw ...`），如果要
复用 `upsert()` 处理 Discovery_Anchor，就要在 `validate()` 里加"如果
是新登记场景，`name` 可以为空"这类特例分支，污染既有校验逻辑，且现有
`upsert()` 的语义是"管理员填完整表单登记/更新"，与"只给两个字段的
最小锚点"是两种不同的调用契约，硬塞进一个方法会让方法签名的"这个字段
是否必填"变得依赖调用场景，调用方需要额外读注释才能确认。

新增 `registerDiscoveryAnchor(key, baseUrl, by): Promise<ServiceRegistryEntity>`
方法，内部逻辑是"用安全默认值构造一个最小 `ServiceEntry`，调用现有
`upsert()`"——**复用不是绕开**：`upsert()` 内部的 `KEY_RE` 校验、
内置 key 拦截（决策 5）、审计事件（`emitSafe`）对 Discovery_Anchor
同样适用，Discovery_Anchor 只是免除了"必须先填 `name`"这一层，其余
校验一个不少：
```ts
async registerDiscoveryAnchor(key: string, baseUrl: string, by: string): Promise<ServiceRegistryEntity> {
    await this.upsert(key, {
        name: key,              // 尚无 manifest 前用 key 占位，拉取到 name 字段后由 fetchOne 覆盖
        baseUrl,
        trustLevel: "third-party",
        grants: [],
        enabled: true,
    }, by);
    return (await this.repo.findOne({ where: { key } }))!;
}
```
`name: key` 是一个刻意的占位选择而非疏漏：`ServiceEntry.name` 现状是
必填字段，Discovery_Anchor 不提供 `name`，且 `name` 不在
`SELF_DECLARED_FIELDS`（是自声明字段，会被 manifest 拉取覆盖），用
`key` 占位是"允许显示一个可读的临时名字，直到第一次 manifest 拉取
把 `manifest.name` 落进 `manifest` 列"之间的过渡态，不影响后续任何
判等逻辑（`name` 不参与 `fingerprint()`）。

### 决策 7：Builtin_Subapp 自动登记在 `ServiceRegistryService` 而不是新建独立 Service，触发时机挂在 `OnApplicationBootstrap`

自动登记的目标表和目标方法（写入 `op_sys_service_registry` 一行）与
`ServiceRegistryService.upsert()` 完全重合，且需要复用同一个"是否已存在"
判断（`this.repo.findOne({ where: { key } })`）。新建独立 Service 只是
为了持有一份配置常量，收益不足以抵消多一层依赖注入的复杂度——直接在
`ServiceRegistryService` 新增一个 `implements OnApplicationBootstrap`
方法 `registerBuiltinSubapps()`，内部读 `builtin-subapps.config.ts`
的常量数组，对每一项判断存在性，不存在则调用一个不做任何合并（避免
触发内置 key 拦截误判——`isBuiltinCoreServiceKey()` 检查的是
`Builtin_Core_Service` 而非 `Builtin_Subapp`，两份配置列表不重叠，
拦截逻辑不会误伤这里）的最小插入。

`ServiceRegistryService` 目前没有实现 `OnApplicationBootstrap`（这个
接口现在被 `ServiceManifestService` 实现，用于首轮 manifest 拉取）。
两者是同一个生命周期钩子在两个不同 Service 里各自实现一次——Nest 允许
多个 provider 各自实现 `OnApplicationBootstrap`，框架会依次调用，互不
干扰，不需要合并成一个钩子。执行顺序上 `ServiceRegistryService` 的
自动登记必须先于 `ServiceManifestService` 的首轮拉取完成，否则新登记
的 Builtin_Subapp 行还不存在，首轮拉取会漏掉它——这通过模块依赖顺序
保证：`ServiceOpsModule.providers` 数组里 `ServiceRegistryService`
排在 `ServiceManifestService` 之前，Nest 的 `OnApplicationBootstrap`
按 provider 注册顺序（等价于依赖图的拓扑顺序，`ServiceManifestService`
构造函数注入了 `ServiceRegistryEntity` 的 repo 但不直接依赖
`ServiceRegistryService` 实例）依次触发；为消除对触发顺序的隐式依赖，
`ServiceManifestService.onApplicationBootstrap()` 改为先 `await` 一个
从 `ServiceRegistryService` 导出的 `ensureBuiltinSubappsRegistered()`
幂等方法（哪怕已经跑过也可安全重复调用），再执行首轮拉取，不依赖
"谁的 `onApplicationBootstrap` 先被框架调用"这一框架实现细节。

### 决策 8：onboard 阶段触发挂在 `SetupService.initializeSystem()` 事务提交之后，作为独立的 best-effort 步骤

Requirement 8.1 明确"仅在 `onboarding-seed-abstraction` 流程成功之后"
触发，8.2 明确失败不影响 `initializeSystem()` 本身的返回状态。
`initializeSystem()` 现状结构是"单个 `queryRunner` 事务包裹四步，
`commitTransaction()` 之后清缓存、记日志"（`setup.service.ts` 注释
"single queryRunner/事务包裹全流程"）。新步骤必须在 `commitTransaction()`
**之后**，且**不在同一个 try/catch 块内**——如果放在事务内，
`ServiceRegistryService`/`ServiceInstallReconcilerService` 的网络调用
失败会被现有 `catch (error) { rollbackTransaction() }` 捕获，变成"种子
数据都写完了，却因为子应用还没启动而回滚整个安装向导"，这正是
Requirement 8.2 明确不允许的行为。

具体位置：`commitTransaction()` 和 `initializationGuard.clearCache()`
之后，新增一段**自己的** try/catch，任何异常只 `logger.warn` 后继续，
不重新抛出。返回值收集在一个数组里，`initializeSystem()` 的返回类型
从 `Promise<void>` 扩展为 `Promise<{ builtinSubapps: BuiltinSubappOnboardResult[] }>`
（详见 Components 一节），`SetupController.initialize()` 把这个结果
塞进 `ResultData.ok()` 的 data 字段。

## Data Flow

### 流程一：新第三方服务从 Discovery_Anchor 到 install 完成

```mermaid
sequenceDiagram
    participant Admin as 管理员
    participant Ctrl as ServiceOpsController
    participant Registry as ServiceRegistryService
    participant Manifest as ServiceManifestService
    participant Reconciler as ServiceInstallReconcilerService
    participant Sub as 第三方子应用

    Admin->>Ctrl: POST /system/services/discover {key, baseUrl}
    Ctrl->>Registry: registerDiscoveryAnchor(key, baseUrl, by)
    Registry->>Registry: upsert(key, {name:key, baseUrl, trustLevel:"third-party", grants:[]})
    Registry-->>Ctrl: row (installStatus=not_declared)

    Ctrl->>Manifest: fetchOne(row)  同步执行,不等 60s 节拍
    Manifest->>Sub: GET /.well-known/optimus-manifest
    Sub-->>Manifest: {install:{required:true,version:1}, entryType:"embed", ...}
    Manifest->>Manifest: parseManifest() → declared 含 install
    Manifest->>Manifest: REVIEW_FIELDS 命中 entryType → manifestPending,\nentryType 落地值仍是 "none"
    Manifest-->>Ctrl: FetchOutcome:applied

    Ctrl->>Reconciler: reconcileOne(row)  同步触发,不等 60s 节拍
    Reconciler->>Reconciler: desired fp = installFingerprintOf(row.manifest.install)\n≠ row.installFingerprint(null) → 需要触发
    Reconciler->>Registry: 置 installStatus=in_progress
    Reconciler->>Sub: POST /.well-known/optimus-install
    Sub-->>Reconciler: 200
    Reconciler->>Registry: installStatus=installed, installFingerprint=desired fp, installedAt=now

    Ctrl-->>Admin: {key, manifest:{applied}, install:{installed}}\n(Requirement 5.4 组合结果)
```

### 流程二：一次 60 秒节拍里 manifest + install 协同（常态运行）

```mermaid
flowchart TD
    Start["Interval(60_000) 触发 fetchAll()"] --> Query["查询范围:\nenabled=true AND\n(entryType IN (embed,zone) OR manifestFetchedAt IS NULL)\n(Requirement 5.5,决策见下)"]
    Query --> Loop["对每个 row 并行处理"]
    Loop --> Fetch["fetchOne(row):\n拉取 manifest → parseManifest()\ninstall 随 SELF_DECLARED_FIELDS 一起解析"]
    Fetch -->|"failed/rejected"| SkipReconcile["不调用 reconciler\n(row.manifest 未更新,desired 状态没变)"]
    Fetch -->|"unchanged/applied"| Reconcile["reconcileOne(row)"]

    Reconcile --> CheckDeclared{"row.manifest.install\n.required === true?"}
    CheckDeclared -->|"否/未声明"| SetNotDeclared["installStatus = not_declared\n(Requirement 1.3,幂等:已是该状态则不写)"]
    CheckDeclared -->|"是"| CheckStatus{"installStatus\n=== in_progress?"}
    CheckStatus -->|"是"| SkipInProgress["跳过,等下一轮\n(Requirement 2.2 并发保护)"]
    CheckStatus -->|"否"| CheckFp{"installFingerprintOf(install)\n=== row.installFingerprint?"}
    CheckFp -->|"相等"| SkipUnchanged["跳过,零成本\n(Requirement 3.2)"]
    CheckFp -->|"不相等"| Trigger["置 in_progress →\nPOST .well-known/optimus-install"]

    Trigger -->|"2xx"| Success["installStatus=installed\ninstallFingerprint=desired fp\ninstalledAt=now\ninstallFailedAt/installError=null"]
    Trigger -->|"非2xx/异常"| Fail["installStatus=failed\ninstallFailedAt=now, installError=原因\ninstallFingerprint/installedAt 保留不变\n(Requirement 2.3)"]

    SkipReconcile --> End["clearStaleFailures()\n(现有逻辑,不变)"]
    SetNotDeclared --> End
    SkipInProgress --> End
    SkipUnchanged --> End
    Success --> End
    Fail --> End
```

## Components and Interfaces

### `manifest.parser.ts` 扩展

```ts
// SELF_DECLARED_FIELDS 新增一项(其余不变)
export const SELF_DECLARED_FIELDS = [
    "name", "healthPath", "metricsPath", "toolsPath", "entryType",
    "embedPath", "menuTitle", "menuIcon", "permCode", "pathPrefix",
    "apiPathPrefixes", "permissions",
    "install",   // 新增:Install_Declaration,{ required: boolean, version?: number }
] as const;

/** install 字段的形状。Requirement 1.4:形状不对整份 reject */
function shapeOfInstall(v: unknown): string | null {
    if (v === null || typeof v !== "object" || Array.isArray(v)) {
        return "install 必须是对象";
    }
    const obj = v as Record<string, unknown>;
    if (typeof obj.required !== "boolean") {
        return `install.required 必须是布尔值,收到 ${JSON.stringify(obj.required)}`;
    }
    // version 可选;提供时必须是数字,但不参与判等(同 revision 处理原则)
    if (obj.version !== undefined && typeof obj.version !== "number") {
        return `install.version 必须是数字,收到 ${JSON.stringify(obj.version)}`;
    }
    return null;
}

// parseV1() 内,shapeOfPermissions() 校验之后追加:
if (declared.install !== undefined) {
    const err = shapeOfInstall(declared.install);
    if (err) return { ok: false, reason: err };
}
```

```ts
/**
 * Desired_Install_State 的窄指纹:只对 install 子对象计算,不是
 * fingerprint(整个declared)。与 fingerprint() 是两个不同粒度的判等:
 * manifestFingerprint 判"manifest 整体变了吗",installFingerprint 判
 * "安装声明变了吗"——install 字段本身也在 SELF_DECLARED_FIELDS 里,所以
 * install 变化必然导致 manifestFingerprint 也变,但反过来不成立(改
 * menuTitle 不该触发重新安装)。
 *
 * 复用 fingerprint() 内部的 normalize() 归一化规则(对象键排序/空值丢弃/
 * 字符串trim),避免第二套归一化实现与第一套产生细微不一致。
 */
export function installFingerprint(declared: Record<string, unknown>): string | null {
    const install = declared.install as { required?: boolean; version?: number } | undefined;
    if (!install || install.required !== true) return null;  // 未声明/required=false:无 Desired 状态
    // version 不参与指纹(Requirement 1.2),只取 required 本身。
    // required 恒为 true 时指纹恒定——这是有意的:是否需要安装只有"声明存在"
    // 这一个信息量,变化只能来自"从未声明"到"声明"或反过来(见 not_declared 分支)
    return createHash("sha256").update(JSON.stringify({ required: true })).digest("hex");
}
```

> 说明：`installFingerprint()` 单看 `{required:true}` 恒定不变，乍看
> "指纹"这个词用重了——但这正是 Requirement 1.2 的字面要求："判等只基于
> `fingerprint(declared.install)` 的内容"，且 `install` 声明本身目前
> 只有 `required`/`version` 两个字段、`version` 被排除，内容维度只剩
> `required` 一个布尔量。设计上不因此简化成布尔值比较（`row.manifest?.install?.required === true`
> vs `row.installFingerprint !== null`）：`install` 协议是新协议，
> 预留 `installFingerprint` 为字符串哈希列（而不是布尔量）是为了未来
> `install` 声明扩展出其它会影响"是否需要重装"的自声明字段（如
> `install.target`/`install.checksum`）时不需要改列类型——`fingerprint()`
> 已经证明了"哈希整份自声明对象"这个模式能自然吸收字段增减，`installFingerprint`
> 复用同一个模式，只是输入范围从"整个 declared"收窄成"declared.install
> 里参与判等的那部分"。

### `ServiceInstallReconcilerService`（新增）

```ts
// packages/optimus-api/src/system/service-ops/service-install-reconciler.service.ts

const INSTALL_PATH = "/.well-known/optimus-install";
const INSTALL_TIMEOUT_MS = 3_000;

export type InstallStatus = "not_declared" | "pending" | "in_progress" | "installed" | "failed";

export interface ReconcileOutcome {
    key: string;
    status: InstallStatus;
    /** true = 本轮真的发起了网络调用;false = 跳过(未声明/指纹相等/in_progress) */
    triggered: boolean;
}

@Injectable()
export class ServiceInstallReconcilerService {
    private readonly logger = new Logger(ServiceInstallReconcilerService.name);

    constructor(
        @InjectRepository(ServiceRegistryEntity)
        private readonly repo: Repository<ServiceRegistryEntity>,
    ) {}

    /**
     * 被 ServiceManifestService.fetchAll()/发现接入的同步快路径调用,
     * 不自带定时器(Architecture 决策 3)。
     *
     * row 必须是刚完成 manifest 拉取(或本来就 unchanged)之后的最新内存对象——
     * 调用方负责保证这一点,本方法不重新查库,减少一次不必要的往返,
     * 也避免"查到的 row 与调用方判断用的 row 不是同一份数据"的竞态。
     */
    async reconcileOne(row: ServiceRegistryEntity): Promise<ReconcileOutcome> {
        const declared = (row.manifest ?? {}) as Record<string, unknown>;
        const desiredFp = installFingerprint(declared);

        // Requirement 1.3:未声明或 required=false → 跳过,不产生任何调用/写入。
        // 但如果当前 installStatus 不是 not_declared(比如子应用撤回了 install
        // 声明),仍需要把状态归位——这不算"产生安装相关的调用",只是状态归零
        if (desiredFp === null) {
            if (row.installStatus !== "not_declared") {
                await this.repo.update({ key: row.key }, { installStatus: "not_declared" });
            }
            return { key: row.key, status: "not_declared", triggered: false };
        }

        // Requirement 2.2:in_progress 时跳过,防止 60s 节拍内重复触发
        if (row.installStatus === "in_progress") {
            return { key: row.key, status: "in_progress", triggered: false };
        }

        // Requirement 3.2:指纹相等,reconcile loop 核心特性——零成本跳过
        if (desiredFp === row.installFingerprint) {
            return { key: row.key, status: row.installStatus, triggered: false };
        }

        // 指纹不等:首次接入(installFingerprint 为 null)或子应用升级后声明变化。
        // 先落 in_progress 再发请求——这一步必须在网络调用之前完成并等待写入成功,
        // 否则并发的下一轮判断可能读到旧状态,与决策的并发保护目的矛盾
        await this.repo.update({ key: row.key }, { installStatus: "in_progress" });

        const outcome = await this.callInstallEndpoint(row.baseUrl);
        if (outcome.ok) {
            await this.repo.update(
                { key: row.key },
                {
                    installStatus: "installed",
                    installFingerprint: desiredFp,
                    installedAt: new Date(),
                    installFailedAt: null,
                    installError: null,
                },
            );
            return { key: row.key, status: "installed", triggered: true };
        }

        // Requirement 2.3:失败不清空上一次成功的 installFingerprint/installedAt
        await this.repo.update(
            { key: row.key },
            { installStatus: "failed", installFailedAt: new Date(), installError: outcome.error },
        );
        return { key: row.key, status: "failed", triggered: true };
    }

    /** Requirement 3.4:固定路径,不允许子应用自定义 */
    private async callInstallEndpoint(baseUrl: string): Promise<{ ok: true } | { ok: false; error: string }> {
        const url = `${baseUrl.replace(/\/$/, "")}${INSTALL_PATH}`;
        try {
            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), INSTALL_TIMEOUT_MS);
            try {
                // 匿名 POST,不带任何凭据头(Requirement 4.1)
                const res = await fetch(url, { method: "POST", signal: ctrl.signal });
                // Requirement 4.3:2xx 成功,其余失败——分类只看状态码范围,
                // 不解析响应体(子应用的幂等实现细节不属于本协议)
                if (res.ok) return { ok: true };
                return { ok: false, error: `HTTP ${res.status}` };
            } finally {
                clearTimeout(timer);
            }
        } catch (e: any) {
            const msg = e?.name === "AbortError" ? `超时(${INSTALL_TIMEOUT_MS}ms)` : String(e?.message ?? e);
            return { ok: false, error: msg };
            // Requirement 3.5:不做指数退避/额外重试,失败即返回,留给下一轮 60s 节拍
        }
    }
}
```

`ServiceManifestService` 的协作调用点（`fetchAll()` 内部）：

```ts
// fetchAll() 现状的 rows.map(async (row) => {...}) 内,try 块尾部追加:
rows.map(async (row) => {
    if (!row.baseUrl) return;
    try {
        const outcome = await this.fetchOne(row);
        // Requirement 3.1:不按 entryType 过滤——这里不判断 outcome.kind 是否
        // 属于某个子集,只要 fetchOne 没有整体异常,就把(可能是刚拉到的、也可能是
        // 本来就没变的)row 交给 reconciler 自己判断是否需要动作
        if (outcome.kind === "applied" || outcome.kind === "unchanged") {
            const fresh = outcome.kind === "applied" ? await this.repo.findOne({ where: { key: row.key } }) : row;
            if (fresh) await this.reconciler.reconcileOne(fresh);
        }
    } catch (e: any) {
        this.logger.warn(`${row.key} manifest 拉取异常: ${e?.message ?? e}`);
    }
}),
```

> 为什么 `applied` 分支要重新 `findOne()` 而不是直接用内存里的 `row`：
> `fetchOne()` 的 `applied` 分支只更新了传入 `row` 对应的数据库行，
> 没有回填传入的 `row` 对象本身（`this.repo.update()` 不改变调用方持有
> 的实体实例）。如果直接把旧 `row`（`manifest` 字段是拉取前的旧值）交给
> `reconciler`，`desiredFp` 会算出上一轮的指纹，永远慢一拍。`unchanged`
> 分支则不需要重新查——`unchanged` 定义就是"这次拉到的内容与已经落库的
> 内容指纹相同"，旧 `row` 与最新库内容在 `install` 相关字段上是等价的。

### Discovery_Anchor 接入端点

`ServiceOpsController` 新增（路由必须在 `services/:key` 之前，遵循现有
"具名子路径要在 :key 参数路由之前"注释的约定）：

```ts
@Post("services/discover")
@Perm("platform:service:write")
@ApiOperation({ summary: "最小接入(Discovery_Anchor):仅需 key+baseUrl,同步拉取 manifest 并触发安装判断" })
async discover(
    @Body() body: { key: string; baseUrl: string },
    @Req() req: Request,
): Promise<ResultData> {
    const row = await this.registry.registerDiscoveryAnchor(body.key, body.baseUrl, this.by(req));
    // Requirement 5.2:同步执行一次拉取,不等 60s 节拍
    const manifestOutcome = await this.manifests.fetchOne(row);
    let installOutcome: ReconcileOutcome | null = null;
    if (manifestOutcome.kind === "applied" || manifestOutcome.kind === "unchanged") {
        const fresh = await this.registry.getRawByKey(body.key); // 拉取后的最新行
        if (fresh) installOutcome = await this.reconciler.reconcileOne(fresh);
    }
    // Requirement 5.4:组合结果,manifest 与 install 两部分都要有
    return ResultData.ok({
        key: body.key,
        manifest: { kind: manifestOutcome.kind, ...("reason" in manifestOutcome ? { reason: manifestOutcome.reason } : {}) },
        install: installOutcome ?? { status: "not_declared", triggered: false },
    });
}
```

`getRawByKey()` 是 `ServiceRegistryService` 新增的一个内部辅助方法
（返回原始 `ServiceRegistryEntity`，区别于 `getByKey()` 返回的
`toEntry()` 转换后的对外形状）——`reconciler.reconcileOne()` 需要的是
实体上的 `installStatus`/`installFingerprint` 等新列，`toEntry()`
现状不透出这些字段（`toEntry()` 的职责是"还原成消费方需要的对外条目
形状"，Observed_Install_State 是平台内部治理状态，不是四个现有消费者
需要的字段，不应该混进 `toEntry()` 的返回形状——这与 `manifest`/
`manifestFingerprint` 等现有列同样不出现在 `toEntry()` 里的原则一致）。

`ServiceRegistryService.list()`（治理视角，ServiceOps 门后）需要展示
Observed_Install_State 供管理员查看安装进度，因此额外新增一个方法
`listWithInstallState()` 或直接扩展现有 `list()` 的返回形状——本设计
选择**扩展 `list()`**：`list()` 的消费方只有 ServiceOps 门后的治理
接口，本身就应该看到全部治理相关字段，不需要额外开一个方法。

### `builtin-services.config.ts`（新增）

```ts
// packages/optimus-api/src/system/service-ops/builtin-services.config.ts

/**
 * Builtin_Core_Service:平台自身组成部分,entry_type=none,不接 manifest/
 * install 流程,字段永不由平台运行时写回。随代码走,不占用
 * op_sys_service_registry 数据库行(Requirement 6)。
 *
 * baseUrl 允许环境变量覆盖——部署拓扑决定实际地址,这是这四个服务与
 * db/service_ops_tables.sql 种子数据里硬编码 localhost 端口的现状问题
 * 的直接修复:种子数据从未支持按环境变量区分部署环境,配置声明用
 * `${VAR:default}` 式写法(与现有 shared/config/*.yml 的占位符约定一致)。
 */
export interface BuiltinCoreServiceConfig {
    key: string;
    name: string;
    baseUrl: string;
    healthPath?: string;
    metricsPath?: string;
    toolsPath?: string;
    sortOrder: number;
}

export function builtinCoreServices(): BuiltinCoreServiceConfig[] {
    return [
        {
            key: "optimus-api",
            name: "平台服务(optimus-api)",
            baseUrl: process.env.OPTIMUS_API_BASE_URL || "http://localhost:8084/api",
            healthPath: "/health",
            metricsPath: "/metrics-lite",
            toolsPath: "/system/agent/tools",
            sortOrder: 0,
        },
        {
            key: "agent-service",
            name: "智能体服务(agent-service)",
            baseUrl: process.env.AGENT_SERVICE_BASE_URL || "http://localhost:8087",
            healthPath: "/health",
            metricsPath: "/metrics-lite",
            sortOrder: 10,
        },
        {
            key: "optimus-ui",
            name: "管理基座(optimus-ui)",
            baseUrl: process.env.OPTIMUS_UI_BASE_URL || "http://localhost:8082",
            healthPath: "/",
            sortOrder: 20,
        },
        {
            key: "optimus-next",
            name: "C端官网(optimus-next)",
            baseUrl: process.env.OPTIMUS_NEXT_BASE_URL || "http://localhost:8086",
            healthPath: "/",
            sortOrder: 30,
        },
    ];
}

const BUILTIN_CORE_SERVICE_KEYS = new Set(builtinCoreServices().map((s) => s.key));

/** 供 upsert()/remove() 拦截判断用(Requirement 6.3),零数据库往返 */
export function isBuiltinCoreServiceKey(key: string): boolean {
    return BUILTIN_CORE_SERVICE_KEYS.has(key);
}

/** 转换为 rows() 合并视图需要的伪 entity 形状(其余治理字段取安全默认值) */
export function toBuiltinCoreServiceRow(cfg: BuiltinCoreServiceConfig): ServiceRegistryEntity {
    const row = new ServiceRegistryEntity();
    Object.assign(row, {
        id: -1, // 配置声明没有数据库自增 id,-1 是一个显式的"非数据库行"标记
        key: cfg.key,
        name: cfg.name,
        baseUrl: cfg.baseUrl,
        healthPath: cfg.healthPath ?? null,
        metricsPath: cfg.metricsPath ?? null,
        toolsPath: cfg.toolsPath ?? null,
        enabled: true,
        entryType: "none",
        embedUrl: null, menuTitle: null, menuIcon: null, permCode: null,
        pathPrefix: null, apiPathPrefixes: null,
        trustLevel: "first-party",
        grants: DEFAULT_GRANTS_BY_TRUST_LEVEL["first-party"], // 复用现有 service-trust.constants 常量,不重复字面量
        parentKey: null,
        sortOrder: cfg.sortOrder,
        manifest: null, manifestVersion: null, manifestFingerprint: null,
        manifestFetchedAt: null, manifestFailedAt: null, manifestError: null,
        manifestPending: null, manifestPendingFingerprint: null,
        manifestPendingFields: null, manifestPendingAt: null,
        installStatus: "not_declared", installFingerprint: null,
        installedAt: null, installFailedAt: null, installError: null,
        createdAt: new Date(0), updatedAt: new Date(0),
    });
    return row;
}
```

`ServiceRegistryService.rows()` 改造：

```ts
private async rows(): Promise<ServiceRegistryEntity[]> {
    const dbRows = await this.repo.find({ order: { sortOrder: "ASC", id: "ASC" } });
    const merged = new Map<string, ServiceRegistryEntity>();
    for (const row of dbRows) merged.set(row.key, row);
    // 配置声明后写,同 key 覆盖数据库行——Requirement 6.2"配置声明优先"
    for (const cfg of builtinCoreServices()) merged.set(cfg.key, toBuiltinCoreServiceRow(cfg));
    return [...merged.values()].sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
}
```

### `builtin-subapps.config.ts`（新增）

```ts
// packages/optimus-api/src/system/service-ops/builtin-subapps.config.ts

/**
 * Builtin_Subapp:随平台代码交付但接入 manifest/install 流程的应用。
 * 只声明 key+baseUrl(Discovery_Anchor 的最小锚点),可变观测状态仍走
 * 数据库,与第三方动态接入服务走同一条 Install_Reconciler 路径
 * (Requirement 7)。
 */
export interface BuiltinSubappConfig {
    key: string;
    baseUrl: string;
}

export function builtinSubapps(): BuiltinSubappConfig[] {
    return [
        { key: "partner-service", baseUrl: process.env.PARTNER_SERVICE_BASE_URL || "http://localhost:8089" },
        { key: "marketing-service", baseUrl: process.env.MARKETING_SERVICE_BASE_URL || "http://localhost:8090" },
    ];
}
```

`ServiceRegistryService` 新增方法（`implements OnApplicationBootstrap`）：

```ts
async onApplicationBootstrap(): Promise<void> {
    await this.ensureBuiltinSubappsRegistered();
}

/**
 * 幂等:可安全重复调用。registry_update_action(Requirement 7.2)的两个
 * 分支在这里体现为一个 if——"已存在"分支什么都不做(不覆盖 manifest*/
 * install* 等观测字段),"不存在"分支插入最小记录。两个分支必须由同一次
 * 遍历覆盖,不能只在"发现不存在"时才有判断逻辑存在。
 */
async ensureBuiltinSubappsRegistered(): Promise<void> {
    for (const cfg of builtinSubapps()) {
        const existing = await this.repo.findOne({ where: { key: cfg.key } });
        if (existing) continue; // 跳过分支:不覆盖已有观测状态
        await this.repo.save(this.repo.create({
            key: cfg.key,
            name: cfg.key,          // 占位,同 Discovery_Anchor(决策 6),首次 manifest 拉取后覆盖
            baseUrl: cfg.baseUrl,
            enabled: true,
            entryType: "none",      // 待 manifest 拉取后经 REVIEW_FIELDS 裁决升级(Requirement 7.1)
            trustLevel: "first-party",
            grants: DEFAULT_GRANTS_BY_TRUST_LEVEL["first-party"],
        }));
        await this.emitSafe("service.registered", cfg.key, { name: cfg.key, baseUrl: cfg.baseUrl } as ServiceEntry, "system:bootstrap");
    }
}
```

`ServiceManifestService.onApplicationBootstrap()` 改为依赖注入
`ServiceRegistryService` 并先 `await` 这个方法（决策 7 已说明理由）：

```ts
constructor(
    @InjectRepository(ServiceRegistryEntity) private readonly repo: Repository<ServiceRegistryEntity>,
    @InjectRepository(ServiceManifestHistoryEntity) private readonly history: Repository<ServiceManifestHistoryEntity>,
    private readonly reconciler: ServiceInstallReconcilerService,
    private readonly registryService: ServiceRegistryService,  // 新增
) {}

async onApplicationBootstrap(): Promise<void> {
    await this.registryService.ensureBuiltinSubappsRegistered().catch((e) =>
        this.logger.warn(`Builtin_Subapp 自动登记失败: ${e?.message ?? e}`),
    );
    void this.fetchAll().catch((e) => this.logger.warn(`首轮 manifest 拉取失败: ${e?.message ?? e}`));
}
```

`fetchAll()` 的查询条件扩展（Requirement 5.5）：

```ts
// 现状: where: { enabled: true, entryType: In(MANIFEST_ENTRY_TYPES) }
// 改为一次 QueryBuilder,表达"entryType 命中既有范围 OR 从未成功拉取过":
const rows = await this.repo
    .createQueryBuilder("r")
    .where("r.enabled = :enabled", { enabled: true })
    .andWhere(
        new Brackets((qb) =>
            qb.where("r.entryType IN (:...types)", { types: MANIFEST_ENTRY_TYPES })
              .orWhere("r.manifestFetchedAt IS NULL"),
        ),
    )
    .getMany();
```

> 这条查询条件扩展只影响 `fetchAll()`（60 秒节拍的批量入口），不影响
> `fetchOne(row)` 本身——`fetchOne()` 从来不基于 `entryType` 做任何
> 判断，`entryType` 过滤只存在于"谁被纳入这一轮批量拉取"这一层，这与
> `clearStaleFailures()` 现有逻辑（按 `entryType` 反选清理残留失败态）
> 是完全独立的两件事，不需要同步修改。

## Data Models

### `ServiceRegistryEntity` 新增列（Requirement 2.1）

```ts
/**
 * Observed_Install_State。与 manifest* 字段组physically分列——
 * 两者性质不同:manifest* 记录"平台上次拉取到了什么",install* 记录
 * "平台上次尝试调用安装端点的结果",复用同一组列会让"拉取成功但安装
 * 失败"这种常见的中间态无法表达。
 */
@Column({ name: "install_status", length: 20, default: "not_declared" })
installStatus: "not_declared" | "pending" | "in_progress" | "installed" | "failed";

/**
 * Desired_Install_State 的窄指纹(installFingerprint()计算),不是
 * manifestFingerprint。为 null 表示"从未成功安装过"。
 */
@Column({ name: "install_fingerprint", length: 64, nullable: true })
installFingerprint: string | null;

/** 上次安装**成功**的时间 */
@Column({ name: "installed_at", type: "datetime", nullable: true })
installedAt: Date | null;

/** 上次安装失败的时间。与 manifestFailedAt 同样的理由:没有它说不清是刚失败还是很久以前 */
@Column({ name: "install_failed_at", type: "datetime", nullable: true })
installFailedAt: Date | null;

/** 最近一次失败原因,安装成功时清空 */
@Column({ name: "install_error", length: 500, nullable: true })
installError: string | null;
```

`installStatus` 声明了 `"pending"` 这个取值（Requirement 2.1 字面要求
五个取值都要存在），但决策 3 的 `reconcileOne()` 实现中没有任何分支
主动把状态置为 `"pending"`——当前状态机的实际可达状态是
`not_declared → in_progress → {installed, failed}`，`failed` 可以
回到 `in_progress`（下一轮重试），`installed` 也可以回到 `in_progress`
（子应用升级后指纹变化）。`"pending"` 预留给未来"已声明但排队等待
被处理"的场景（例如未来限流每轮只处理 N 个待装服务时，未被本轮选中
的服务需要一个"已知需要装、还没轮到"的中间态）——本 spec 范围内
`reconcileOne()` 是逐个同步处理，不存在排队，所以这个取值目前不产生。
枚举值先声明、状态机暂不生成，是为了新增取值时不需要再做一次列的
`ALTER`（`varchar(20)` 已经能容纳这个取值），这是比"用到再加"更低
成本的选择，且不影响任何现有断言（没有代码会断言"`installStatus`
永远不等于 `pending`"）。

### 数据库迁移：`service_registry_install.sql`

沿用 `service_registry_manifest.sql`/`service_registry_trust_model.sql`
/`service_registry_parent_key.sql` 的既有模式——本仓库 MySQL 生产/e2e
环境的 `synchronize` 固定为 `false`（`shared/config/e2e.yml`/`prod.yml`
的 `synchronize: ${DB_SYNCHRONIZE:false}`），新增列**不能**依赖 TypeORM
`synchronize: true` 自动建列，必须提供一份手写 `ALTER TABLE` 迁移文件，
与 entity 定义的新增列一一对应：

```sql
-- packages/optimus-api/db/service_registry_install.sql
-- Observed_Install_State 五列。执行方式(dev):
-- docker exec -i morphixai-cms-db-1 mysql -uroot -p*** optimus --default-character-set=utf8mb4 < 本文件
-- 本库 MySQL 版本不支持 ADD COLUMN IF NOT EXISTS 语法,重复执行前先自行确认列是否已存在
ALTER TABLE `op_sys_service_registry`
  ADD COLUMN `install_status` varchar(20) NOT NULL DEFAULT 'not_declared'
    COMMENT '安装状态:not_declared/pending/in_progress/installed/failed' AFTER `manifest_pending_at`,
  ADD COLUMN `install_fingerprint` varchar(64) DEFAULT NULL
    COMMENT 'Desired_Install_State 窄指纹,只对 declared.install 计算' AFTER `install_status`,
  ADD COLUMN `installed_at` datetime DEFAULT NULL COMMENT '上次安装成功的时间' AFTER `install_fingerprint`,
  ADD COLUMN `install_failed_at` datetime DEFAULT NULL COMMENT '上次安装失败的时间' AFTER `installed_at`,
  ADD COLUMN `install_error` varchar(500) DEFAULT NULL COMMENT '最近一次安装失败原因(成功时清空)' AFTER `install_failed_at`;
```

SQLite/内存测试场景（`synchronize: true`，见 `category.sqlite-integration.spec.ts`
等既有属性测试的建库方式）不需要这份 `.sql` 文件——entity 定义的新增
`@Column` 会被 `synchronize: true` 自动建出对应列，这与现有
`manifestPending`/`trustLevel` 等历史新增列在测试环境下的处理方式
完全一致（这些列同样各自有一份 `db/*.sql` 供 MySQL 用，同时被
entity 定义覆盖供 SQLite 属性测试用，两条路径不冲突、不重复维护
同一份"新增列"逻辑，只是维护两份不同格式的声明：SQL 给生产 MySQL，
entity `@Column` 给测试用 SQLite `synchronize`）。

### `embedPath` → `embedUrl` 的拼接关系（协议扩展需要处理的真实细节）

`SELF_DECLARED_FIELDS` 里的字段名是 `embedPath`（manifest 协议侧），
`ServiceRegistryEntity` 落库的列是 `embedUrl`（治理侧，完整 URL）。
两者不是同名列的直通关系，而是**平台负责拼接**：`embedUrl = baseUrl
+ embedPath`。以 `partner-service` 的现状种子数据为证——
`base_url = 'http://localhost:8089'`，`optimus-manifest.json` 声明
`"embedPath": "/admin/"`，落库的 `embed_url = 'http://localhost:8089/admin/'`。

现状 `ServiceManifestService.fetchOne()` 的 `effective` 字段合并逻辑
（`REVIEW_FIELDS` 循环之后那段 `for...of pendingFields`）**没有**对
`embedPath` 做拼接——当前落库的 `row.manifest` 直接存的是
`incoming`（即 `declared`），`incoming.embedPath` 会被原样塞进
`manifest` 列的 JSON 里，但 `entity.embedUrl` 列本身**不会**被这次
拉取更新（`fetchOne()` 现状的 `repo.update()` 调用里没有
`embedUrl` 字段，只有 `menuTitle`/`menuIcon` 两个例外字段会被直接
写回治理列）。这意味着**现状 `embedUrl` 列完全依赖人工登记时手填的
完整 URL，`embedPath` 声明目前只是被展示，从未真正驱动 `embedUrl`
自动更新**——这是一个在本 spec 调研中发现的既有行为缺口，不是本 spec
引入的新问题。

**本设计的处理方式**：不在本 spec 范围内修复这条"`embedPath` 从未
驱动 `embedUrl`"的既有缺口（这属于 manifest 协议 v1 已经存在的
行为，`REVIEW_FIELDS` 目前也没有把 `embedPath`/`embedUrl` 的联动
纳入裁决范围，扩大这个范围超出本 spec"manifest 扩展 install 声明"
的既有边界）。但 Discovery_Anchor（决策 6）新增的 `registerDiscoveryAnchor()`
必须明确：不接受 `embedUrl` 作为输入（Discovery_Anchor 只有
`key`+`baseUrl`），且新登记服务在第一次 manifest 拉取到 `entryType:
"embed"` 声明之前，`embedUrl` 保持 `null`——这与现状"字段不落地
直到管理员批准"的原则一致（`entryType`/`embedUrl` 都属于需要人工
后续处理的字段，Discovery_Anchor 不代为拼接）。若未来需要把
`embedPath` 到 `embedUrl` 的拼接纳入自动生效范围，需要独立评估
是否要把 `embedUrl` 的推导（`baseUrl + embedPath`）也加入
`REVIEW_FIELDS` 的裁决范围或 effective 字段合并逻辑——本 spec 明确
标注这一点供后续追踪，不在本次范围内实施。

## Error Handling

| 场景 | 现状/无对应 | 处理策略 |
| --- | --- | --- |
| `install` 字段形状错误（`required` 非布尔值等） | 无 | `shapeOfInstall()` 返回错误原因，`parseV1()` 整体 `ok:false`，`fetchOne()` 走既有 `reject()` 分支（`manifestFailedAt`/`manifestError`，留 `applied:false` 历史），不产生 Desired_Install_State |
| 安装调用超时/网络不可达 | 无 | `callInstallEndpoint()` 捕获异常，`reconcileOne()` 落 `installStatus=failed`，`installFingerprint`/`installedAt` 保留旧值不清空 |
| 安装调用返回非 2xx | 无 | 同上，`installError` 记录 `HTTP {status}` |
| 60 秒节拍内同一服务被并发触发两次（理论窗口，如手动同步接入与定时节拍重叠） | 无 | `installStatus=in_progress` 是唯一的并发保护——`reconcileOne()` 内先落 `in_progress` 再发请求；两次几乎同时的调用之间存在一个理论竞态窗口（都读到旧的非 `in_progress` 状态），本设计不引入额外的行级锁/`SELECT ... FOR UPDATE`，接受这个极小概率的重复调用（子应用侧的幂等实现，Requirement 4.2，正是为了兜住这类重复调用不产生副作用——这条错误处理策略的正确性建立在协议对子应用的这条硬约束之上） |
| Discovery_Anchor 提交的 `key` 命中 `Builtin_Core_Service` | 无 | `upsert()` 内部的拦截判断（决策 5）同样覆盖 `registerDiscoveryAnchor()`（因为它内部调用 `upsert()`），直接 `BadRequestException` |
| Builtin_Subapp 配置声明的 `baseUrl` 环境变量缺失 | 无 | `builtin-subapps.config.ts` 提供 `localhost` 开发默认值（与现有种子数据默认端口一致），生产环境依赖运维正确配置对应环境变量；缺失不会导致启动失败，只会让该服务的 `baseUrl` 指向一个开发默认地址，后续 manifest 拉取/安装调用会因为连不上而记录 `manifestError`/`installError`，这与现状任何服务 `baseUrl` 配错的表现一致，不是本 spec 新引入的失败模式 |
| onboard 阶段 best-effort 触发失败 | 无 | 独立 try/catch 包裹（决策 8），只 `logger.warn`，不重新抛出，不影响 `initializeSystem()` 的 commit 结果；失败原因写入对应服务行的 `manifestError`/`installError`（复用现有字段，不新增专属于 onboard 场景的错误字段） |
| `rows()` 合并视图中配置声明与数据库行 `id` 冲突（配置伪 entity 用 `id=-1`） | 无 | `id=-1` 是一个显式越界值（数据库自增列不会产生负数 id），消费方如果按 `id` 排序或去重需要注意；现状消费方（`toEntry()`）从不透出 `id` 字段，四个只读消费方法（`listToolProviders`/`listZoneRoutes`/`listApiRoutes`/`listEmbedEntries`）也不依赖 `id` 做任何判断，唯一使用 `id` 排序的是 `rows()` 自身的 `ORDER BY sortOrder, id`，`rows()` 改造后的排序逻辑已经改为在内存里对合并后的数组重新排序，不依赖数据库层 `ORDER BY` |

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

本 feature 的核心逻辑（`install` 字段解析、指纹计算、reconcile 判断
函数、内置服务合并视图、拦截判断、自动登记的存在性判断）都是纯粹依赖
输入状态（manifest 内容、服务行当前字段、配置声明列表）产生确定性
输出的逻辑，输入空间（`install` 声明的取值组合、`installStatus`/
`installFingerprint` 的历史状态组合、`key` 是否命中内置列表）足够大，
适合属性测试覆盖。安装端点的真实网络调用（`callInstallEndpoint()`
内部的 `fetch()`）与 onboard 阶段的真实事务/best-effort 时序控制
依赖外部服务是否启动，不因"输入"变化而变化，用集成测试（mock
`fetch`/`SetupService` 端到端）覆盖，不纳入属性测试范围。

以下性质在 prework 分析基础上做了合并：Requirement 2.2/3.2/3.3 的
三条判断分支合并为一个统一的判断表性质（Property 3）；Requirement
6.1 是 6.2 在"数据库无该 key"这一输入子集下的推论，合并进 Property 5；
Requirement 6.4 同理合并进 Property 5，不再单列；Requirement 7.1/7.2
是同一登记动作的两个分支，合并为 Property 7。

### Property 1: install 声明被正确识别并落入 declared

*For any* 合法的 `install` 声明对象（`{required: boolean}` 或
`{required: boolean, version: number}`）嵌入一份其余字段合法的
manifest 原始输入，`parseManifest()` 返回的 `declared.install`
应与输入的 `install` 对象深度相等，且返回 `ok: true`。

**Validates: Requirements 1.1**

### Property 2: Desired_Install_State 判等只看 required，不看 version

*For any* 两个 `install` 声明 `a = {required: r, version: v1}` 与
`b = {required: r, version: v2}`（`r` 相同，`v1 !== v2`，或其中一个
省略 `version`），`installFingerprint(declaredWith(a))` 与
`installFingerprint(declaredWith(b))` 相等；反之，*for any* `r1 !== r2`，
`installFingerprint(declaredWith({required: r1}))` 与
`installFingerprint(declaredWith({required: r2}))` 不相等（其中一个
为 `null`，因为 `required: false` 与未声明都映射到 `null`）。

**Validates: Requirements 1.2**

### Property 3: Reconciler 触发判断是 (指纹是否相等, installStatus) 的纯函数

*For any* 服务行的 `installFingerprint`（任意字符串或 `null`）、
`installStatus`（五个取值之一）与 desired install 声明（产生任意
`desiredFp`，包含 `null` 即未声明/`required:false` 的情况），
`reconcileOne()` 的行为满足以下判断表，且不产生表中未列出的调用：
- `desiredFp === null` → 不发起网络调用，`installStatus` 归位为
  `not_declared`（若已经是该状态则不产生写入）
- `desiredFp !== null AND installStatus === "in_progress"` → 不发起
  网络调用，状态不变
- `desiredFp !== null AND installStatus !== "in_progress" AND desiredFp === installFingerprint` →
  不发起网络调用，状态不变
- `desiredFp !== null AND installStatus !== "in_progress" AND desiredFp !== installFingerprint` →
  发起且仅发起一次网络调用（`POST .well-known/optimus-install`）

**Validates: Requirements 2.2, 3.2, 3.3**

### Property 4: 安装失败保留上一次成功状态，只更新失败相关字段

*For any* 服务行处于"曾经成功安装过"的状态（`installFingerprint = F`，
`installedAt = T`，均非空），触发一次因指纹变化而发起、且安装调用失败
（`callInstallEndpoint()` 返回 `{ok: false, error: E}`，`E` 为任意
非空字符串）的 `reconcileOne()` 调用之后：更新后行的
`installFingerprint` 仍等于 `F`，`installedAt` 仍等于 `T`，
`installStatus` 等于 `"failed"`，`installFailedAt` 是一个新的时间值，
`installError` 等于 `E`。

**Validates: Requirements 2.3**

### Property 5: 安装成功后状态机正确置位

*For any* 触发了网络调用且调用成功（`callInstallEndpoint()` 返回
`{ok: true}`）的 `reconcileOne()` 调用，*for any* 触发前的
`installFingerprint`/`installedAt`/`installFailedAt`/`installError`
取值（包含全部为初始值的情况），调用之后：`installStatus === "installed"`，
`installFingerprint` 等于本次的 `desiredFp`，`installedAt` 是一个新的
时间值，`installFailedAt === null`，`installError === null`。

**Validates: Requirements 2.4**

### Property 6: HTTP 状态码分类只看 2xx 范围

*For any* HTTP 状态码（100-599 范围内的任意整数），`callInstallEndpoint()`
对该状态码的响应分类为成功当且仅当该状态码在 `[200, 300)` 区间内。

**Validates: Requirements 4.3**

### Property 7: fetchAll 拉取范围与 entryType 无关，只取决于 enabled 与是否拉取过 manifest

*For any* 服务行集合（`entryType` 覆盖 `none`/`embed`/`zone` 的任意
组合，`enabled` 与 `manifestFetchedAt`（`null` 或非空）任意组合），
`fetchAll()` 实际发起拉取的服务子集，恰好等于满足
`enabled === true AND (entryType IN ("embed", "zone") OR manifestFetchedAt === null)`
的子集，不多不少。

**Validates: Requirements 3.1, 5.5**

### Property 8: Builtin_Core_Service 配置声明在合并视图中始终优先于同 key 数据库行

*For any* `Builtin_Core_Service` 配置声明列表（固定四项）与*任意*
数据库行集合（可能包含与配置声明同 key、字段值任意不同的行；可能
完全不包含任何配置声明的 key；可能包含配置声明之外的其它 key），
`rows()` 合并后的结果满足：(a) 每个配置声明的 `key` 在结果中出现且
其字段值等于配置声明的值，与数据库中是否存在同 key 行、该行字段值
是什么无关；(b) 数据库中不与任何配置声明同 key 的行原样出现在结果中；
(c) 结果中每个 `key` 只出现一次。

**Validates: Requirements 6.1, 6.2, 6.4**

### Property 9: upsert/remove 对命中 Builtin_Core_Service 的 key 一律拒绝且不产生写入

*For any* 字符串 `key`：若 `key` 命中 `Builtin_Core_Service` 配置声明
列表（四个固定值之一），*for any* 传入的 `entry` 内容（任意合法或
不合法的 `ServiceEntry`），调用 `upsert(key, entry, by)` 或
`remove(key, by)` 都抛出 `BadRequestException`，且数据库中不产生任何
新增/更新/删除；若 `key` 不命中该列表，则不受此拦截影响（结果由现有
校验逻辑决定）。

**Validates: Requirements 6.3**

### Property 10: Builtin_Subapp 自动登记对已存在行只读不写，对不存在行插入初始状态

*For any* `Builtin_Subapp` 配置声明列表（固定两项）与*任意*"数据库
当前已存在哪些 key"的集合，调用 `ensureBuiltinSubappsRegistered()`
之后：(a) 对配置声明中 `key` 已存在于数据库的项，该行更新前后的全部
字段值（含 `manifest*`/`install*` 观测字段）完全相同；(b) 对配置声明
中 `key` 不存在于数据库的项，数据库中新增一行，`enabled = true`，
`entryType = "none"`，且全部 `manifest*`/`install*` 观测字段为初始
空值；(c) 数据库中原本存在、且不属于配置声明列表的行不受影响。

**Validates: Requirements 7.1, 7.2**

### Property 11: manifest/install 处理流程的行为不依赖 key 是否命中 Builtin_Subapp 配置

*For any* 两个服务行 `a`、`b`，若它们除 `key` 之外的全部字段
（`entryType`、`manifestFetchedAt`、`installStatus`、`installFingerprint`、
`manifest` 内容等）完全相同，仅 `key` 不同且恰好一个命中
`Builtin_Subapp` 配置声明列表、另一个不命中，那么 `fetchAll()` 的
查询谓词判断结果、`reconcileOne()` 的触发判断结果（Property 3 的
判断表输出）对 `a`、`b` 完全相同。

**Validates: Requirements 7.3**

### Property 12: onboard 阶段 best-effort 触发失败不影响 initializeSystem 的返回结果

*For any* best-effort 触发阶段（对每个已自动登记的 `Builtin_Subapp`
执行同步拉取+安装判断）中任意子集的调用抛出任意异常（模拟网络不可达/
超时/非预期错误），`SetupService.initializeSystem()` 在事务已提交
（种子数据写入与管理员账号创建均已成功）的前提下，最终都正常返回
（不抛出异常、不触发事务回滚），且返回结果中每个 `Builtin_Subapp`
对应的处理结果摘要，抛出异常的那些标记为失败、其余标记为成功。

**Validates: Requirements 8.1, 8.2, 8.3**

## Testing Strategy

### 单元测试（覆盖边界情况与具体场景，不追求输入空间穷举）

- `install` 字段畸形输入：`required` 为字符串/数字/`null`/对象/数组，
  `version` 为字符串/对象/数组，逐一验证 `parseManifest()` 返回
  `ok:false` 且 `reason` 包含具体字段名（Requirement 1.4）
- `install` 缺失 或 `{required: false}`：验证 `installFingerprint()`
  返回 `null`，`reconcileOne()` 不发起 `fetch()` 调用（用 mock 断言
  调用次数为 0），且 `installStatus` 归位为 `not_declared`
  （Requirement 1.3）
- 触发安装调用时的固定路径与 method：mock `fetch`，断言调用的 URL
  为 `${baseUrl}/.well-known/optimus-install`（含 `baseUrl` 有无尾部
  斜杠两种情况）、`method: "POST"`、且 headers 中不包含
  `Authorization`/任意签名相关字段（Requirement 3.4, 4.1）
- 安装失败不做指数退避/重试：mock 一次失败的 `fetch`，验证
  `reconcileOne()` 只发起一次调用后立即返回，不产生第二次调用、
  不产生任何延时等待（Requirement 3.5）
- `builtin-services.config.ts` 四项固定配置的字段完整性：验证四个
  `key` 精确等于 `["optimus-api", "agent-service", "optimus-ui",
  "optimus-next"]`，`isBuiltinCoreServiceKey()` 对这四个值返回
  `true`，对任意其它字符串返回 `false`
- Discovery_Anchor 只需两个字段：调用
  `registerDiscoveryAnchor(key, baseUrl, by)` 不传 `name`/`trustLevel`/
  `grants`，验证落库结果 `trustLevel === "third-party"`，
  `grants` 为空数组，`enabled === true`（Requirement 5.1）
- Discovery_Anchor 提交后的组合响应：mock `fetchOne`/`reconcileOne`
  的返回值，验证 `POST /system/services/discover` 的响应体同时包含
  `manifest` 与 `install` 两个字段（Requirement 5.4）
- 新服务首次拉取声明 `entryType: "embed"` 时进入待裁决而非直接生效：
  复用现有 `REVIEW_FIELDS` 机制的既有测试模式，验证新登记（此前
  `entryType` 默认 `"none"`）的服务首次 `fetchOne()` 后 `entryType`
  落地值仍是 `"none"`，`manifestPending` 非空（Requirement 5.3）
- 空数据库场景下 `listToolProviders()` 仍返回四个内置服务：
  `op_sys_service_registry` 表为空时调用 `rows()`/`listToolProviders()`，
  验证返回结果包含四个 `Builtin_Core_Service` 的 `toolsPath` 声明
  （目前只有 `optimus-api` 声明了 `toolsPath`，验证该项存在）
  （Requirement 6.4 的具体回归锚点）
- onboard 阶段触发时机：mock `SetupService.initializeSystem()` 内部
  依赖，验证 best-effort 触发发生在 `commitTransaction()` 之后、
  且发生在种子数据写入步骤失败时**不会**触发（提前在种子步骤注入
  失败，断言 `Builtin_Subapp` 相关方法调用次数为 0）（Requirement 8.1）
- onboard 阶段响应体结构：验证 `initializeSystem()` 返回结果里
  `builtinSubapps` 数组长度等于配置声明数量，每项包含
  `key`/`status`（成功/失败/待重试三态之一）（Requirement 8.3）

### 属性测试

十二条 Correctness Properties 对应以下属性测试文件，使用
`fast-check`（复用 `onboarding-seed-abstraction`/`database-config`/
`cache-contract` 已采用的属性测试库和 100 次迭代最低标准），纯逻辑
性质（Property 1/2/3/4/5/6/8/9/11）不依赖数据库连接，用内存对象/
mock repository 验证；涉及数据库存在性判断的性质（Property 7/10）
使用内存 SQLite（`synchronize: true`，同现有属性测试的建库方式）；
Property 12 涉及事务时序，用 mock `QueryRunner`/`ServiceRegistryService`
验证调用顺序与异常隔离，不需要真实数据库连接：

```ts
// manifest-install-declaration.property.spec.ts
// Feature: subapp-lifecycle-protocol, Property 1: install 声明被正确识别并落入 declared
test("install 声明被正确识别并落入 declared", () => {
    fc.assert(
        fc.property(
            fc.record({ required: fc.boolean(), version: fc.option(fc.integer(), { nil: undefined }) }),
            (install) => {
                const raw = { manifestVersion: 1, name: "x", install };
                const result = parseManifest(raw);
                expect(result.ok).toBe(true);
                if (result.ok) expect(result.manifest.declared.install).toEqual(install);
            },
        ),
        { numRuns: 100 },
    );
});

// Feature: subapp-lifecycle-protocol, Property 2: Desired_Install_State 判等只看 required，不看 version
test("install 指纹判等忽略 version", () => {
    fc.assert(
        fc.property(fc.boolean(), fc.integer(), fc.integer(), (required, v1, v2) => {
            const fpA = installFingerprint({ install: { required, version: v1 } });
            const fpB = installFingerprint({ install: { required, version: v2 } });
            expect(fpA).toEqual(fpB);
        }),
        { numRuns: 100 },
    );
});

// Feature: subapp-lifecycle-protocol, Property 3: Reconciler 触发判断是 (指纹是否相等, installStatus) 的纯函数
test("reconcileOne 的触发判断严格遵循判断表", () => {
    fc.assert(
        fc.asyncProperty(
            fc.constantFrom<InstallStatus>("not_declared", "pending", "in_progress", "installed", "failed"),
            fc.boolean(),           // desired 是否声明 required:true
            fc.option(fc.string(), { nil: null }), // 当前 installFingerprint
            async (installStatus, desiredRequired, installFingerprint) => {
                const row = makeRow({ installStatus, installFingerprint,
                    manifest: desiredRequired ? { install: { required: true } } : null });
                const fetchSpy = mockFetch({ ok: true });
                await reconciler.reconcileOne(row);
                const desiredFp = desiredRequired ? FIXED_REQUIRED_TRUE_FP : null;
                const shouldTrigger = desiredFp !== null && installStatus !== "in_progress" && desiredFp !== installFingerprint;
                expect(fetchSpy.mock.calls.length).toBe(shouldTrigger ? 1 : 0);
            },
        ),
        { numRuns: 100 },
    );
});

// Feature: subapp-lifecycle-protocol, Property 4: 安装失败保留上一次成功状态
test("安装失败不清空上一次成功的 installFingerprint/installedAt", () => {
    fc.assert(
        fc.asyncProperty(fc.string({ minLength: 1 }), fc.date(), fc.string({ minLength: 1 }), async (fp, installedAt, errorMsg) => {
            const row = makeRow({ installStatus: "installed", installFingerprint: fp, installedAt,
                manifest: { install: { required: true, version: 2 } } }); // version 变化触发但不影响判等
            mockFetch({ ok: false, status: 500 });
            const updated = await reconcileAndReturnUpdatedRow(reconciler, row);
            expect(updated.installFingerprint).toBe(fp);
            expect(updated.installedAt).toEqual(installedAt);
            expect(updated.installStatus).toBe("failed");
            expect(updated.installError).toBeTruthy();
        }),
        { numRuns: 100 },
    );
});

// Feature: subapp-lifecycle-protocol, Property 8: Builtin_Core_Service 配置声明始终优先
test("配置声明的 Builtin_Core_Service 在合并视图中优先于同 key 数据库行", () => {
    fc.assert(
        fc.property(fc.array(arbitraryServiceRegistryRow(), { maxLength: 20 }), (dbRows) => {
            const merged = mergeRows(dbRows, builtinCoreServices());
            for (const cfg of builtinCoreServices()) {
                const found = merged.find((r) => r.key === cfg.key);
                expect(found?.baseUrl).toBe(cfg.baseUrl);
            }
            const keys = merged.map((r) => r.key);
            expect(new Set(keys).size).toBe(keys.length); // 无重复 key
        }),
        { numRuns: 100 },
    );
});

// Feature: subapp-lifecycle-protocol, Property 9: upsert/remove 拦截内置 key
test("upsert/remove 对 Builtin_Core_Service 的 key 一律拒绝", () => {
    fc.assert(
        fc.asyncProperty(fc.constantFrom(...builtinCoreServices().map((s) => s.key)), arbitraryServiceEntry(), async (key, entry) => {
            await expect(registry.upsert(key, entry, "tester")).rejects.toThrow(BadRequestException);
            await expect(registry.remove(key, "tester")).rejects.toThrow(BadRequestException);
        }),
        { numRuns: 100 },
    );
});

// Feature: subapp-lifecycle-protocol, Property 10: Builtin_Subapp 自动登记对已存在行只读不写
test("自动登记对已存在行不覆盖观测状态,对不存在行插入初始状态", async () => {
    await fc.assert(
        fc.asyncProperty(fc.subarray(builtinSubapps().map((s) => s.key)), async (preExistingKeys) => {
            await resetInMemoryDb();
            for (const key of preExistingKeys) {
                await seedRowWithObservedState(key, { installStatus: "installed", installFingerprint: "abc" });
            }
            await registryService.ensureBuiltinSubappsRegistered();
            for (const key of preExistingKeys) {
                const row = await findRow(key);
                expect(row.installStatus).toBe("installed"); // 未被覆盖
                expect(row.installFingerprint).toBe("abc");
            }
            for (const cfg of builtinSubapps().filter((s) => !preExistingKeys.includes(s.key))) {
                const row = await findRow(cfg.key);
                expect(row).toBeTruthy();
                expect(row.installStatus).toBe("not_declared");
            }
        }),
        { numRuns: 100 },
    );
});
```

### 集成测试（非属性测试范围，1-3 个代表性场景）

- Discovery_Anchor 端到端：mock 一个暴露合法 `optimus-manifest.json`
  与 `optimus-install` 端点的 HTTP 服务，验证
  `POST /system/services/discover` 一次调用后该服务的
  `manifestFetchedAt`/`installStatus` 均已就位，不需要等待 60 秒
  节拍（Requirement 5.2）
- onboard 阶段真实调用链：完整 `AppModule`（同现有
  `setup.sqlite-integration.spec.ts` 模式），验证
  `POST /api/setup/initialize` 成功后响应体包含 `builtinSubapps`
  处理摘要，且其中一个 `Builtin_Subapp` 的 `baseUrl` 指向一个未启动
  的端口时，整个请求仍返回 200（Requirement 8.1, 8.2）
- 60 秒节拍协同：mock `@Interval` 的触发（直接调用
  `fetchAll()`），验证一次 `fetchOne()` 返回 `applied` 后，同一轮内
  `reconcileOne()` 确实被调用且拿到的是拉取后的最新 `manifest`
  （不是拉取前的旧值），对应决策 3 的协作时序设计
