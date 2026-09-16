# Design Document: cache-provider-abstraction

## Overview

本设计为平台交付第一个统一的缓存能力层：一个与宿主应用（`optimus-api` 等）
解耦的 `ICacheService` 接口、一个开放的 `Cache_Provider_Registry`、一个按
配置解析生效实现的 `Cache_Factory`，以及两个内置实现（`Memory_Cache_Service`
默认、`Redis_Cache_Service` 可插拔）。

设计遵循 `docs/INFRASTRUCTURE_ABSTRACTION.md` 第九、十、十一节已经拍板的
三条原则，并作为路线图后续 Spec（限频、WebSocket 广播、观测性、数据库、
auth）沿用的样板：

1. **纵向替换（Factory 单例）**——不做 Registry+Resolver 那种按上下文多活
   路由；进程内只有一个生效的 `ICacheService` 实例。
2. **开放 Registry，不是封闭 switch**——`Cache_Provider_Registry` 是运行时
   可追加的注册表；`Memory_Cache_Service`、`Redis_Cache_Service` 走与第三方
   开发者相同的 `register()` 路径注册自己，`Cache_Factory` 内部不出现按
   provider 名称的 `switch`。
3. **独立 Workspace 包**——接口类型与 Registry 发布为独立包，不嵌在
   `optimus-api` 的 `src` 树内，结构对齐 `@optimus/server-sdk`、
   `@optimus/platform-client` 的 `package.json` 模板。

本设计明确将 `IStorageService`/`StorageFactory` 视为"形状"上的参考样板
（接口 + 工厂 + 多实现 + 配置切换 + 降级），但**不**沿用其封闭 `switch`
（历史欠账，见文档 §10.3）和接口未独立成包（历史欠账，见文档 §11.2）这两点。

信任边界说明：本设计中的 Registry 面向内部团队与被信任的二方合作团队开放，
不支持沙箱化的不可信第三方代码执行。这一边界只需要在代码注释与本设计文档中
写清楚，不需要设计层面的隔离机制（沙箱、代码审计等超出本 spec 范围）。

> **范围修正（第二轮）**：以上内容是第一轮设计，描述"如何在单个进程内做出一个
> 可插拔的 Cache_Service"，全部保留有效——但第一轮遗留了一个未言明的假设：
> 隐含期望其它微服务各自 `import` `@optimus/cache-contract` 后各自实例化。
> 这个假设与"基座提供能力、微服务只消费能力"的架构原则冲突，已被纠正。
> 修正内容集中在本文档末尾新增的 **`## 范围修正：跨服务访问`** 一节，第一轮
> 遗留的组件（`ICacheService`/`Cache_Factory`/`Cache_Provider_Registry`/
> `MemoryCacheService`/`RedisCacheService`）不变，只是调用者从"任意微服务"
> 收窄为"只有 Host_Application（`optimus-api`）"。阅读顺序建议：先看完第一轮
> 设计建立整体概念，再看末尾的修正一节理解"微服务到底怎么用"。

## Architecture

### 包与依赖关系

```mermaid
graph TB
    subgraph "独立 Workspace 包（新建）"
        CC["@optimus/cache-contract<br/>ICacheService 接口<br/>Cache_Provider_Registry<br/>Cache_Factory<br/>Memory_Cache_Service（内置，零依赖，自注册）"]
        CR["@optimus/cache-redis<br/>Redis_Cache_Service（自注册）<br/>依赖 ioredis"]
    end

    subgraph "Host Application"
        API["optimus-api<br/>（消费方，运行时激活 Cache_Service）"]
    end

    CR -->|"workspace:*"| CC
    API -->|"workspace:*"| CC
    API -.->|"可选：需要 Redis 时才引入"| CR

    style CC fill:#e8f5e9
    style CR fill:#e8f5e9
    style API fill:#fff3e0
```

**为什么拆成两个包，而不是一个？**（对应 Requirement 10.4 留给 design 阶段
决定的问题）

`Memory_Cache_Service` 零运行时依赖，逻辑轻量（一个 LRU 结构），符合文档
§11.3 "只是换一个后端配置这种轻量场景不需要拆包"的反面判据——但这里的判断
点不是"要不要拆"，而是"内置默认实现应该在契约包内，还是契约包外"：

- `@optimus/cache-contract` 必须**开箱即用**——`Requirement 4` 要求"平台在
  不配置任何外部缓存服务的情况下也能正常运行"。如果 `Memory_Cache_Service`
  被拆到契约包之外，消费方仅安装契约包将得不到任何可用实现，违反这条约束。
  因此 `Memory_Cache_Service` **随契约包一起发布**，在包被 `import` 时以
  §10.4 描述的 `register()` 方式自注册。
- `Redis_Cache_Service` 依赖 `ioredis`（真实的网络客户端，非零依赖）。如果
  把它塞进契约包，会强制所有仅需要内存实现的消费方（以及未来任何仅想引用
  `ICacheService` 类型做单元测试 mock 的包）都被动引入 `ioredis` 及其间接
  依赖。因此 `Redis_Cache_Service` 拆到独立子包 `@optimus/cache-redis`，
  依赖 `@optimus/cache-contract`（`workspace:*`），需要 Redis 时才安装/引入。

这个拆分同时回答了包命名问题：主包命名为 **`@optimus/cache-contract`**
而不是 `@optimus/cache`。理由：

- 仓库现有独立包的命名反映包的角色而非能力域本身——`server-sdk`（SDK 角色）、
  `platform-client`（client 角色）、`permission`（核心判定逻辑角色）。
  `@optimus/cache-contract` 准确描述这个包的角色是"契约"（接口 + 开放注册表），
  `Memory_Cache_Service` 只是契约包为了满足"开箱即用"而附带的默认实现，
  不是包的核心定位。
