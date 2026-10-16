# Implementation Plan: subapp-lifecycle-protocol

## Overview

按 design.md 的 8 个决策落地三条主线：manifest 协议扩展 `install` 声明
（决策 1-2）、`ServiceInstallReconcilerService` 协作调用（决策 3）、以及
服务注册表内置/非内置分离（决策 4-8）。任务顺序遵循真实依赖关系：数据列
先行 → 纯函数解析层 → reconciler → manifest 协作改造 → 配置分离两条并行
支线 → Discovery_Anchor → onboard 集成。每个实现任务后紧跟对应的
Correctness Properties 属性测试子任务（design.md 共 12 条），集成测试
（design.md Testing Strategy 的 3 个场景）作为最后一组任务。

## Tasks

- [x] 1. 新增 `ServiceRegistryEntity` 的 Observed_Install_State 五列与迁移文件
  - 修改 `packages/optimus-api/src/system/service-ops/service-registry.entity.ts`：
    新增 `installStatus`（`varchar(20)`，默认 `not_declared`）、
    `installFingerprint`（`varchar(64)`，可空）、`installedAt`（`datetime`，
    可空）、`installFailedAt`（`datetime`，可空）、`installError`
    （`varchar(500)`，可空）五个 `@Column`，与现有 `manifest*` 字段组物理
    分列（design.md Data Models 一节的字段定义与注释）
  - 新增 `packages/optimus-api/db/service_registry_install.sql`：沿用
    `service_registry_manifest.sql`/`service_registry_trust_model.sql` 的
    `ALTER TABLE` 模式，五条 `ADD COLUMN` 语句，`AFTER manifest_pending_at`
    起顺序追加，均带中文 `COMMENT`
  - 确认 SQLite 属性测试建库路径（`synchronize: true`）无需额外处理——
    entity 的新增 `@Column` 会被自动建出对应列
  - _Requirements: 2.1_

- [x] 2. 扩展 `manifest.parser.ts`：`install` 自声明字段与形状校验
  - 修改 `packages/optimus-api/src/system/service-ops/manifest/manifest.parser.ts`：
    - `SELF_DECLARED_FIELDS` 数组新增 `"install"` 一项
    - 新增 `shapeOfInstall(v: unknown): string | null` 纯函数，校验
      `required` 必须是布尔值、可选的 `version` 必须是数字，否则返回
      对应错误原因字符串
    - `parseV1()` 内 `shapeOfPermissions()` 校验之后追加对
      `declared.install`（非 `undefined` 时）调用 `shapeOfInstall()`，
      有错误则整体 `return { ok: false, reason: err }`（复用 reject 分支，
      不引入新的裁决态，决策 2）
  - _Requirements: 1.1, 1.4_

- [x]* 2.1 为 Property 1 编写属性测试
  - 新增/追加到
    `packages/optimus-api/src/system/service-ops/manifest/__tests__/manifest.parser.spec.ts`
    （或新建 `manifest-install-declaration.property.spec.ts` 于同目录）：
    使用 `fast-check` 生成任意合法 `install` 声明对象嵌入合法 manifest
    原始输入，断言 `parseManifest()` 返回 `ok: true` 且
    `declared.install` 与输入深度相等
  - **Property 1: install 声明被正确识别并落入 declared**
  - **Validates: Requirements 1.1**

- [x]* 2.2 为 install 形状校验编写单元测试
  - 覆盖 `required` 为字符串/数字/`null`/对象/数组、`version` 为字符串/
    对象/数组等畸形输入，逐一验证 `parseManifest()` 返回 `ok:false` 且
    `reason` 包含具体字段名（design.md Testing Strategy 单元测试第一条）
  - _Requirements: 1.4_

- [x] 3. 新增 `installFingerprint()` 窄指纹函数
  - 修改 `packages/optimus-api/src/system/service-ops/manifest/manifest.parser.ts`：
    新增导出函数 `installFingerprint(declared: Record<string, unknown>): string | null`，
    仅当 `declared.install?.required === true` 时返回
    `sha256(JSON.stringify({required: true}))` 的哈希，`version` 不参与
    指纹计算；未声明或 `required !== true` 时返回 `null`
  - _Requirements: 1.2, 1.3_

