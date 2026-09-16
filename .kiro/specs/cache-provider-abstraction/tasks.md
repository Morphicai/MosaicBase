# Implementation Plan: cache-provider-abstraction

## Overview

按依赖顺序交付两个独立 workspace 包：`@optimus/cache-contract`（接口 +
开放注册表 + Cache_Factory + 内置 Memory_Cache_Service，开箱即用）和
`@optimus/cache-redis`（Redis_Cache_Service，依赖 `ioredis` 与
`@optimus/cache-contract`）。实现顺序遵循设计文档：先建契约与内存实现（可
独立验证全部与实现无关的 Property），再建 Registry/Factory 的错误处理分支，
最后接入 Redis 实现并在 `optimus-api` 完成最小装配。所有 property test 使用
`fast-check`，`numRuns: 100`，标签格式
`// Feature: cache-provider-abstraction, Property N: <标题>`。

## Tasks

- [x] 1. 搭建 `@optimus/cache-contract` 包骨架
  - [x] 1.1 创建 `packages/cache-contract` 目录，对齐 `server-sdk`/
        `platform-client` 模板编写 `package.json`（`name`
        `@optimus/cache-contract`、`main`/`types` 指向 `dist`、
        `publishConfig.registry`、`scripts.build/clean/test`）与
        `tsconfig.json`
    - _Requirements: 10.1, 10.2, 10.6_
    - _Note: `@types/node` 用 `^22.0.0` 而非模板的 `^18.0.0`——`node:test` 的
      `mock.timers.enable({ apis: ["Date"] })` 类型定义在更新的 `@types/node`
      才有，仅影响本包的开发期类型检查，不改变 `engines.node` 运行时声明。_

- [x] 2. 实现核心类型与接口
  - [x] 2.1 在 `src/interfaces/cache-service.interface.ts` 中定义
        `CacheValue`、`CacheGetResult`、`CacheTtlResult`、
        `CacheSetOptions`、`CacheBatchEntry`、`CacheHealthStatus`、
        `ICacheService` 接口
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 2.3, 7.3_
  - [x] 2.2 在 `src/key.ts` 中实现 `buildCacheKey(namespace, key)`，对分隔符
        字符做转义以保证命名空间隔离在极端字符串下依然成立
    - _Requirements: 3.1_
  - [x] 2.3 在 `src/errors.ts` 中实现 `ConfigurationException` 与
        `CacheSerializationError`
    - _Requirements: 8.2, 9.7_
  - [x]* 2.4 为 `buildCacheKey` 编写单元测试，覆盖 namespace/key 中包含分隔符
        字符的边界情况
    - _Requirements: 3.1_

- [x] 3. 实现 `Cache_Provider_Registry`
  - [x] 3.1 在 `src/registry/cache-provider-registry.ts` 中实现
        `CacheProviderRegistry.register()`、`resolve()`、
        `_resetForTests()`
    - _Requirements: 9.1, 9.2_
  - [x]* 3.2 编写属性测试：注册-解析往返
    - **Property 17: 注册-解析往返**
    - **Validates: Requirements 9.1, 9.2, 9.5**

- [x] 4. 实现 `Memory_Cache_Service`
  - [x] 4.1 在 `src/providers/memory-cache.service.ts` 中实现
        `MemoryCacheService`（LRU + TTL，`set`/`setMany`/`get`/`has`/
        `delete`/`ttl`/`healthCheck`），读取 `CACHE_MEMORY_MAX_ENTRIES`/
        `CACHE_DEFAULT_TTL_SECONDS` 环境变量并应用平台默认值，模块加载时
        通过 `CacheProviderRegistry.register("memory", ...)` 自注册
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 2.1, 2.2, 2.3, 3.1, 3.2, 4.1, 4.2, 4.3, 4.4, 7.3, 8.1, 8.2, 9.3_
  - [x]* 4.2 编写参数化的 `ICacheService` 共享契约测试套件（接受一个
        `ICacheService` 工厂函数作为输入），并以 `MemoryCacheService` 为
        输入运行一遍
    - **Property 1: 写入-读取往返一致** — **Validates: Requirements 1.1, 1.2, 8.1**
    - **Property 2: 未命中不抛异常** — **Validates: Requirements 1.3**
    - **Property 3: 删除后必然未命中** — **Validates: Requirements 1.4**
    - **Property 4: has() 与 get() 的命中语义一致** — **Validates: Requirements 1.5**
    - **Property 5: 批量写入等价于逐条写入** — **Validates: Requirements 1.6**
    - **Property 6: TTL 耗尽后必然未命中** — **Validates: Requirements 2.1**
    - **Property 7: 未指定 TTL 时应用平台默认值** — **Validates: Requirements 2.2**
    - **Property 8: 剩余存活时间查询的边界一致性** — **Validates: Requirements 2.3**
    - **Property 9: 命名空间隔离，互不覆盖** — **Validates: Requirements 3.1, 3.2**
    - **Property 16: 不可序列化值返回明确错误，不留假象** — **Validates: Requirements 8.2**
    - _Note: Property 1/5/9 的值比较需按"JSON 结构等价"而非 `assert/strict`
      的引用级 `deepEqual`——`fc.jsonValue()` 会生成 `-0`，JSON 本身无法区分
      `-0`/`0`，严格比较在约 1/50 次运行中随机复现失败；已改为两侧各做一次
      `JSON.parse(JSON.stringify(...))` 归一化后再比较，重跑数十次未再复现。_
  - [x]* 4.3 编写属性测试：LRU 淘汰不变量
    - **Property 10: LRU 淘汰不变量**
    - **Validates: Requirements 4.3**
  - [x]* 4.4 编写单元测试：`CACHE_MEMORY_MAX_ENTRIES` 未配置时使用平台默认值
        （Req 4.2）；新建实例模拟"进程重启后状态清空"（Req 4.4）
    - _Requirements: 4.2, 4.4_