- 若命名为 `@optimus/cache`，容易让后续读者误以为这是"缓存实现全家桶"
  （包括 Redis），与实际拆包决策（Redis 在独立子包）不符，命名会误导。
- 与 `@optimus/cache-redis` 的命名形成对称的"契约包 + 后端实现包"模式，
  为后续 Spec 5/7 需要拆包时提供可复用的命名约定：`{domain}-contract` +
  `{domain}-{backend}`。

### 运行时解析流程

```mermaid
sequenceDiagram
    participant App as optimus-api 启动
    participant MemMod as "@optimus/cache-contract<br/>(import 时)"
    participant RedisMod as "@optimus/cache-redis<br/>(import 时，可选)"
    participant Reg as Cache_Provider_Registry
    participant Factory as Cache_Factory
    participant Cache as 生效的 ICacheService 实例

    MemMod->>Reg: register("memory", () => new MemoryCacheService(...))
    RedisMod->>Reg: register("redis", (cfg) => new RedisCacheService(cfg))
    App->>Factory: new CacheFactory(config).create()
    Factory->>Factory: 读取 CACHE_PROVIDER 环境变量
    alt 配置值格式不合法（Req 6.2）
        Factory->>Reg: resolve("memory")
        Reg-->>Factory: memory 工厂函数
        Factory->>Cache: 创建 Memory_Cache_Service（记录配置错误日志）
    else 配置值未在 Registry 注册（Req 9.7）
        Factory->>Reg: resolve(providerName)
        Reg-->>Factory: undefined
        Factory-xApp: 抛出 ConfigurationException（不静默回退）
    else 配置值已注册但构造失败（Req 7.1，如 Redis 连接失败）
        Factory->>Reg: resolve("redis")
        Reg-->>Factory: redis 工厂函数
        Factory->>Cache: 调用工厂函数 → 抛出异常
        Factory->>Reg: resolve("memory")（降级）
        Reg-->>Factory: memory 工厂函数
        Factory->>Cache: 创建 Fallback_Service（记录错误日志）
    else 正常解析
        Factory->>Reg: resolve(providerName)
        Reg-->>Factory: 对应工厂函数
        Factory->>Cache: 调用工厂函数创建实例
    end
    Factory->>Factory: 缓存单例引用，后续 create() 直接返回
    App->>Cache: 后续通过 ICacheService 接口读写
```

关键点：`Cache_Factory` 内部**不出现**任何按 provider 名称枚举的 `switch`
或 `if/else` 分支——所有"名称 → 构造逻辑"的映射都通过查询
`Cache_Provider_Registry` 完成，`Cache_Factory` 只负责三类失败模式的区分
处理（配置格式错误 / 未注册 / 构造时失败）。这是与 `StorageFactory` 封闭
`switch` 的本质区别。

## Components and Interfaces

### `ICacheService`（`@optimus/cache-contract/src/interfaces/cache-service.interface.ts`）

```typescript
/** 缓存值：任意可 JSON 序列化的数据 */
export type CacheValue = unknown;

/** get() 的返回结果：区分"命中"与"未命中"，不用 null/undefined 隐式表达 */
export type CacheGetResult<T = CacheValue> =
    | { hit: true; value: T }
    | { hit: false };

/** ttl() 的返回结果：区分"存在且有剩余秒数"与"键不存在" */
export type CacheTtlResult =
    | { exists: true; remainingSeconds: number }
    | { exists: false };

/** 一次写入操作的选项 */
export interface CacheSetOptions {
    /** 存活秒数；未指定时使用平台默认 TTL（Requirement 2.2） */
    ttlSeconds?: number;
}

/** 批量写入的单条记录 */
export interface CacheBatchEntry {
    namespace: string;
    key: string;
    value: CacheValue;
    options?: CacheSetOptions;
}

export type CacheHealthStatus = "healthy" | "degraded";

/**
 * 统一缓存服务接口。业务代码只依赖此接口，不感知背后是
 * Memory_Cache_Service 还是 Redis_Cache_Service。
 *
 * 所有实现（内置或第三方）必须满足本文件同目录下
 * `cache-service.contract-tests.ts` 导出的共享契约测试套件
 * （见 Testing Strategy），而不仅仅是类型签名一致。
 */
export interface ICacheService {
    /**
     * 写入一条 Cache_Entry。
     * @param namespace 调用方命名空间，与 key 组合成最终存储键（Requirement 3.1）
     * @param key 业务键
     * @param value 可 JSON 序列化的值
     * @param options 写入选项（TTL）
     * @throws {CacheSerializationError} 当 value 不可 JSON 序列化时（Requirement 8.2）
     */
    set(namespace: string, key: string, value: CacheValue, options?: CacheSetOptions): Promise<void>;

    /**
     * 批量写入，等价于对每条记录调用一次 set()（Requirement 1.6）。
     */
    setMany(entries: CacheBatchEntry[]): Promise<void>;

    /**
     * 读取一条 Cache_Entry。键不存在或已过期时返回 { hit: false }，
     * 不抛出异常（Requirement 1.3）。
     */
    get<T = CacheValue>(namespace: string, key: string): Promise<CacheGetResult<T>>;

    /**
     * 判断键当前是否存在且未过期（Requirement 1.5）。
     * 语义上必须与 get() 的 hit 字段保持一致。
     */
    has(namespace: string, key: string): Promise<boolean>;

    /**
     * 删除一条 Cache_Entry（Requirement 1.4）。删除不存在的键不报错。
     */
    delete(namespace: string, key: string): Promise<void>;

    /**
     * 查询键的剩余存活秒数（Requirement 2.3）。
     */
    ttl(namespace: string, key: string): Promise<CacheTtlResult>;

    /**
     * 健康检查（Requirement 7.3）。Memory_Cache_Service 恒返回 "healthy"；
     * Redis_Cache_Service 反映当前连接状态。
     */
    healthCheck(): Promise<CacheHealthStatus>;
}
```