- [x]* 3.1 为 Property 2 编写属性测试
  - 新建
    `packages/optimus-api/src/system/service-ops/manifest/__tests__/manifest-install-fingerprint.property.spec.ts`：
    生成两组仅 `version` 不同（`required` 相同）的 `install` 声明，断言
    `installFingerprint()` 结果相等；生成 `required` 不同的两组，断言
    结果不相等
  - **Property 2: Desired_Install_State 判等只看 required，不看 version**
  - **Validates: Requirements 1.2**

- [x] 4. 新增 `ServiceInstallReconcilerService`
  - 新增 `packages/optimus-api/src/system/service-ops/service-install-reconciler.service.ts`：
    - 导出类型 `InstallStatus`、`ReconcileOutcome`
    - `reconcileOne(row: ServiceRegistryEntity): Promise<ReconcileOutcome>`：
      按 design.md 决策 3 的判断表实现——`desiredFp === null` 时归位
      `not_declared`（幂等，已是该状态则不写）；`installStatus ===
      "in_progress"` 时跳过；指纹相等时跳过；指纹不等时先落
      `in_progress` 再调用 `callInstallEndpoint()`，成功置
      `installed`/更新指纹与 `installedAt`/清空失败字段，失败置
      `failed`/记录 `installFailedAt`/`installError`，保留旧
      `installFingerprint`/`installedAt`
    - 私有方法 `callInstallEndpoint(baseUrl: string)`：`POST` 固定路径
      `.well-known/optimus-install`，`3000ms` 超时用 `AbortController`，
      不带任何凭据头，2xx 判定成功，其余（含超时/网络异常）判定失败并
      记录原因，不做指数退避/重试
  - 在 `packages/optimus-api/src/system/service-ops/service-ops.module.ts`
    的 `providers` 注册该新 service
  - _Requirements: 2.2, 2.3, 2.4, 3.1, 3.2, 3.3, 3.4, 3.5, 4.1, 4.2, 4.3_

- [x]* 4.1 为 Property 3 编写属性测试
  - 新增
    `packages/optimus-api/src/system/service-ops/__tests__/service-install-reconciler.property.spec.ts`：
    生成 `installStatus`（五取值任意）、desired 是否声明
    `required:true`、当前 `installFingerprint`（任意字符串或 `null`）
    的组合，mock `fetch`，断言触发与否严格符合判断表（`desiredFp ===
    null` → 不触发；`in_progress` → 不触发；指纹相等 → 不触发；否则
    → 触发且仅触发一次）
  - **Property 3: Reconciler 触发判断是 (指纹是否相等, installStatus) 的纯函数**
  - **Validates: Requirements 2.2, 3.2, 3.3**

- [x]* 4.2 为 Property 4 编写属性测试
  - 追加到 `service-install-reconciler.property.spec.ts`：生成任意非空
    `installFingerprint`/`installedAt`/失败原因字符串，mock `fetch`
    返回失败，断言更新后 `installFingerprint`/`installedAt` 保持不变，
    `installStatus === "failed"`，`installFailedAt` 为新时间值，
    `installError` 等于失败原因
  - **Property 4: 安装失败保留上一次成功状态，只更新失败相关字段**
  - **Validates: Requirements 2.3**

- [x]* 4.3 为 Property 5 编写属性测试
  - 追加到 `service-install-reconciler.property.spec.ts`：生成触发前
    `installFingerprint`/`installedAt`/`installFailedAt`/`installError`
    的任意组合（含全初始值），mock `fetch` 返回成功，断言调用后
    `installStatus === "installed"`，`installFingerprint` 等于本次
    `desiredFp`，`installedAt` 为新时间值，`installFailedAt`/
    `installError` 均为 `null`
  - **Property 5: 安装成功后状态机正确置位**
  - **Validates: Requirements 2.4**

- [x]* 4.4 为 Property 6 编写属性测试
  - 追加到 `service-install-reconciler.property.spec.ts`：生成
    100-599 范围内任意整数状态码，mock `fetch` 返回该状态码，断言
    `callInstallEndpoint()` 分类为成功当且仅当状态码落在
    `[200, 300)` 区间
  - **Property 6: HTTP 状态码分类只看 2xx 范围**
  - **Validates: Requirements 4.3**