- [x] 5. 实现 `Cache_Factory`
  - [x] 5.1 在 `src/factory/cache-factory.ts` 中实现 `CacheFactory`：
        `resolveProviderName()`（处理格式不合法回退 memory，Req 6.2）、
        `create()`（查询 Registry、单例缓存、未注册抛
        `ConfigurationException`、构造失败降级 Fallback_Service）、
        `reset()`
    - _Requirements: 6.1, 6.2, 6.3, 7.1, 9.6, 9.7_
  - [x]* 5.2 编写属性测试：非法配置值恒定降级为 Memory
    - **Property 12: 非法配置值恒定降级为 Memory**
    - **Validates: Requirements 6.2**
  - [x]* 5.3 编写属性测试：单例幂等
    - **Property 13: 单例幂等**
    - **Validates: Requirements 6.3**
  - [x]* 5.4 编写属性测试：Factory 严格通过 Registry 分派
    - **Property 18: Factory 严格通过 Registry 分派**
    - **Validates: Requirements 9.6**
  - [x]* 5.5 编写属性测试：未注册名称必然抛出明确配置错误
    - **Property 19: 未注册名称必然抛出明确配置错误**
    - **Validates: Requirements 9.7**
  - [x]* 5.6 编写单元测试：模拟 Provider 工厂函数构造失败（如 Redis 连接
        失败）时降级到 Memory 并记录错误日志（Req 7.1，确定性场景，不适合
        随机化）
    - _Requirements: 7.1_

- [x] 6. 检查点 - 确保 `@optimus/cache-contract` 全部测试通过
  - Ensure all tests pass, ask the user if questions arise.
  - _Note: `pnpm build` 与直接执行 `tsc && node --test "dist/__tests__/*.test.js"`
    均通过（25/25，多次重跑无残留 flaky）。`pnpm test` 这一条**复合脚本**在本
    沙盒环境下会间歇性报 "Could not find .../dist/__tests__/*.test.js"——已确认
    与本次改动无关：在完全未改动的 `server-sdk` 包上执行 `pnpm test` 复现完全
    相同的报错。怀疑是 `tsc` 进程退出与紧接着的 `node --test` 读目录之间的
    文件系统可见性时序问题，在该沙盒里 `&&` 链式复合脚本下更容易触发，拆成
    两条独立命令执行则从未复现。未改动仓库里其它包共用的这条 `test` 脚本
    约定，仅记录在此，需要用户确认是否要单独处理。_

- [x] 7. 完成 `@optimus/cache-contract` 的导出与构建
  - [x] 7.1 编写 `src/index.ts` 汇总导出接口类型、`CacheProviderRegistry`、
        `CacheFactory`、`MemoryCacheService`、`buildCacheKey`、错误类型；
        执行 `tsc` 构建验证产物
    - _Requirements: 10.1, 10.6_
  - [x]* 7.2 编写单元测试校验 `package.json` 字段（`name`/`main`/`types`/
        `publishConfig`）符合仓库现有独立包模板
    - _Requirements: 10.2_

- [x] 8. 搭建 `@optimus/cache-redis` 包骨架
  - [x] 8.1 创建 `packages/cache-redis` 目录，编写 `package.json`（依赖
        `@optimus/cache-contract` 使用 `workspace:*`，依赖 `ioredis`）与
        `tsconfig.json`
    - _Requirements: 10.1, 10.3_
    - _Note: `ioredis` 锁定 `^5.11.1` 而非最新的 6.x——`ioredis-mock`（本包
      测试用的伪连接）的 peerDependency 是 `^5`，装 6.x 会造成 peer 冲突。_