### `Cache_Provider_Registry`（`@optimus/cache-contract/src/registry/cache-provider-registry.ts`）

```typescript
export type CacheServiceFactory = (config?: unknown) => ICacheService;

/**
 * 开放注册表：任何模块（内置实现或第三方包）在被 import 时，
 * 都可以调用 register() 登记自己，不需要修改本文件或 Cache_Factory。
 */
export class CacheProviderRegistry {
    private static providers = new Map<string, CacheServiceFactory>();

    /** 注册一个 Provider（Requirement 9.1）。同名重复注册以最后一次为准。 */
    static register(name: string, factory: CacheServiceFactory): void {
        CacheProviderRegistry.providers.set(name, factory);
    }

    /** 解析一个已注册的 Provider；未注册返回 undefined（Requirement 9.2）。 */
    static resolve(name: string): CacheServiceFactory | undefined {
        return CacheProviderRegistry.providers.get(name);
    }

    /** 仅供测试使用：清空注册表，避免测试间状态泄漏。 */
    static _resetForTests(): void {
        CacheProviderRegistry.providers.clear();
    }
}
```

### `Cache_Factory`（`@optimus/cache-contract/src/factory/cache-factory.ts`）

```typescript
export interface CacheFactoryConfig {
    /** 对应环境变量 CACHE_PROVIDER；缺省 "memory" */
    provider?: string;
    /** 传递给具体 Provider 工厂函数的原始配置（如 Redis 连接参数） */
    providerConfig?: unknown;
}

/**
 * 按配置解析并返回当前生效的 ICacheService 单例。
 * 不对 provider 名称做 switch 枚举——所有分支通过查询
 * CacheProviderRegistry 完成（Requirement 9.6）。
 */
export class CacheFactory {
    private instance?: ICacheService;

    constructor(private readonly config: CacheFactoryConfig = {}) {}

    create(): ICacheService {
        if (this.instance) {
            return this.instance; // Requirement 6.3：同一进程内单例
        }

        const providerName = this.resolveProviderName(); // 处理 6.2

        const factory = CacheProviderRegistry.resolve(providerName);
        if (!factory) {
            // Requirement 9.7：已注册名称格式合法，但确实没有注册记录 —— 抛错，不静默回退
            throw new ConfigurationException(
                `Cache provider "${providerName}" is not registered in CacheProviderRegistry`,
            );
        }

        try {
            this.instance = factory(this.config.providerConfig);
        } catch (error) {
            // Requirement 7.1：已注册但构造失败（如 Redis 连接失败）—— 降级到 memory
            this.instance = this.createFallback(error);
        }

        return this.instance;
    }

    /** 读取并校验 provider 名称的格式（Requirement 6.1、6.2） */
    private resolveProviderName(): string {
        const raw = this.config.provider ?? process.env.CACHE_PROVIDER;
        if (typeof raw !== "string" || raw.trim().length === 0) {
            logger.warn(`Invalid CACHE_PROVIDER value: ${String(raw)}, falling back to "memory"`);
            return "memory";
        }
        return raw;
    }

    private createFallback(originalError: unknown): ICacheService {
        logger.error("Failed to construct configured cache provider, falling back to memory", originalError);
        const memoryFactory = CacheProviderRegistry.resolve("memory");
        // 契约包保证 "memory" 始终已注册（自注册于包加载时），此处不应为 undefined
        return memoryFactory!(undefined);
    }

    reset(): void {
        this.instance = undefined;
    }
}
```

### `Memory_Cache_Service`（`@optimus/cache-contract/src/providers/memory-cache.service.ts`）

```typescript
export interface MemoryCacheConfig {
    /** 容量上限；对应环境变量 CACHE_MEMORY_MAX_ENTRIES（Requirement 4.2） */
    maxEntries?: number;
    /** 默认 TTL 秒数；对应环境变量 CACHE_DEFAULT_TTL_SECONDS（Requirement 2.2） */
    defaultTtlSeconds?: number;
}

/**
 * 内置默认实现：进程内 LRU + TTL，零外部依赖。
 * 通过与第三方实现相同的 register() 路径注册自己（Requirement 9.3）。
 */
export class MemoryCacheService implements ICacheService {
    constructor(config?: MemoryCacheConfig) { /* ... */ }
    set(namespace: string, key: string, value: CacheValue, options?: CacheSetOptions): Promise<void>;
    setMany(entries: CacheBatchEntry[]): Promise<void>;
    get<T = CacheValue>(namespace: string, key: string): Promise<CacheGetResult<T>>;
    has(namespace: string, key: string): Promise<boolean>;
    delete(namespace: string, key: string): Promise<void>;
    ttl(namespace: string, key: string): Promise<CacheTtlResult>;
    healthCheck(): Promise<CacheHealthStatus>; // 恒为 "healthy"
}

// 模块加载时自注册，与第三方实现地位对等
CacheProviderRegistry.register(
    "memory",
    (config?: MemoryCacheConfig) => new MemoryCacheService(config),
);
```

### `Redis_Cache_Service`（`@optimus/cache-redis/src/redis-cache.service.ts`）