- [x]* 4.5 为安装调用的固定路径/method/无凭据头编写单元测试
  - mock `fetch`，断言调用 URL 为 `${baseUrl}/.well-known/optimus-install`
    （覆盖 `baseUrl` 有无尾部斜杠两种情况）、`method: "POST"`，headers
    不含 `Authorization`/签名相关字段；再验证一次失败调用后不产生第二次
    调用、不产生延时重试（design.md Testing Strategy 单元测试第三、四条）
  - _Requirements: 3.4, 3.5, 4.1_

- [x] 5. 改造 `ServiceManifestService`：协作调用 reconciler + 扩展拉取范围
  - 修改 `packages/optimus-api/src/system/service-ops/manifest/service-manifest.service.ts`：
    - 构造函数注入 `ServiceInstallReconcilerService`
    - `fetchAll()` 内 `rows.map()` 的 `try` 块中，`fetchOne(row)` 成功
      （`kind === "applied"`）或未变化（`kind === "unchanged"`）之后
      调用 `reconciler.reconcileOne(fresh)`；`applied` 分支需重新
      `findOne()` 取最新落库的 `row`，`unchanged` 分支直接用旧 `row`
      （design.md 对应说明：避免用拉取前的旧 `manifest` 算出滞后一拍
      的指纹）；异常同样被现有 `try/catch` 吞掉，不掀翻整轮拉取
    - `fetchAll()` 的查询条件由现状 `where: {enabled, entryType: In(...)}`
      改为 `QueryBuilder`：`enabled = true AND (entryType IN
      (embed, zone) OR manifestFetchedAt IS NULL)`（`Brackets` 组合
      OR 条件）
  - _Requirements: 3.1, 5.5_

- [x]* 5.1 为 Property 7 编写属性测试
  - 新增
    `packages/optimus-api/src/system/service-ops/manifest/__tests__/service-manifest-fetch-scope.property.spec.ts`：
    使用内存 SQLite，生成任意 `entryType`（`none`/`embed`/`zone` 组合）、
    `enabled`、`manifestFetchedAt`（`null`/非空）组合的服务行集合，
    调用 `fetchAll()`（或抽出的查询谓词），断言实际被纳入拉取的子集
    恰好等于 `enabled === true AND (entryType IN (embed, zone) OR
    manifestFetchedAt === null)` 的子集
  - **Property 7: fetchAll 拉取范围与 entryType 无关，只取决于 enabled 与是否拉取过 manifest**
  - **Validates: Requirements 3.1, 5.5**

- [x] 6. Checkpoint - 确保 manifest/install 主线全部测试通过
  - Ensure all tests pass, ask the user if questions arise.

- [x] 7. 新增 `builtin-services.config.ts` 并改造 `ServiceRegistryService.rows()` 合并视图
  - 新增 `packages/optimus-api/src/system/service-ops/builtin-services.config.ts`：
    - `BuiltinCoreServiceConfig` 接口、`builtinCoreServices()` 函数返回
      四项固定配置（`optimus-api`/`agent-service`/`optimus-ui`/
      `optimus-next`），`baseUrl` 支持环境变量覆盖、`localhost` 开发默认值
    - `isBuiltinCoreServiceKey(key: string): boolean`（`Set.has()` 查找，
      零数据库往返）
    - `toBuiltinCoreServiceRow(cfg): ServiceRegistryEntity`：转换为
      `rows()` 合并视图需要的伪 entity 形状，`id: -1` 作为非数据库行
      标记，`grants` 复用 `service-trust.constants.ts` 的
      `DEFAULT_GRANTS_BY_TRUST_LEVEL["first-party"]`
  - 修改 `packages/optimus-api/src/system/service-ops/service-registry.service.ts`：
    `rows()` 改为先把数据库行按 `key` 填入 `Map`，再用配置声明的伪
    entity 覆盖同 key 项（后写覆盖先写），最后按 `sortOrder`/`id`
    在内存中重新排序输出
  - _Requirements: 6.1, 6.2, 6.4_

- [x]* 7.1 为 Property 8 编写属性测试
  - 新增
    `packages/optimus-api/src/system/service-ops/__tests__/builtin-services-merge.property.spec.ts`：
    生成任意数据库行集合（可能与配置声明同 key 且字段任意不同、可能
    完全不含配置声明的 key、可能含配置声明之外的其它 key），断言合并
    结果中：配置声明的四个 key 均出现且字段值等于配置声明值；数据库
    独有的 key 原样出现；结果中每个 key 只出现一次
  - **Property 8: Builtin_Core_Service 配置声明在合并视图中始终优先于同 key 数据库行**
  - **Validates: Requirements 6.1, 6.2, 6.4**