- [x] 9. 实现 `Redis_Cache_Service`
  - [x] 9.1 在 `src/redis-cache.service.ts` 中实现 `RedisCacheService`
        （委托 ioredis 客户端实现 `set`/`setMany`/`get`/`has`/`delete`/
        `ttl`；运行期连接不可用时读操作返回未命中、写操作静默失败，不抛
        异常；`healthCheck()` 反映连接状态；按 `CACHE_REDIS_RECONNECT_
        INTERVAL_SECONDS` 配置的间隔重连），模块加载时通过
        `CacheProviderRegistry.register("redis", ...)` 自注册
    - _Requirements: 5.1, 5.2, 5.3, 7.2, 7.4, 7.5, 9.4_
    - _Note: "已构造实例 vs 待构造配置"判定改用"是否已具备 get/set 方法"
      的结构判定，而不是 design.md 示例里隐含的 `.status`/`connect` 检查——
      `ioredis-mock` 的 `.status` 恒为 `undefined`，用它判定会把测试用的
      mock 连接误当成配置对象重新包一层 `new Redis()`。_
  - [x]* 9.2 使用内存态 ioredis mock，以 `RedisCacheService` 为输入重跑任务
        4.2 中的共享 `ICacheService` 契约测试套件，验证接口契约一致性
    - **Validates: Requirements 5.2**
    - _Note: `ioredis-mock` 默认按 `host:port/db` 共享同一份进程内数据
      （模拟"同一台 Redis 服务器"），因此共享套件的每次迭代都用一个独一无二
      的 `host` 构造 mock 实例，换取与 `MemoryCacheService` 测试等价的隔离；
      Property 11（跨实例可见性）则反过来刻意让两个实例共用同一个 `host`。_
  - [x]* 9.3 编写属性测试：跨实例可见性
    - **Property 11: 跨实例可见性（Redis）**
    - **Validates: Requirements 5.3**
  - [x]* 9.4 编写属性测试：连接不可用时读写优雅退化
    - **Property 14: 连接不可用时读写优雅退化**
    - **Validates: Requirements 7.2**
    - _Note: `ioredis-mock` 是纯内存模拟，`disconnect()` 后命令仍正常返回，
      无法用来触发真实故障路径。改用 design.md 允许的替代方案——为本设计
      封装一个最小化伪连接对象（`__tests__/fake-redis-connection.ts`），
      测试直接调用 `setUnavailable()`/`setAvailable()` 控制故障与恢复时机。_
  - [x]* 9.5 编写属性测试：健康状态准确反映连接状态并可恢复
    - **Property 15: 健康状态准确反映连接状态并可恢复**
    - **Validates: Requirements 7.3, 7.5**
  - [x]* 9.6 编写单元测试：模拟断线后按固定间隔重试重连的调度行为（Req 7.4，
        确定性场景，不适合随机化）
    - _Requirements: 7.4_

- [x] 10. 检查点 - 确保 `@optimus/cache-redis` 全部测试通过
  - Ensure all tests pass, ask the user if questions arise.
  - _Note: 14 个测试（后又补充 package.json 字段测试后共 15 个）全部通过，
    重复运行 5 次无 flaky。_

- [x] 11. 完成 `@optimus/cache-redis` 的导出与构建
  - [x] 11.1 编写 `src/index.ts` 汇总导出 `RedisCacheService`、
        `RedisCacheConfig`；执行 `tsc` 构建验证产物
    - _Requirements: 10.1, 10.6_
  - [x]* 11.2 编写单元测试校验 `package.json` 字段（`name`/`main`/`types`/
        `publishConfig`/`workspace:*` 依赖）符合模板
    - _Requirements: 10.2, 10.3_

- [x] 12. 在 `optimus-api` 完成最小装配
  - [x] 12.1 在 `optimus-api` 中新增依赖 `@optimus/cache-contract`
        （`workspace:*`），装配一个读取 `CACHE_PROVIDER` 的 `CacheFactory`
        实例并将其产出的 `ICacheService` 注册为可注入的单例（仅完成装配，
        不改造 introspect 缓存、限频等现有调用方）
    - _Requirements: 10.6_
    - _Note: 新增 `src/system/cache/`（`cache.constants.ts` 定义 DI 令牌
      `CACHE_SERVICE`、`cache.module.ts` 用 `useFactory` 装配），在
      `app.module.ts` 注册为顶层模块；`.env.example` 补了 `CACHE_PROVIDER`
      等四个新变量（CLAUDE.md 规则 5）。`jest.unit.config.js` 的 `testMatch`
      是显式白名单，按其注释要求新增了 `**/cache/**/*.spec.ts` 一行——不加
      这行测试写了也不会被执行。_
  - [x]* 12.2 编写集成测试验证 `optimus-api` 启动时可以通过依赖注入取得一个
        可用的 `ICacheService` 单例
    - _Requirements: 10.6_