```typescript
export interface RedisCacheConfig {
    /** ioredis 连接参数或已构造的 ioredis 实例（便于测试注入 mock） */
    connection: RedisOptions | Redis;
    defaultTtlSeconds?: number;
    /** 重连尝试间隔（秒），对应环境变量 CACHE_REDIS_RECONNECT_INTERVAL_SECONDS（Requirement 7.4） */
    reconnectIntervalSeconds?: number;
}

/**
 * 可插拔实现：委托给 ioredis 客户端。
 * 通过与第三方实现相同的 register() 路径注册自己（Requirement 9.4）。
 */
export class RedisCacheService implements ICacheService {
    constructor(config: RedisCacheConfig) { /* 初始化失败会在此抛出，交由 Cache_Factory 捕获降级 */ }
    set(namespace: string, key: string, value: CacheValue, options?: CacheSetOptions): Promise<void>; // 连接不可用时吞掉错误，视为写入失败但不抛异常（Req 7.2）
    setMany(entries: CacheBatchEntry[]): Promise<void>;
    get<T = CacheValue>(namespace: string, key: string): Promise<CacheGetResult<T>>; // 连接不可用时返回 { hit: false }
    has(namespace: string, key: string): Promise<boolean>;
    delete(namespace: string, key: string): Promise<void>;
    ttl(namespace: string, key: string): Promise<CacheTtlResult>;
    healthCheck(): Promise<CacheHealthStatus>; // 反映当前 ioredis 连接状态
}

CacheProviderRegistry.register(
    "redis",
    (config: RedisCacheConfig) => new RedisCacheService(config),
);
```

### 键组合与错误类型

```typescript
// @optimus/cache-contract/src/key.ts
/** Requirement 3.1：命名空间与业务键组合成最终存储键，使用不会被业务键自然产生的分隔符并做转义 */
export function buildCacheKey(namespace: string, key: string): string;

// @optimus/cache-contract/src/errors.ts
export class ConfigurationException extends Error {}
export class CacheSerializationError extends Error {
    constructor(namespace: string, key: string, cause: unknown);
}
```

`buildCacheKey` 必须对 namespace/key 中可能出现的分隔符字符做转义，以满足
Property 9（命名空间隔离）在生成器产出包含分隔符字符的极端字符串时依然成立。

## Data Models

```mermaid
classDiagram
    class CacheEntry {
        +string namespace
        +string key
        +CacheValue value
        +number? ttlSeconds
        +Date storedAt
    }
    class CacheGetResult {
        +boolean hit
        +CacheValue? value
    }
    class CacheTtlResult {
        +boolean exists
        +number? remainingSeconds
    }
    class CacheFactoryConfig {
        +string? provider
        +unknown? providerConfig
    }
    class MemoryCacheConfig {
        +number? maxEntries
        +number? defaultTtlSeconds
    }
    class RedisCacheConfig {
        +RedisOptions|Redis connection
        +number? defaultTtlSeconds
        +number? reconnectIntervalSeconds
    }
    ICacheService ..> CacheEntry : 内部存储
    ICacheService ..> CacheGetResult : get() 返回
    ICacheService ..> CacheTtlResult : ttl() 返回
    CacheFactory ..> CacheFactoryConfig : 构造参数
    MemoryCacheService ..> MemoryCacheConfig : 构造参数
    RedisCacheService ..> RedisCacheConfig : 构造参数
```

配置来源与既有约定的对齐（Requirement 6.1）：

| 环境变量 | 作用 | 对齐的既有约定 |
|---|---|---|
| `CACHE_PROVIDER` | 选择生效实现（`memory` \| `redis` \| 自定义注册名） | 命名模式对齐 `STORAGE_PROVIDER` |
| `CACHE_DEFAULT_TTL_SECONDS` | 未指定 TTL 时的默认存活秒数 | 新增，无既有对应项 |
| `CACHE_MEMORY_MAX_ENTRIES` | Memory_Cache_Service 容量上限 | 新增 |
| `CACHE_REDIS_RECONNECT_INTERVAL_SECONDS` | Redis 断线重连尝试间隔 | 新增 |

## PBT 适用性评估

缓存的读写、TTL 过期、LRU 淘汰、命名空间隔离都是纯函数式、输入敏感、可用
不变量描述的逻辑（内存实现完全无外部依赖；Redis 实现可用内存版 ioredis
mock 替身隔离网络层）。这类逻辑正是 property-based testing 的典型适用场景，
因此本设计包含 Correctness Properties 章节。

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all
valid executions of a system—essentially, a formal statement about what the
system should do. Properties serve as the bridge between human-readable
specifications and machine-verifiable correctness guarantees.*

以下性质基于 prework 分析整理，并完成了一轮去冗余合并：`1.1` 与 `1.2`/`8.1`
（都是写入-读取往返）合并为 Property 1；`3.1` 与 `3.2`（键组合与隔离行为
不可分割）合并为 Property 9；`7.3` 与 `7.5`（健康检查方法本身与其状态迁移）
合并为 Property 15；`9.1`/`9.2`/`9.5`（注册-解析往返，及"新名称同样适用"
本身是全称量化的自然结论）合并为 Property 17。

### Property 1: 写入-读取往返一致（Set-Get Round Trip）

对任意命名空间、任意业务键、任意可 JSON 序列化的值，先写入再读取，应返回
与写入值结构等价的值。

**Validates: Requirements 1.1, 1.2, 8.1**

### Property 2: 未命中不抛异常

对任意从未写入的键，以及任意已写入但已超过其 TTL 的键，读取操作都应返回
"未命中"结果，而不抛出异常。

**Validates: Requirements 1.3**

### Property 3: 删除后必然未命中

对任意已成功写入的键，执行删除操作后立即读取，应返回"未命中"结果。

**Validates: Requirements 1.4**

### Property 4: has() 与 get() 的命中语义一致

对任意键在任意 TTL 状态下（未写入、已写入未过期、已写入已过期），
`has()` 的返回值应与同一时刻 `get()` 的 `hit` 字段保持一致。

**Validates: Requirements 1.5**

### Property 5: 批量写入等价于逐条写入