- [x]* 7.2 为空数据库场景下内置服务可见性编写单元测试
  - `op_sys_service_registry` 表为空时调用 `rows()`/`listToolProviders()`，
    断言返回结果包含四个 `Builtin_Core_Service`，且 `optimus-api` 项
    声明了 `toolsPath`（design.md Testing Strategy 单元测试对应
    Requirement 6.4 的回归锚点）
  - _Requirements: 6.4_

- [x] 8. `ServiceRegistryService.upsert()`/`remove()` 新增内置 key 拦截
  - 修改 `packages/optimus-api/src/system/service-ops/service-registry.service.ts`：
    `upsert(key, entry, by)` 与 `remove(key, by)` 方法体第一行调用
    `isBuiltinCoreServiceKey(key)`，命中则直接抛出 `BadRequestException`
    （明确错误信息："{key} 是平台内置核心服务，由配置声明管理，不支持
    通过接口修改/删除"），不进入 `validate()`/`assertGroupingValid()`
    等既有校验逻辑，也不产生任何数据库往返（决策 5）
  - _Requirements: 6.3_

- [x]* 8.1 为 Property 9 编写属性测试
  - 新增
    `packages/optimus-api/src/system/service-ops/__tests__/builtin-services-write-guard.property.spec.ts`：
    生成命中四个内置 key 之一的 `key` 与任意 `ServiceEntry` 内容，断言
    `upsert()`/`remove()` 均抛出 `BadRequestException` 且数据库无任何
    新增/更新/删除；对不命中的 key 不受此拦截影响
  - **Property 9: upsert/remove 对命中 Builtin_Core_Service 的 key 一律拒绝且不产生写入**
  - **Validates: Requirements 6.3**

- [x] 9. Checkpoint - 确保配置分离主线（Builtin_Core_Service）测试通过
  - Ensure all tests pass, ask the user if questions arise.

- [x] 10. 新增 `builtin-subapps.config.ts` 并实现 `ensureBuiltinSubappsRegistered()`
  - 新增 `packages/optimus-api/src/system/service-ops/builtin-subapps.config.ts`：
    `BuiltinSubappConfig` 接口、`builtinSubapps()` 函数返回两项固定配置
    （`partner-service`/`marketing-service`，`baseUrl` 支持环境变量
    覆盖）
  - 修改 `packages/optimus-api/src/system/service-ops/service-registry.service.ts`：
    - 新增 `async ensureBuiltinSubappsRegistered(): Promise<void>`：
      遍历 `builtinSubapps()`，`findOne({where:{key}})` 判断存在性，
      已存在则跳过（不覆盖 `manifest*`/`install*` 等观测字段），不存在
      则 `save()` 插入最小记录（`enabled: true`，`entryType: "none"`，
      `trustLevel: "first-party"`，`grants` 取
      `DEFAULT_GRANTS_BY_TRUST_LEVEL["first-party"]`），并 `emitSafe`
      一条 `service.registered` 审计事件
    - `class ServiceRegistryService implements OnApplicationBootstrap`：
      `onApplicationBootstrap()` 内调用
      `await this.ensureBuiltinSubappsRegistered()`
  - 确认 `service-ops.module.ts` 的 `providers` 数组中
    `ServiceRegistryService` 排在 `ServiceManifestService` 之前（决策 7
    对触发顺序的说明，模块声明顺序已满足则无需改动，仅需核对）
  - _Requirements: 7.1, 7.2_

- [x]* 10.1 为 Property 10 编写属性测试
  - 新增
    `packages/optimus-api/src/system/service-ops/__tests__/builtin-subapps-registration.property.spec.ts`：
    使用内存 SQLite，生成"数据库当前已存在哪些 key"的任意子集（取自
    两个固定 Builtin_Subapp key），预先为已存在项写入任意观测状态
    （如 `installStatus: "installed"`，`installFingerprint: "abc"`），
    调用 `ensureBuiltinSubappsRegistered()` 后断言：已存在项的全部
    字段（含观测字段）不变；不存在项被插入且
    `enabled/entryType/installStatus` 等为初始值；数据库中原本存在、
    不属于配置声明列表的行不受影响
  - **Property 10: Builtin_Subapp 自动登记对已存在行只读不写，对不存在行插入初始状态**
  - **Validates: Requirements 7.1, 7.2**