- [x] 13. 最终检查点 - 确保全部测试通过
  - Ensure all tests pass, ask the user if questions arise.
  - _Note: `@optimus/cache-contract` 26/26、`@optimus/cache-redis` 15/15、
    `optimus-api`（`jest.unit.config.js`）363/363，合计 404 个测试全绿。
    `optimus-api` 全量跑时另发现 `@optimus/permission`/`@optimus/platform-
    permissions` 两个包在本机这份 clone 里从未构建过（`dist` 不存在，
    12 个测试套件因此加载失败）——已确认与本次改动无关（跟 cache 完全
    无关的两个包），补跑 `pnpm build` 后 25/25 套件转绿；`packages/common`
    因缺 `crypto-js` 依赖也构建不出来，但这不影响本 spec 涉及的任何包，
    未进一步处理。_

## 第二轮任务：跨服务访问（Cache_Service_Endpoint / Remote_Cache_Service）

对应 requirements.md Requirement 11-13、design.md"范围修正"一节。第一轮
（任务 1-13）交付的所有组件保持不变，本轮只新增"微服务如何消费"这一层。
在这一轮开始前，任务 1-13 曾经全部标记完成——**这不代表修正前的实现是错的
垃圾，第一轮交付的 `ICacheService`/`CacheFactory`/`CacheProviderRegistry`/
`MemoryCacheService`/`RedisCacheService` 全部原样复用**，只是调用者从"预期
任意微服务"收窄为"只有 optimus-api"。

- [x] 14. `optimus-api`：新增 `CacheServiceController`
  - [x] 14.1 新增 `shared/decorators/current-service.decorator.ts`
        （`@CurrentService()` 参数装饰器，取出 `ServiceGrantGuard` 校验后挂在
        `request.service` 上的调用方身份）与
        `system/cache/dto/cache-service.dto.ts`（`CacheKeyDto`/`CacheSetDto`/
        `CacheSetManyDto`，对齐仓库其它 DTO 的 `class-validator` 写法）
    - _Requirements: 11.1_
  - [x] 14.2 新增 `system/cache/cache-service.controller.ts`：六个接口
        （`get`/`has`/`ttl` 挂 `@RequireGrant("cache:read")`；`set`/
        `set-many`/`delete` 挂 `@RequireGrant("cache:write")`），均挂
        `@ServiceAuth()`，类级 `@UseGuards(ServiceGrantGuard)`；
        `scopedNamespace()` 用 `buildCacheKey(service.key, callerNamespace)`
        组合 Service_Scoped_Namespace；`set`/`set-many` 捕获
        `CacheSerializationError` 映射成 400
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 12.1, 12.2_
  - [x] 14.3 把 `cache.module.ts` 里的 `CacheFactory` 组装逻辑抽成独立函数
        `cache.factory.ts` 的 `createCacheServiceFromEnv()`（脱离 NestJS DI
        容器可直接单测——本仓库对 Guard/Controller 一贯是直接 `new` 出来测，
        不为了测一段纯逻辑去编译整棵 `TestingModule`）；`cache.module.ts`
        加 `imports: [AuthModule, ServiceOpsModule]`（`ServiceGrantGuard` 的
        依赖，抄 `user-profile-query.module.ts` 的写法）与
        `controllers: [CacheServiceController]`；新增副作用 import
        `import "@optimus/cache-redis"` 让 `RedisCacheService` 有机会自注册；
        `createCacheServiceFromEnv()` 里补上 `REDIS_HOST`/`REDIS_PORT`/
        `REDIS_PASSWORD`/`REDIS_DB` 四个环境变量组装进 `providerConfig`
        （第一轮遗留缺口：`CACHE_PROVIDER=redis` 此前因为没传
        `providerConfig` 而实际连不出去）
    - _Requirements: 11.1_
  - [x]* 14.4 编写测试：身份前缀不可被请求参数覆盖
    - **Property 20: 身份前缀不可被请求参数覆盖**
    - **Validates: Requirements 12.1, 12.2**
    - _Note: 用确定性用例而非 `fast-check`——`optimus-api` 全仓库没有引入过
      `fast-check`，这条 Property 验证的是"controller 是否正确调用了
      `buildCacheKey`"这一层装配关系，不是重新验证 `buildCacheKey` 本身的
      转义鲁棒性（那一层已经在 `cache-contract` 的 Property 9 用 100 次随机
      输入验证过），一个代表性用例足以证明装配正确，不值得为此新增依赖。_
  - [x]* 14.5 编写测试：跨服务隔离，互不可见
    - **Property 21: 跨服务隔离，互不可见**
    - **Validates: Requirements 12.3, 12.4**
    - _同 14.4 的理由，确定性用例（两个不同 `service.key` 写同一
      namespace/key，互相读不到对方）。_
  - [x]* 14.6 编写单元测试：未持有 Cache_Grant 的请求被拒绝
    - **Property 22: 未持有 Cache_Grant 必然被拒绝**
    - **Validates: Requirements 11.3, 11.4**
    - _Note: 未新增独立测试——`ServiceGrantGuard` 的拒绝行为已由
      `shared/guards/__tests__/service-grant.guard.spec.ts` 覆盖（含
      "未持有 grant 时 verify 不被调用"这类无副作用断言），Cache 这边复用
      同一个 Guard、不改它的行为，重复测一遍 Guard 内部实现没有增量价值，
      design.md 的 Testing Strategy 一节已经写明这条。_
  - [x]* 14.7 编写单元测试：`value` 不可 JSON 序列化时 `set`/`set-many`
        返回 400 而不是 500
    - _Requirements: 8.2（跨服务场景下的映射）_