对任意一组互不冲突的 Cache_Entry，使用批量写入方法写入后，逐一读取每条
记录应返回与单独调用 `set()` 写入时等价的值。

**Validates: Requirements 1.6**

### Property 6: TTL 耗尽后必然未命中

对任意正整数 TTL 秒数和任意值，写入后将时钟推进到超过该 TTL 秒数，读取
应返回"未命中"结果。

**Validates: Requirements 2.1**

### Property 7: 未指定 TTL 时应用平台默认值

对任意在未指定 TTL 的情况下写入的键，查询其剩余存活秒数应等于当前配置的
默认 TTL 值（在时钟未推进的情况下）。

**Validates: Requirements 2.2**

### Property 8: 剩余存活时间查询的边界一致性

对任意以 TTL=N 写入且时钟推进 Δ（0 ≤ Δ < N）秒后的键，`ttl()` 应返回
"存在"且剩余秒数等于 N-Δ；对任意不存在的键，`ttl()` 应返回"不存在"标记。

**Validates: Requirements 2.3**

### Property 9: 命名空间隔离，互不覆盖

对任意两个不同的命名空间字符串（包括包含键分隔符特殊字符的极端字符串）和
任意相同的业务键，各自写入不同的值后，各自读取应返回各自写入的值，不发生
交叉覆盖或读串。

**Validates: Requirements 3.1, 3.2**

### Property 10: LRU 淘汰不变量

对任意容量上限 N 和任意长度大于 N 的写入/访问操作序列，Memory_Cache_Service
中留存的条目数量不应超过 N；按该序列的访问顺序推算应被淘汰的键必然读取为
"未命中"，最近被访问过而不应淘汰的键必然仍可读取到原值。

**Validates: Requirements 4.3**

### Property 11: 跨实例可见性（Redis）

对任意可 JSON 序列化的值，使用两个指向同一 Redis 后端（测试中使用共享的
内存态 ioredis mock）的独立 `Redis_Cache_Service` 实例，其中一个实例写入
后，另一个实例读取应返回与写入值结构等价的值。

**Validates: Requirements 5.3**

### Property 12: 非法配置值恒定降级为 Memory

对任意格式不合法的 `CACHE_PROVIDER` 取值（空字符串、纯空白字符串、
`undefined`、非字符串类型等各类变体），`Cache_Factory` 创建的实例都应是
`Memory_Cache_Service`，且不抛出异常。

**Validates: Requirements 6.2**

### Property 13: 单例幂等

对任意大于等于 2 的调用次数，同一个 `Cache_Factory` 实例多次调用 `create()`
应返回完全相同的对象引用。

**Validates: Requirements 6.3**

### Property 14: 连接不可用时读写优雅退化

对 `ICacheService` 的任意方法（`get`/`set`/`has`/`delete`/`setMany`）与任意
合法参数，当底层 Redis 连接被模拟为不可用时调用，都不应抛出未处理异常，
读取类方法应返回"未命中"结果，写入类方法应静默视为失败。

**Validates: Requirements 7.2**

### Property 15: 健康状态准确反映连接状态并可恢复

对任意"连接可用 → 中断 → 恢复"的操作序列，`healthCheck()` 应在中断期间
返回 `"degraded"`，并在恢复后的下一次检查返回 `"healthy"`。

**Validates: Requirements 7.3, 7.5**

### Property 16: 不可序列化值返回明确错误，不留假象

对任意包含循环引用（或其他不可 JSON 序列化结构）的值，`set()` 应抛出
`CacheSerializationError`，且此后对同一键调用 `has()`/`get()` 不应表现出
"已存储"的假象（`has()` 为 `false`，`get()` 为未命中）。

**Validates: Requirements 8.2**

### Property 17: 注册-解析往返

对任意 Registration_Name 与任意 Provider_Factory_Function，注册后立即以
同一名称解析，应返回同一个函数引用；对任意从未注册过的 Registration_Name，
解析应返回"未注册"标记（`undefined`）。

**Validates: Requirements 9.1, 9.2, 9.5**

### Property 18: Factory 严格通过 Registry 分派

对任意注册进 `Cache_Provider_Registry` 的名称与对应工厂函数，将
`CACHE_PROVIDER` 配置为该名称后，`Cache_Factory.create()` 返回的实例必须
正是该工厂函数的产出（而非任何硬编码分支产出的实例）。

**Validates: Requirements 9.6**

### Property 19: 未注册名称必然抛出明确配置错误

对任意未曾注册过的 Registration_Name 字符串（排除 `memory`/`redis` 等已知
名称），将 `CACHE_PROVIDER` 配置为该名称后调用 `create()`，必须抛出
`ConfigurationException`，且不会静默返回 `Memory_Cache_Service` 实例。

**Validates: Requirements 9.7**

## Error Handling

| 场景 | 触发条件 | 处理方式 | 对应需求 |
|---|---|---|---|
| 配置值格式不合法 | `CACHE_PROVIDER` 为空字符串/空白/非字符串 | 记录 warn 日志，回退到 `memory` | 6.2 |
| 配置值未注册 | `resolve(providerName)` 返回 `undefined` | 抛出 `ConfigurationException`，终止启动 | 9.7 |
| Provider 构造失败 | 工厂函数执行时抛异常（如 Redis 初次连接失败） | 记录 error 日志，降级创建 Memory 实例 | 7.1 |
| Redis 运行期连接中断 | 读写操作时连接不可用 | 不向调用方抛异常，读返回未命中/写视为失败，`healthCheck()` 报告 `degraded` | 7.2, 7.3 |
| Redis 重连 | 断线后按固定间隔重试 | 成功后 `healthCheck()` 恢复 `healthy` | 7.4, 7.5 |
| 值不可序列化 | `set()` 传入含循环引用等结构 | 抛出 `CacheSerializationError`，不写入任何数据 | 8.2 |