- [x] 11. 改造 `ServiceManifestService.onApplicationBootstrap()`：先登记再拉取
  - 修改 `packages/optimus-api/src/system/service-ops/manifest/service-manifest.service.ts`：
    构造函数注入 `ServiceRegistryService`；`onApplicationBootstrap()`
    改为先 `await this.registryService.ensureBuiltinSubappsRegistered()`
    （catch 后仅 `logger.warn`，不阻断后续），再执行现有的
    `void this.fetchAll().catch(...)` 首轮拉取——不依赖 Nest 触发多个
    `OnApplicationBootstrap` 实现的框架顺序（决策 7）
  - _Requirements: 7.1_

- [x]* 11.1 为 Property 11 编写属性测试
  - 新增
    `packages/optimus-api/src/system/service-ops/manifest/__tests__/builtin-subapp-parity.property.spec.ts`：
    生成两个服务行 `a`/`b`，除 `key` 外全部字段（`entryType`、
    `manifestFetchedAt`、`installStatus`、`installFingerprint`、
    `manifest` 内容等）相同，仅 `a.key` 命中 `Builtin_Subapp` 配置、
    `b.key` 不命中，断言 `fetchAll()` 查询谓词判断结果与
    `reconcileOne()` 触发判断结果（复用 Property 3 的判断表）对二者
    完全相同
  - **Property 11: manifest/install 处理流程的行为不依赖 key 是否命中 Builtin_Subapp 配置**
  - **Validates: Requirements 7.3**

- [x] 12. Checkpoint - 确保 Builtin_Subapp 自动登记与协议一致性测试通过
  - Ensure all tests pass, ask the user if questions arise.

- [x] 13. `ServiceRegistryService` 新增 `registerDiscoveryAnchor()`/`getRawByKey()`，扩展 `list()`
  - 修改 `packages/optimus-api/src/system/service-ops/service-registry.service.ts`：
    - 新增 `async registerDiscoveryAnchor(key: string, baseUrl: string, by: string): Promise<ServiceRegistryEntity>`：
      内部构造最小 `ServiceEntry`（`name: key` 占位、`baseUrl`、
      `trustLevel: "third-party"`、`grants: []`、`enabled: true`）调用
      现有 `upsert()`（复用其 `KEY_RE` 校验、内置 key 拦截、审计事件），
      再 `findOne({where:{key}})` 返回落库结果
    - 新增 `async getRawByKey(key: string): Promise<ServiceRegistryEntity | null>`：
      返回原始实体（区别于 `getByKey()` 的 `toEntry()` 转换后形状），
      供 `reconciler.reconcileOne()` 读取 `installStatus`/
      `installFingerprint` 等新列
    - 扩展 `list()` 的返回形状，透出 Observed_Install_State 五个新列
      供治理视角查看安装进度
  - _Requirements: 5.1, 5.4_

- [x]* 13.1 为 Discovery_Anchor 最小字段编写单元测试
  - 调用 `registerDiscoveryAnchor(key, baseUrl, by)` 不传
    `name`/`trustLevel`/`grants`，验证落库结果
    `trustLevel === "third-party"`，`grants` 为空数组，
    `enabled === true`（design.md Testing Strategy 单元测试对应
    Requirement 5.1）
  - _Requirements: 5.1_

- [x] 14. `ServiceOpsController` 新增 Discovery_Anchor 接入端点
  - 修改 `packages/optimus-api/src/system/service-ops/service-ops.controller.ts`：
    新增 `POST services/discover` 路由（放在 `services/:key` 之前，
    遵循"具名子路径要在 :key 参数路由之前"的既有约定），`@Perm
    ("platform:service:write")`，方法体：
    - 调用 `registry.registerDiscoveryAnchor(body.key, body.baseUrl, by)`
      拿到 `row`
    - 同步调用 `manifests.fetchOne(row)` 拿到 `manifestOutcome`
    - 若 `manifestOutcome.kind` 为 `applied`/`unchanged`，用
      `registry.getRawByKey()` 拿最新行，调用
      `reconciler.reconcileOne(fresh)` 拿到 `installOutcome`
    - 返回组合结果 `{key, manifest: {...}, install: installOutcome ??
      {status:"not_declared", triggered:false}}`
  - 修改 `packages/optimus-api/src/system/service-ops/service-ops.module.ts`：
    确认 `ServiceOpsController` 可注入 `ServiceManifestService`/
    `ServiceInstallReconcilerService`（如未导出/注册则补上）
  - _Requirements: 5.2, 5.3, 5.4_