- [x] 15. 服务目录：新增 `cache:read`/`cache:write` 两个 Cache_Grant
  - [x] 15.1 `packages/optimus-api/db/service_ops_tables.sql` 种子数据里给
        `partner-service`、`marketing-service`（目前仅有的两个真实 L2 服务）
        加上这两个 grant
    - _Requirements: 11.3_
  - [x] 15.2 `packages/optimus-ui/src/pages/service-ops/index.jsx` 的
        `GRANT_OPTIONS` 数组补上 `cache:read`/`cache:write`，让后续可以在
        管理台手动授予/撤销给其它服务
    - _Requirements: 11.3_

- [x] 16. 搭建 `@optimus/cache-remote` 包并实现 `Remote_Cache_Service`
  - [x] 16.1 创建 `packages/cache-remote` 目录，编写 `package.json`（依赖
        `@optimus/cache-contract`、`@optimus/server-sdk` 均为 `workspace:*`）
        与 `tsconfig.json`，对齐 `cache-contract`/`cache-redis` 的模板
    - _Requirements: 13.4_
  - [x] 16.2 在 `src/remote-cache.service.ts` 中实现 `RemoteCacheService`
        （`set`/`setMany`/`get`/`has`/`delete`/`ttl`：内部用
        `OptimusServerSdk.getServiceToken(serviceKey)` 签发短期 service
        token，以 `Authorization: Bearer` 调
        `POST {baseUrl}/service/cache/{get|has|ttl|set|set-many|delete}`；
        网络失败/非 2xx 一律优雅退化，不抛异常；`value` 本地序列化失败时
        直接抛 `CacheSerializationError`，不发请求），模块加载时通过
        `CacheProviderRegistry.register("remote", ...)` 自注册
    - _Requirements: 13.1, 13.2, 13.3_
    - _Note: `set()` 在发请求前先本地 `JSON.stringify` 探测一次
      ——如果放进笼统的 try/catch 里，序列化失败会被误判成"网络失败"而吞掉，
      Requirement 8.2 要求的显式报错就丢了；服务端返回 400 时也同样抛出
      `CacheSerializationError`（双重校验，服务端是权威判据）。_
  - [x]* 16.3 用 mock `fetch` 复用 `@optimus/cache-contract` 的共享
        `ICacheService` 契约测试套件（Property 1-9、16），验证接口契约一致性
    - **Validates: Requirements 13.1**
    - _Note: 复用 `cache-redis` 已验证的隔离技巧——每次 `createService()`
      分配一个独一无二的 `serviceKey`，配合一个可控的假 HTTP 服务端双替身
      （`fake-cache-api-server.ts`）天然获得隔离的 keyspace。_
  - [x]* 16.4 编写测试：网络故障时的优雅退化
    - **Property 23: Remote_Cache_Service 网络故障时的优雅退化**
    - **Validates: Requirements 13.3**
    - _确定性场景（假服务端整体不可达），不是随机化输入——故障与恢复不依赖
      具体参数取值，一个场景已完整覆盖。_
  - [x] 16.5 编写 `src/index.ts` 汇总导出 `RemoteCacheService`、
        `RemoteCacheConfig`；执行 `tsc` 构建验证产物
    - _Requirements: 13.4_
  - [x]* 16.6 编写单元测试校验 `package.json` 字段（`name`/`main`/`types`/
        `publishConfig`/`workspace:*` 依赖）符合模板
    - _Requirements: 13.4_