所有异常类型（`ConfigurationException`、`CacheSerializationError`）从
`@optimus/cache-contract` 导出，供 Host Application 捕获并区分处理。

## Testing Strategy

**PBT 适用性**：本设计包含 Correctness Properties 章节，因此下列每条 Property
均对应一个独立的 property-based test。

- **属性测试库**：`fast-check`（TypeScript 生态标准选择），采用与仓库现有
  独立包一致的 `node --test` 运行方式（对齐 `server-sdk`/`platform-client`
  的 `scripts.test`），不自行实现随机化框架。
- **最小迭代次数**：每个属性测试配置 `numRuns: 100`。
- **标签格式**：每个属性测试用注释标注
  `// Feature: cache-provider-abstraction, Property N: <property 标题>`。
- **共享契约测试套件**：19 个 Property 中，Property 1–9、Property 12–13、
  Property 16–19 针对 `ICacheService` 接口本身的通用行为，与具体实现无关。
  这些测试写成一个参数化的共享套件（接受一个 `ICacheService` 工厂函数作为
  输入），分别用 `MemoryCacheService` 和（基于 mock 连接的）
  `RedisCacheService` 各跑一遍，形成对 Requirement 5.2（"Redis 实现与
  Memory 实现遵循相同接口契约"）的验证方式，而不是为 5.2 单独写性质。
  Property 10（LRU）仅适用于 Memory 实现；Property 11、14、15 仅适用于
  Redis 实现。
- **Redis 测试替身**：Property 11、14、15 使用内存态的 ioredis mock（例如
  `ioredis-mock`，或针对本设计封装的最小化伪连接对象），不依赖真实 Redis
  网络连接，保持测试低成本、可重复。

**单元测试与集成测试**（覆盖 prework 中标记为 example/edge-case 的项）：

- Requirement 4.1/5.1：给定 `CACHE_PROVIDER=memory`/`redis`/未配置，验证
  `Cache_Factory` 创建出的实例类型。
- Requirement 4.2：验证 `CACHE_MEMORY_MAX_ENTRIES` 未配置时应用平台默认值。
- Requirement 4.4：创建一个新的 `MemoryCacheService` 实例，验证其初始为空
  （模拟"进程重启后状态清空"）。
- Requirement 6.1：验证读取的环境变量名为 `CACHE_PROVIDER`。
- Requirement 7.1、7.4：模拟 Redis 连接失败/断线场景各 1-2 个具体用例，
  验证降级与重连调度行为（不适合 100 次随机化，属于确定性场景验证）。
- Requirement 9.3、9.4：验证 `resolve("memory")`/`resolve("redis")` 能取到
  可用的工厂函数并成功构造实例。
- Requirement 10.2、10.3：验证 `@optimus/cache-contract`、`@optimus/cache-redis`
  的 `package.json` 字段（`name`/`main`/`types`/`publishConfig`/
  `workspace:*` 依赖）符合模板。
- `optimus-api` 侧的装配集成测试（后续消费方 Spec 范围之外，仅验证本 spec
  交付的装配本身能跑通）：应用启动时依赖注入能取得一个可用的 `ICacheService`
  单例。

**测试任务不作为独立任务**：所有测试任务将作为对应实现任务的子任务，在
tasks.md 中标记为可选（`*`）。

## 与 `IStorageService`/`StorageFactory` 四要素对照

| 要素 | `IStorageService`/`StorageFactory`（现状） | `ICacheService`/`Cache_Factory`（本设计） |
|---|---|---|
| ① 内置默认实现，保证开箱即用 | `MemoryStorageService`（仅限测试环境使用，生产环境不允许） | `Memory_Cache_Service`（无环境限制，是生产环境的合法默认值，非仅测试用途） |
| ② 开发者可注册自己的实现，不改业务代码 | ❌ 不成立——`StorageProvider` 是封闭联合类型，新增实现必须修改平台源码里的 `switch` 分支（历史欠账，文档 §10.3） | ✅ 成立——`Cache_Provider_Registry.register()` 对任意名称开放，`Cache_Factory` 不含封闭分支 |
| ③ 配置驱动切换 | `STORAGE_PROVIDER` 环境变量 | `CACHE_PROVIDER` 环境变量，命名模式对齐 |
| ④ 健康检查 + 降级兜底 | 仅有降级（`createFallbackService`，构造失败时兜底到默认 MinIO 配置），无运行时健康检查方法 | 降级（构造失败兜底到 Memory）+ 运行时健康检查方法 `healthCheck()`，且能反映恢复后的状态迁移 |
| （额外）接口与实现的物理位置 | ❌ 不成立——`IStorageService` 定义在 `optimus-api/src/system/oss/interfaces/` 内，不是独立包（历史欠账，文档 §11.2） | ✅ 成立——`ICacheService`、`Cache_Provider_Registry` 发布为独立包 `@optimus/cache-contract` |

结论：本设计在①③两项与 OSS 样板保持一致的形状，并在②④两项及"接口物理
位置"这一额外维度上修正了 OSS 已被定性为历史欠账的两点做法，作为后续 Spec
2/3/5/6/7 应参照的完整样板。

---

## 范围修正：跨服务访问（Cache_Service_Endpoint / Remote_Cache_Service）

对应 requirements.md 的 Requirement 11-13。第一轮设计交付的所有组件不变，
本节只新增"微服务如何消费"这一层。

### 为什么不是"各自 import"