- [x]* 14.1 为 Discovery_Anchor 组合响应编写单元测试
  - mock `fetchOne`/`reconcileOne` 的返回值，验证
    `POST /system/services/discover` 的响应体同时包含 `manifest` 与
    `install` 两个字段，不因其中一项缺失就误判另一项已完成
    （design.md Testing Strategy 单元测试对应 Requirement 5.4）
  - _Requirements: 5.4_

- [x]* 14.2 为新服务首次拉取的裁决路径编写单元测试
  - 验证新登记（此前 `entryType` 默认 `"none"`）的服务首次
    `fetchOne()` 后，声明 `entryType: "embed"` 时落地值仍是
    `"none"`，`manifestPending` 非空（复用现有 `REVIEW_FIELDS`
    既有测试模式，对应 Requirement 5.3）
  - _Requirements: 5.3_

- [x] 15. Checkpoint - 确保 Discovery_Anchor 端点测试通过
  - Ensure all tests pass, ask the user if questions arise.

- [x] 16. `SetupService.initializeSystem()` 尾部新增 onboard best-effort 步骤
  - 修改 `packages/optimus-api/src/system/setup/setup.service.ts`：
    在现有 `commitTransaction()` 与 `initializationGuard.clearCache()`
    之后，新增一段独立的 try/catch（不与事务内的 try/catch 共用）：
    - 遍历已自动登记的 `Builtin_Subapp`（读 `builtinSubapps()` 配置或
      查询已登记的服务行），对每一项调用同步快路径（`fetchOne` +
      `reconciler.reconcileOne`，复用 Requirement 5.2 的实现）
    - 任何异常只 `logger.warn`，不重新抛出，不影响 `commitTransaction()`
      已提交的结果
    - 收集每项处理结果（`key`/成功或失败或待重试状态）到数组
    - `initializeSystem()` 返回类型从 `Promise<void>` 扩展为
      `Promise<{ builtinSubapps: BuiltinSubappOnboardResult[] }>`
  - 修改 `SetupController`（`initialize()` 方法）：把返回结果的
    `builtinSubapps` 字段塞进 `ResultData.ok()` 的 data 字段
  - _Requirements: 8.1, 8.2, 8.3_

- [x]* 16.1 为 Property 12 编写属性测试
  - 新增
    `packages/optimus-api/src/system/setup/__tests__/setup-onboard-best-effort.property.spec.ts`：
    mock `QueryRunner`/`ServiceRegistryService`/`ServiceManifestService`/
    `ServiceInstallReconcilerService`，生成任意子集的 `Builtin_Subapp`
    调用抛出任意异常（模拟网络不可达/超时/非预期错误），断言事务已
    提交的前提下 `initializeSystem()` 最终正常返回（不抛出、不触发
    回滚），返回结果中每项摘要按是否抛异常正确标记成功/失败
  - **Property 12: onboard 阶段 best-effort 触发失败不影响 initializeSystem 的返回结果**
  - **Validates: Requirements 8.1, 8.2, 8.3**

- [x]* 16.2 为 onboard 触发时机与响应体结构编写单元测试
  - mock `initializeSystem()` 内部依赖，验证 best-effort 触发发生在
    `commitTransaction()` 之后，且在种子数据写入步骤失败时不会触发
    （提前在种子步骤注入失败，断言 `Builtin_Subapp` 相关方法调用次数
    为 0）；验证返回结果 `builtinSubapps` 数组长度等于配置声明数量，
    每项包含 `key`/`status`（design.md Testing Strategy 单元测试对应
    Requirement 8.1, 8.3）
  - _Requirements: 8.1, 8.3_

- [x] 17. Checkpoint - 确保 onboard 集成步骤测试通过
  - Ensure all tests pass, ask the user if questions arise.