- [x] 17. 检查点 - 确保 `@optimus/cache-remote` 全部测试通过
  - Ensure all tests pass, ask the user if questions arise.
  - _Note: 13/13 通过。_

- [x] 18. 文档更新
  - [x] 18.1 `docs/INFRASTRUCTURE_ABSTRACTION.md` §10.2 后补一条说明：
        区分"L1 能力给 L1 自己用"（必须进程内，§10.2 结论不变）和"L1 暴露一个
        跨服务能力给 L2 用"（走 HTTP + service token，与
        `platform-user-profile-query` 同一范式）——两者不矛盾，是两件事
    - _Requirements: 无对应 Requirement，纯文档一致性_
    - _Note: 落在新增的 §10.8，比原计划的"补一条说明"更完整——额外给出了
      "怎么判断新场景该走哪条路径"的通用判断问题，供后续 Spec 参照。_
  - [x] 18.2 `.env.example` 补 `REDIS_HOST`/`REDIS_PORT`/`REDIS_PASSWORD`/
        `REDIS_DB` 四个变量（第一轮只补了 `CACHE_PROVIDER` 等四个，没有
        Redis 连接参数）
    - _Requirements: 11.1（间接：Cache_Service_Endpoint 背后要能真的连上 Redis）_

- [x] 19. 最终检查点（第二轮）- 确保全部测试通过
  - Ensure all tests pass, ask the user if questions arise.
  - 覆盖范围：`@optimus/cache-contract`、`@optimus/cache-redis`、
    `@optimus/cache-remote`、`optimus-api`（`jest.unit.config.js`）全量
  - _Note: `cache-contract` 26/26、`cache-redis` 15/15、`cache-remote`
    13/13、`optimus-api` 26 套件/367 测试全绿，合计 421 个测试。`optimus-api`
    全量 `tsc --noEmit` 仍是第一轮就存在的 16 个错误（与 cache 无关的存量
    问题：`sensitive-word-validation`、OSS `StorageTestHelper` 缺方法），
    未新增任何编译错误。_
  - _补充（真实端到端联调后发现并修复了一个真实 bug，见任务 20）：单测阶段
    的"全绿"当时只证明了 controller 和 client 各自的逻辑没问题，没有证明
    两边真的能握手成功——这条在任务 20 补上了。_