第一轮设计的隐含假设是：`@optimus/cache-contract`/`@optimus/cache-redis`
发布成独立 workspace 包之后，任何微服务都可以 `import` 它、自己
`new CacheFactory({...}).create()`。这在**技术上**成立（包本身零框架依赖，
谁都能装），但和"基座提供能力、微服务是消费者"的架构原则冲突——细节见
requirements.md 的"范围修正"一节。修正后，`CacheFactory`/
`CacheProviderRegistry` 只由 `optimus-api` 一个进程调用；其它微服务改用
本节新增的 `RemoteCacheService`。

### 架构图

```mermaid
graph TB
    subgraph "optimus-api（Host_Application，唯一直接调 CacheFactory 的角色）"
        CF["CacheFactory.create()<br/>本地 ICacheService 实例<br/>(memory 或 redis，由 optimus-api 自己的 CACHE_PROVIDER 决定)"]
        EP["CacheServiceEndpoint<br/>(/service/cache/*)<br/>service token 鉴权 + cache:read/cache:write 授权<br/>+ Service_Scoped_Namespace 隔离"]
        EP -->|"同一个本地实例，转发读写"| CF
    end

    subgraph "@optimus/cache-remote（新增，独立包）"
        RC["RemoteCacheService<br/>implements ICacheService<br/>自注册为 &quot;remote&quot;"]
    end

    subgraph "Consumer_Service（partner-service / marketing-service）"
        BIZ["业务代码<br/>只认 ICacheService 接口"]
        BIZ -->|"CACHE_PROVIDER=remote"| RC
    end

    RC -->|"HTTP + Bearer service token"| EP

    style CF fill:#e8f5e9
    style EP fill:#fff3e0
    style RC fill:#e8f5e9
```

关键点：`RemoteCacheService` 和 `MemoryCacheService`/`RedisCacheService`
地位对等——都是 `ICacheService` 的一种实现，都通过 `CacheProviderRegistry.
register()` 自注册。业务代码写法完全不变，唯一区别是 `CACHE_PROVIDER` 配的
是 `"memory"`、`"redis"` 还是 `"remote"`。

### `Cache_Service_Endpoint`（`optimus-api` 侧）

复用本仓库已有的跨服务鉴权范式（与 `platform-user-profile-query` 同构，
详见其 `user-profile-query.controller.ts`/`.module.ts`）：

```typescript
// optimus-api/src/system/cache/cache-service.controller.ts（设计层面的接口形状，
// 不是最终的 NestJS 语法约束——实现阶段照抄 user-profile-query 的写法）
@Controller("service/cache")
@UseGuards(ServiceGrantGuard)
class CacheServiceController {
    // 六个操作对应 Requirement 11.1：
    // POST get / has / ttl   —— @RequireGrant("cache:read")
    // POST set / set-many / delete —— @RequireGrant("cache:write")
    // 均要求 @ServiceAuth()（只认 service token）

    // Requirement 12.1/12.2 的核心：前缀只能来自身份验证结果
    private scopedNamespace(callerServiceKey: string, callerNamespace: string): string {
        return buildCacheKey(callerServiceKey, callerNamespace); // 复用第一轮已有的 buildCacheKey
    }
}
```

请求/响应用 POST + JSON body（不是 `GET /:namespace/:key`）：`namespace`/`key`
是任意字符串，可能包含对 URL path 不友好的字符（`/`、`:` 等），`buildCacheKey`
本来就是为"任意字符串安全组合"设计的，body 传参更安全。

`healthCheck()`（Requirement 7.3）不在 Endpoint 上暴露（Requirement 11.5）：
那是 `optimus-api` 自己的运维关注点，不是 Consumer_Service 需要的能力。

### `Service_Scoped_Namespace` 的隔离机制（对应 Requirement 12）

```
最终存储 namespace = buildCacheKey(callerServiceKey, callerNamespace)

callerServiceKey  ← 来自 service token 校验结果（ServiceGrantGuard 写入
                     request.service.key），调用方无法在请求体/请求头的任何
                     字段里影响这个值
callerNamespace   ← 调用方在请求体里传的字符串，可以是任意值（如 "route-table"）
```

即便两个不同的 Consumer_Service 都传 `namespace: "route-table"`，最终存储键
也天然不同（`buildCacheKey("partner-service", "route-table")` 与
`buildCacheKey("marketing-service", "route-table")` 不相等）——隔离是这两层
`buildCacheKey` 组合的必然结果，不依赖任何一方"自觉遵守命名约定"。

### `RemoteCacheService`（`@optimus/cache-remote` 包）

```typescript
export interface RemoteCacheConfig {
    baseUrl: string;      // optimus-api 地址，如 http://optimus-api:8084/api
    serviceKey: string;   // 本服务在服务目录里的 key，如 "partner-service"
    serviceTokenSecret?: string;
    timeoutMs?: number;
}

export class RemoteCacheService implements ICacheService {
    // 内部用 @optimus/server-sdk 的 getServiceToken(serviceKey) 本地签发短期
    // service token（不依赖平台在线才能拿到 token），再以
    // Authorization: Bearer <token> 调 Cache_Service_Endpoint。
    //
    // 优雅退化（Requirement 13.3，对应 Requirement 7.2 同一契约）：
    // - get/has/ttl：网络失败或非 2xx 响应 → 视为未命中/不存在，不抛异常
    // - set/setMany/delete：网络失败或非 2xx 响应 → 静默视为失败，不抛异常
    // - 例外：value 不可 JSON 序列化时，本地序列化阶段就应抛 CacheSerializationError
    //   （不需要发出请求才能发现），与 Requirement 8.2 一致
}

CacheProviderRegistry.register("remote", (config) => new RemoteCacheService(config as RemoteCacheConfig));
```