- [x] 18. 编写集成测试：Discovery_Anchor 端到端
  - 新增集成测试（如
    `packages/optimus-api/src/system/service-ops/__tests__/discovery-anchor.integration.spec.ts`）：
    mock 一个暴露合法 `optimus-manifest.json` 与 `optimus-install`
    端点的 HTTP 服务，验证 `POST /system/services/discover` 一次调用
    后该服务的 `manifestFetchedAt`/`installStatus` 均已就位，不需要
    等待 60 秒节拍
  - _Requirements: 5.2_

- [x] 19. 编写集成测试：onboard 阶段真实调用链
  - 新增集成测试（复用现有 `setup.sqlite-integration.spec.ts` 模式，
    完整 `AppModule`）：验证 `POST /api/setup/initialize` 成功后响应体
    包含 `builtinSubapps` 处理摘要，且其中一个 `Builtin_Subapp` 的
    `baseUrl` 指向未启动端口时，整个请求仍返回 200
  - _Requirements: 8.1, 8.2_

- [x] 20. 编写集成测试：60 秒节拍内 manifest 与 install 协同时序
  - 新增集成测试（如
    `packages/optimus-api/src/system/service-ops/manifest/__tests__/manifest-install-coordination.integration.spec.ts`）：
    mock `@Interval` 的触发（直接调用 `fetchAll()`），验证一次
    `fetchOne()` 返回 `applied` 后，同一轮内 `reconcileOne()` 确实被
    调用且拿到的是拉取后的最新 `manifest`（不是拉取前的旧值），对应
    决策 3 的协作时序设计
  - _Requirements: 3.1_

- [x] 21. 最终 Checkpoint - 确保全部测试通过
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- 任务顺序遵循真实依赖：第 1 步新增数据列是后续所有组件的前提；第 2-3
  步是纯函数层，尽早完成便于并行；第 4 步 reconciler 依赖第 1、3 步；
  第 5 步依赖第 4 步；第 7-12 步（配置分离两条支线）与第 2-6 步在实现上
  相对独立，但第 8 步（写路径拦截）必须先于第 13-14 步（Discovery_Anchor
  内部调用 upsert）完成；第 10-11 步（Builtin_Subapp 自动登记）依赖第 4
  步 reconciler 已就位才能让整条链路跑通；第 16 步（onboard 集成）是
  全部前置步骤（第 6、9、12、15 步 checkpoint 覆盖的所有主线）完成后
  的最后一环
- 标记 `*` 的任务是可选的测试子任务，可视情况跳过以加快 MVP 交付，但
  不建议跳过——本 feature 的核心判断逻辑（指纹计算、reconcile 判断表、
  合并视图、写路径拦截、自动登记幂等性）全部由属性测试兜底正确性
- 每个属性测试任务对应 design.md Correctness Properties 一节的具体
  编号，`_Requirements_` 标注沿用 design.md 已完成的"属性 → 需求编号"
  映射，方便后续单独重跑某条属性测试验证对应需求
- 12 条 Correctness Properties 全部覆盖：Property 1(任务2.1)、
  Property 2(任务3.1)、Property 3(任务4.1)、Property 4(任务4.2)、
  Property 5(任务4.3)、Property 6(任务4.4)、Property 7(任务5.1)、
  Property 8(任务7.1)、Property 9(任务8.1)、Property 10(任务10.1)、
  Property 11(任务11.1)、Property 12(任务16.1)
- 3 个集成测试场景全部覆盖：Discovery_Anchor 端到端(任务18)、onboard
  真实调用链(任务19)、60 秒节拍协同时序(任务20)

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1", "2", "3"] },
    { "id": 1, "tasks": ["2.1", "2.2", "3.1", "4"] },
    { "id": 2, "tasks": ["4.1", "4.2", "4.3", "4.4", "4.5", "5"] },
    { "id": 3, "tasks": ["5.1"] },
    { "id": 4, "tasks": ["7", "10"] },
    { "id": 5, "tasks": ["7.1", "7.2", "8", "11"] },
    { "id": 6, "tasks": ["8.1", "10.1", "11.1", "13"] },
    { "id": 7, "tasks": ["13.1", "14"] },
    { "id": 8, "tasks": ["14.1", "14.2", "16"] },
    { "id": 9, "tasks": ["16.1", "16.2"] },
    { "id": 10, "tasks": ["18", "19", "20"] }
  ]
}
```