- [x] 20. 端到端联调：起真实 `optimus-api` + 真实 `RemoteCacheService`，不再只是
      mock 对 mock
  - [x] 20.1 起 `docker-compose.dev.yml`（MySQL），按文件名时间顺序导入
        `packages/optimus-api/db/*.sql`（含 `service_ops_tables.sql` 的
        `cache:read`/`cache:write` 种子授权），配 `.env`，`pnpm start:dev`
        起一个真实进程
  - [x] 20.2 新增 `examples/infra-demo/`（`partner-service-demo.mjs`/
        `marketing-service-demo.mjs`/`unregistered-service-demo.mjs`/
        `run.mjs`）：模拟两个真实消费方 + 一个未登记服务身份，对着真实进程
        验证读写、隔离（Property 21）、未授权拒绝（Property 22）
    - _Requirements: 1, 2, 11, 12_
  - [x] 20.3 **真实联调发现的 bug（单测阶段完全没测出来）**：
        `CacheServiceController.has()` 曾直接 `ResultData.ok(await
        this.cache.has(...))`——`ResultData` 构造函数内部是 `data || null`，
        命中为 `false` 时被这个 `||` 坍缩成 `null`，`RemoteCacheService`
        收到的不是布尔值。`cache-remote` 单测用的假 HTTP 服务端
        （`fake-cache-api-server.ts`）没有复刻 `ResultData` 这个具体行为，
        双方各自的单测因此都没有捕捉到——这正是"只测双方各自逻辑,没测过
        真的握手"这条风险的实例，不是假设。
    - **修复**：`has()` 改为 `ResultData.ok({ exists: ... })`（包一层对象，
      和 `get()`/`ttl()` 已经是对象而不是裸值的形状保持一致，不是特例）；
      `RemoteCacheService.has()`、`FakeCacheApiServer` 同步改成读
      `{exists}`。新增两条回归单测锁定"命中为 false 时响应体确实是
      `{exists:false}`，不是 null"。
    - _Requirements: 1.5（隐含：have()/get() 命中语义要一致，包括跨服务这条链路）_
  - [x] 20.4 复跑全量：`cache-contract` 26/26、`cache-redis` 15/15、
        `cache-remote` 13/13、`optimus-api` 26 套件/**369** 测试（含新增的 2
        条回归测试），合计 **423** 个测试；`examples/infra-demo/run.mjs`
        对真实进程跑通 7/7 项检查。
  - [x] 20.5 把 `run.mjs` 从"能跑的手工脚本"收敛成和
        `packages/partner-service/scripts/verify-closed-loop.mjs` 同一套
        约定的自动化回归脚本：凭据一律走 `need()` 读环境变量，缺失时退出码
        2 并打印明确提示，不内置任何默认 `SERVICE_TOKEN_SECRET`；根
        `package.json` 新增 `verify:infra-demo`（用 `node -r dotenv/config`
        预加载 `packages/optimus-api/.env`，一条命令跑通不用手动 export）；
        `examples/infra-demo/README.md` 同步更新运行方式与
        403（不是之前写错的 401）。重跑确认 7/7 依旧全绿，且缺环境变量时
        确实以退出码 2 失败而不是用兜底值悄悄跑过去。
  - [x] 20.6 **用户明确要求收敛 demo 结构**：不要一个能力一个 demo 文件夹，
        要一个 demo 里测多个场景，且这条约定要能覆盖后续非 cache 的能力域
        （`rate-limit-provider-abstraction`/`realtime-broadcast-abstraction`
        等）。把 `examples/cache-demo/` 改名为 `examples/infra-demo/`：
        `run.mjs` 里原本三段裸的场景断言收进 `runCacheScenarios()` 函数，
        `main()` 只负责依次 `await` 各能力域的场景函数；`README.md` 新增
        "追加新能力域时怎么写"一节，写明后续 Spec 落地时应在同一个 `run.mjs`
        里加 `runXxxScenarios()` + 在 `main()` 里加一行调用，不新建
        `examples/<capability>-demo/`。`package.json` 脚本名同步改为
        `verify:infra-demo`。重跑确认 7/7 依旧全绿。
    - _Note: 三个"演员"脚本（`partner-service-demo.mjs`/`marketing-service-
      demo.mjs`/`unregistered-service-demo.mjs`）不算违反"一个 demo 一个特性"
      ——它们是同一个测试场景里必须构造出的三个不同服务身份（要测隔离必须有
      两个不同调用方,要测拒绝必须有一个未登记身份），不是三个独立入口，唯一
      入口从始至终只有 `run.mjs`。_

- [x] 21. 第一个真实业务接入点：`InitializationGuard` 迁移到 `CACHE_SERVICE`
      + 清理 `shared/cache/` 下真正的死代码
  - [x] 21.1 审计确认：两轮交付完成后，`CACHE_SERVICE` 在
        `optimus-api`/`partner-service`/`marketing-service`/`agent-service`/
        `optimus-next`/`zone-activity` 全部业务代码里零消费，只在测试和
        `examples/infra-demo/` 里被调用过——是纯抽象，没有真正接进任何功能
    - _Requirements: 无对应新增需求条目，属于既有能力的落地_
  - [x] 21.2 `shared/guards/initialization.guard.ts`（全局守卫，判定系统是否
        已初始化）注入 `CACHE_SERVICE`，把手写的 `initializationStatusCache`/
        `cacheTimestamp`/`CACHE_TTL` 三个字段换成
        `cache.get/set/delete("system-guard", "initialization-status")`；
        `clearCache()` 从同步方法改成 `async`，`setup.service.ts` 里的调用点
        同步加 `await`
    - _Note: 顺带修了一个既存 bug——`InitializationGuard` 在 `AppModule`
      （`{provide:APP_GUARD, useClass:InitializationGuard}`）和
      `InitializationModule`（供 `SetupService` 注入调 `clearCache()`）里各自
      注册了一份实例，两者互不共享私有字段：`SetupService` 调
      `clearCache()` 清的是它自己那份从未被请求读过的缓存，对真正拦请求的
      实例毫无影响。换成注入同一个 `CACHE_SERVICE` 单例后，两个 guard 实例
      天然共享同一份缓存状态，`clearCache()` 才真正对拦请求的实例生效。_
    - _Requirements: 隐含在 Requirement 1（读写）与 Requirement 2（TTL）里，
      这是 optimus-api 自己作为 L1 消费者的一个具体落地点_
  - [x] 21.3 新增 `shared/guards/__tests__/initialization.guard.spec.ts`
        （6 条，direct construction + 真实 `MemoryCacheService`，不是纯
        mock）：命中不查库、未命中查库一次并写缓存、未初始化拒绝、查库失败
        不写缓存（下次立刻重查）、以及专门验证 21.2 里那条跨实例可见性 bug
        已修复的回归测试
  - [x] 21.4 清理 `shared/cache/` 下真正的死代码：删除 `redis-cache.ts`、
        `auto-cache.ts`、`cache.interface.ts`、`memory-cache.adapter.ts`
        （这条"AutoCache"调用链顶层的 `AutoCache` 类全仓库零消费者，只在
        `index.ts` 里被重新导出，从未被 `new` 过），`shared/cache/index.ts`
        同步只保留 `MemoryCache` 一个导出
    - _Note: 同目录的 `memory-cache.ts`（`MemoryCache` 类）**不是**死代码，
      被 `system/oss/services/temporary-url.service.ts`（OSS 临时签名 URL
      缓存）和 `system/short-link/short-link.service.ts`（短链解析缓存）两处
      真实业务直接使用，予以保留——最初一次自动化审计误判它"零引用"，
      人工复核 grep 后发现是假阴性，已按真实用量纠正范围，避免删除后
      两个真实功能编译失败/运行时崩溃。_
  - [x] 21.5 刻意不做：9 处手写的限流 `Map<string,{windowStart,count}>`
        不迁移到 `ICacheService`——限流要"读到即原子自增"，`ICacheService`
        的 get/set 不是原子操作，硬套有竞态，这是另一个能力语义，留给
        ROADMAP.md 里排定的 Spec 2（`rate-limit-provider-abstraction`）处理
  - [x] 21.6 验证：`optimus-api` 全量 `jest.unit.config.js` 27 套件/375 测试
        全绿（新增 6 条）；`tsc --noEmit` 仍是同一批 16 个存量错误，无新增；
        `pnpm build` 全新构建 + 起真实进程后 `pnpm verify:infra-demo` 7/7
        通过

## Notes

- 标记 `*` 的子任务为可选测试任务，跳过不影响核心功能交付，但建议尽量完成
  以保证覆盖设计文档中的 19 条 Correctness Properties（第二轮新增 Property
  20-23，合计 23 条）。
- 所有 property test 使用 `fast-check`，配置 `numRuns: 100`，并以设计文档
  中的 Property 编号与标题作为注释标签。
- Property 1-9、16 通过任务 4.2 编写的参数化共享契约测试套件覆盖，任务 9.2
  复用同一套件针对 Redis 实现重跑一遍，用以验证 Requirement 5.2（接口契约
  一致性），不为 5.2 单独编写性质。
- 本 spec 不改造 `introspect` 缓存、限频模块等现有调用方，任务 12 仅完成
  `optimus-api` 侧的最小装配，让后续 Spec 可以复用已注册的 `ICacheService`
  单例。

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["2.1", "2.2", "2.3"] },
    { "id": 2, "tasks": ["2.4", "3.1"] },
    { "id": 3, "tasks": ["3.2", "4.1"] },
    { "id": 4, "tasks": ["4.2", "4.3", "4.4", "5.1"] },
    { "id": 5, "tasks": ["5.2"] },
    { "id": 6, "tasks": ["5.3"] },
    { "id": 7, "tasks": ["5.4"] },
    { "id": 8, "tasks": ["5.5"] },
    { "id": 9, "tasks": ["5.6"] },
    { "id": 10, "tasks": ["7.1", "7.2"] },
    { "id": 11, "tasks": ["8.1"] },
    { "id": 12, "tasks": ["9.1"] },
    { "id": 13, "tasks": ["9.2"] },
    { "id": 14, "tasks": ["9.3"] },
    { "id": 15, "tasks": ["9.4"] },
    { "id": 16, "tasks": ["9.5"] },
    { "id": 17, "tasks": ["9.6"] },
    { "id": 18, "tasks": ["11.1", "11.2"] },
    { "id": 19, "tasks": ["12.1"] },
    { "id": 20, "tasks": ["12.2"] },
    { "id": 21, "tasks": ["14.1"] },
    { "id": 22, "tasks": ["14.2"] },
    { "id": 23, "tasks": ["14.3"] },
    { "id": 24, "tasks": ["14.4", "14.5", "14.6", "14.7"] },
    { "id": 25, "tasks": ["15.1", "15.2"] },
    { "id": 26, "tasks": ["16.1"] },
    { "id": 27, "tasks": ["16.2"] },
    { "id": 28, "tasks": ["16.3", "16.4"] },
    { "id": 29, "tasks": ["16.5", "16.6"] },
    { "id": 30, "tasks": ["17"] },
    { "id": 31, "tasks": ["18.1", "18.2"] },
    { "id": 32, "tasks": ["19"] }
  ]
}
```