不放进 `@optimus/server-sdk`——那个包"刻意零依赖，供外部团队独立安装"（见其
文件头注释），不该为了一个 HTTP 缓存客户端引入 `ICacheService` 这个新概念。
`@optimus/cache-remote` 依赖 `@optimus/cache-contract`（拿 `ICacheService`
类型与 `buildCacheKey`）与 `@optimus/server-sdk`（拿 service token 签发能力），
组合两者。

### 服务目录：`cache:read`/`cache:write` 两个 Cache_Grant

不做更细粒度的按 namespace 授权——隔离已经由 Requirement 12 的
Service_Scoped_Namespace 机制强制做到，Cache_Grant 只回答"这个服务能不能用
缓存能力"这个粗粒度问题，与 `user-profile-query:read-basic`/`read-full` 那种
"按数据敏感度分级"不是同一类问题，不需要照搬两档设计。

### 新增 Correctness Properties

延续第一轮 19 条性质的编号：

#### Property 20: 身份前缀不可被请求参数覆盖

对任意调用方在请求体里能够构造出的字符串（包括恰好等于另一个真实
Service_Key 的字符串），Cache_Service_Endpoint 最终使用的
Service_Scoped_Namespace 前缀段必须等于**该请求的 Service_Token 验证结果**，
不等于请求体里的任何字段值。

**Validates: Requirements 12.1, 12.2**

#### Property 21: 跨服务隔离，互不可见

对任意两个不同的 Service_Key 与相同的 Cache_Namespace/业务键组合，各自写入
不同的值后，各自通过 Cache_Service_Endpoint 读取应只返回自己写入的值；以
Service_Key A 的身份读取 Service_Key B 从未写入过的组合，必须返回"未命中"。

**Validates: Requirements 12.3, 12.4**

#### Property 22: 未持有 Cache_Grant 必然被拒绝

对任意不持有 `"cache:read"` 的 Service_Key 调用读类接口、或不持有
`"cache:write"` 的 Service_Key 调用写类接口，Cache_Service_Endpoint 必须
拒绝该请求，且底层 Cache_Service 上不产生任何读写副作用。

**Validates: Requirements 11.3, 11.4**

#### Property 23: Remote_Cache_Service 网络故障时的优雅退化

对 `RemoteCacheService` 的任意方法与任意合法参数，当对 Cache_Service_Endpoint
的 HTTP 调用因网络故障或非 2xx 响应而不可用时调用，都不应抛出未处理异常，
读取类方法应返回"未命中"/"不存在"结果，写入类方法应静默视为失败。

**Validates: Requirements 13.3**

### Error Handling（新增部分）

| 场景 | 触发条件 | 处理方式 | 对应需求 |
|---|---|---|---|
| 未持有 Service_Token | Cache_Service_Endpoint 收到非服务身份的调用 | 拒绝，401 | 11.2 |
| 未持有所需 Cache_Grant | 持有 Service_Token 但服务目录里没有对应 grant | 拒绝，403，不执行读写 | 11.3, 11.4 |
| value 不可序列化（跨服务） | Consumer_Service 通过 set/set-many 传入不可 JSON 序列化的值 | Cache_Service_Endpoint 返回明确错误（400），不是 500 | 8.2 |
| Remote_Cache_Service 网络故障 | HTTP 调用超时/连接失败/非 2xx | 读操作视为未命中，写操作静默失败，不抛异常 | 7.2, 13.3 |

### Testing Strategy（新增部分）

- Property 20、21、22：写在 `optimus-api` 的 `CacheServiceController` 单测里，
  按本仓库既有惯例**直接 `new Controller(mockCacheService)` 构造后调用方法**，
  不为了测这段逻辑去编译一整棵 NestJS `TestingModule`（`ServiceGrantGuard`
  的鉴权/授权逻辑本身已有独立的
  `shared/guards/__tests__/service-grant.guard.spec.ts` 覆盖，不需要在
  Cache 这边重复验证 Guard 内部实现，只需验证"给定 `req.service.key`，
  最终读写命中的是不是预期的隔离命名空间"）。
- Property 23：复用 `cache-service-contract.suite.ts` 里已有的"共享
  `ICacheService` 契约测试套件"骨架思路，针对 `RemoteCacheService` 单独写
  （mock `fetch`，不需要真起一个 `optimus-api` 实例）。
- 端到端验证：已执行，不是"建议做"。`examples/infra-demo/`（本地起真实
  `optimus-api` + 真实 `RemoteCacheService`，不是 mock 对 mock）验证了
  `set()`/`get()`/`has()`/`delete()`、跨服务隔离、未登记服务身份的拒绝。
  这一步在真实联调时挖出一个单测完全没测出来的 bug：`has()` 命中为 `false`
  时被 `ResultData` 的 `data || null` 坍缩成 `null`——controller 单测和
  `cache-remote` 单测各自 mock，两边都没有真的验证过"命中为 false 时响应体
  确实是 false"，因为 `cache-remote` 的假 HTTP 服务端没有复刻 `ResultData`
  这个具体行为。已修复（`has()` 改为返回 `{ exists }` 对象，不是裸
  boolean），并补了回归单测。详见 `tasks.md` 任务 20。

### 未来方向（暂缓，不在本 spec 范围内）

讨论中提出过"能否让外部团队像注册服务一样，把自己的缓存后端注册进
`CacheProviderRegistry`，供其它微服务消费"（Open Service Broker API 式的
Broker/Catalog 模式）。**明确记录为未来方向，本 spec 不做**——现在只有
`memory`/`redis` 两个内置实现，没有第二个真实的"外部团队想接自己后端"的
需求，属于典型的"技术上可以就做"式过度设计。完整分析（业界先例、本仓库
已有的雏形、触发前必须先解决的信任边界、触发条件）记在
`docs/INFRASTRUCTURE_ABSTRACTION.md` §十三，不在此重复。
