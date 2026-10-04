# 基础设施能力抽象 — 现状盘点与目标架构

> 定位：现状与目标范围文档，不是所有能力已完成的声明。实际交付看正式规范与归档任务，当前未完成项看 [TASKS](../TASKS.md)。

> 分析文档，非实施四件套。作为后续 openspec 变更（能力抽象相关）的基线参考。
> 分析时间：2026-09-14。所有"现状"结论均来自实际读代码核实，不是推断。
> 与其它文档的关系：`ARCHITECTURE.md` 描述的是**业务分层**（L0/L1/L2）；本文档
> 描述的是 L1 内部**基础设施能力**该如何从"具体产品写死"变成"接口 + 可插拔实现"。
> 两者正交——本文档谈的抽象发生在 L1 内部，不改变 L0/L1/L2 的依赖方向规则。
> 与 [`PLATFORM_CAPABILITY_REQUIREMENTS.md`](./PLATFORM_CAPABILITY_REQUIREMENTS.md)
> 的分工：那份文档定义"要不要做、目标是什么"（需求基线草案）；本文档定义"现在做到
> 哪、具体怎么做"（现状盘点 + 已拍板的 7 个 Spec 路线图，含进度追踪）。范围有重叠，
> 进度以本文档为准。

---

## 一、为什么要做这件事

**目标不是"重构成更优雅的代码"，是两个具体诉求：**

1. **可插拔多实现** —— 平台定义能力接口 + 内置默认实现，开发者/运维方可以接入
   或替换自己的实现（换数据库厂商、换认证方式、换缓存后端），不用改业务代码。
2. **真正的高可用** —— 当前"能跑"是因为项目还没有水平扩容过。多实例部署会
   立刻暴露一批隐藏的单点假设（进程内内存态限频、无跨实例缓存、单实例数据库
   无冗余、WebSocket 广播不跨实例）。

这两个诉求经常被混为一谈，但**抽象成接口本身不会自动带来高可用**——换成
Provider 模式，MinIO 仍然可以是单实例。分析时必须把两者分开看：
"该不该抽象成多实现" 和 "当前是不是单点/有 HA 缺口" 是两条独立的判断轴。

---

## 二、现状盘点：能力 × 默认实现 × 抽象程度 × HA 缺口

逐项结论均来自读代码核实，文件路径附在表后。

| # | 能力 | 当前默认实现 | 抽象程度 | 高可用缺口 |
|---|---|---|---|---|
| 1 | **对象存储 OSS** | MinIO（dev）/ Aliyun OSS（prod）| ✅ **已达标**：`IStorageService` 接口 + `StorageFactory` 按 `STORAGE_PROVIDER` 配置切换 + 降级兜底 | 无（对象存储的高可用由外部服务自己的集群能力提供，抽象层不需要管）|
| 2 | **数据库** | MySQL 8 | ❌ `type: "mysql"` **字面量硬编码**在 `app.module.ts` | 单实例、无读写分离、无自动故障切换；`PoolKeepaliveService`（"连接池医生"）是探测+重建的**打补丁式**自愈，不是真高可用；`DATABASE_USERNAME=root` 全服务共用同库，隔离也是缺口 |
| 3 | **身份认证** | 自研 JWT（Passport `jwt` 策略 + 自己的 `AuthService`/`UserService` 校验账号密码）| ❌ **自研实现，非可插拔**，没有对接第三方身份源（Supabase/Auth0/OIDC）的接口层 | `optimus-api` 是认证中心，本身单点——它挂了全平台鉴权跟着死。这个问题比"要不要接 Supabase"更根本 |
| 4 | **限频（Rate Limit）** | 进程内 `Map` + 手写时间窗口算法，**6 个 controller 各写一份**（auth-introspect / ai / environment / public-i18n / public-api-routes / public-zone-routes）| ❌ **重复硬编码**，无接口 | 单进程内存态：**水平扩容多实例后限频形同虚设**（各实例各算各的，攻击者绕负载均衡就能绕过）；重启即清零 |
| 5 | **缓存层** | **完全没有这一层**。`server-sdk` 的 `introspect()` 结果缓存、C 端代理的路由表缓存，都是各处各自的进程内存 `Map`/变量 + TTL | ❌ 不存在统一抽象 | 多实例部署后缓存互不可见，命中率随实例数上升而下降。**这是限频、跨实例会话、实时广播的共同前提**——不先有缓存层，后三项没法真正解决 |
| 6 | **日志** | log4js，`import * as Log4js` 直接散布在 `main.ts`/`log4j.util.ts` 等文件 | ❌ **库耦合，非接口** | 对高可用本身影响较小，但多实例部署下日志分散在各容器本地文件，没有集中化输出适配（ELK/Loki 之类） |
| 7 | **错误监控** | Sentry SDK，`import * as Sentry` 散布在 5+ 处（`instrument.ts`/`main.ts`/`sentry-typeorm-logger.ts`/`typeorm-error-handler.ts`/`shared/libs/sentry-logger.service.ts`）| ❌ **库耦合，非接口**，换监控平台要改 5 处 | 依赖单一 SaaS 且无降级路径——Sentry 挂了/超额，错误静默丢失，故障发生时"能不能第一时间知道"没有兜底 |
| 8 | **实时通信 WebSocket** | `large-uploadfile.gateway.ts`，单进程 Socket.io gateway，**未见 Redis adapter** | ❌ **单实例假设写死** | 多实例部署下连接状态不共享：用户连到实例 A，从实例 B 广播的消息 A 上的用户收不到——水平扩容 Node 服务最常见的坑之一 |
| 9 | **权限判定** | `@optimus/permission` 纯函数，四处同源 | ➖ 已足够好，无状态、天然无 HA 问题 | 无需处理 |
| 10 | **服务间身份** | 自研 HKDF 派生密钥 + HS256 JWT | ➖ **有意不抽象**：信任模型的核心正是"平台自己签发、不假手外部"，抽象反而削弱安全保证 | 与 #3 共享同一个单点问题（`optimus-api`）|

**核心文件位置（供实施时直接定位）：**

```
已达标样板：
  packages/optimus-api/src/system/oss/interfaces/storage.interface.ts   ← IStorageService
  packages/optimus-api/src/system/oss/factory/storage.factory.ts        ← StorageFactory
  packages/optimus-api/src/system/oss/{minio,aliyun-oss,memory-storage}.service.ts

数据库硬编码点：
  packages/optimus-api/src/app.module.ts                                ← `type: "mysql"` 字面量
  packages/optimus-api/src/shared/database/pool-keepalive.service.ts    ← 连接池医生（打补丁式自愈）

auth 自研实现：
  packages/optimus-api/src/system/auth/auth.module.ts
  packages/optimus-api/src/system/auth/auth-introspect.controller.ts

限频重复实现（6 处）：
  packages/optimus-api/src/system/auth/auth-introspect.controller.ts
  packages/optimus-api/src/system/ai/ai.controller.ts
  packages/optimus-api/src/system/environment/environment.controller.ts
  packages/optimus-api/src/system/i18n/public-i18n.controller.ts
  packages/optimus-api/src/system/service-ops/public-api-routes.controller.ts
  packages/optimus-api/src/system/service-ops/public-zone-routes.controller.ts

日志/监控耦合点：
  packages/optimus-api/src/shared/libs/log4js/log4j.util.ts
  packages/optimus-api/src/instrument.ts
  packages/optimus-api/src/shared/database/{sentry-typeorm-logger,typeorm-error-handler}.ts
  packages/optimus-api/src/shared/libs/sentry-logger.service.ts

WebSocket：
  packages/optimus-api/src/system/ws/large-uploadfile.gateway.ts
```

**这张表说明一个规律**：除了 OSS，其余能力全部是"某个具体产品的名字/写法
直接嵌进业务代码"，不是"一个能力接口、该产品只是其中一种实现"。auth 耦合的
不是"JWT 认证"这个概念，是"这一套自己写的 `UserService` 校验逻辑"；数据库
耦合的不是"关系型数据库"这个概念，是字符串字面量 `"mysql"`。

---

## 三、目标架构：现状 vs 抽象后

```
┌──────────────────────────────────────────────────────────────────────────┐
│                    现状：能力 = 具体产品，写死在业务代码里                        │
├──────────────────────────────────────────────────────────────────────────┤
│                                                                            │
│   optimus-api / partner-service / marketing-service（各自业务代码）         │
│        │            │                  │             │           │      │
│        ▼            ▼                  ▼             ▼           ▼      │
│   ┌─────────┐  ┌──────────┐   ┌──────────────┐  ┌─────────┐  ┌────────┐ │
│   │Passport │  │TypeORM   │   │进程内 Map     │  │log4js   │  │Sentry  │ │
│   │JWT 自研 │  │"mysql"   │   │(限频/缓存各写  │  │直接 import│ │直接 import│ │
│   │逻辑     │  │字面量     │   │一份，6 处重复) │  │         │  │5+ 处   │ │
│   └─────────┘  └──────────┘   └──────────────┘  └─────────┘  └────────┘ │
│        │            │                  │             │           │      │
│        ▼            ▼                  │             ▼           ▼      │
│    (唯一实现)    MySQL 单实例         (唯一实现，     本地文件    Sentry SaaS│
│                 无读写分离           无持久化)                            │
│                                                                            │
│   例外 ↓ ── 只有 OSS 做对了 ──────────────────────────────────────────    │
│   ┌────────────────────────────────────────────────────────────┐         │
│   │  IStorageService (接口) → StorageFactory (按配置选实现)        │         │
│   │        ├─ MinioService     ├─ AliyunOssService   ├─ Memory   │         │
│   └────────────────────────────────────────────────────────────┘         │
└──────────────────────────────────────────────────────────────────────────┘

                                    │
                                    │  把 OSS 这套模式（接口 + 工厂 + 多实现 + 降级）
                                    │  推广到其余能力
                                    ▼

┌──────────────────────────────────────────────────────────────────────────┐
│                目标：能力接口层 + 可插拔 Provider（对齐 OSS 模式）              │
├──────────────────────────────────────────────────────────────────────────┤
│                                                                            │
│   业务代码只依赖接口，不知道背后是谁 ↓                                        │
│                                                                            │
│   ┌────────────┐ ┌────────────┐ ┌────────────┐ ┌────────────┐ ┌────────┐ │
│   │IAuthProvider│ │IDataSource │ │ICacheProvider│ │IRateLimiter│ │ILogger │ │
│   └─────┬──────┘ └─────┬──────┘ └─────┬──────┘ └─────┬──────┘ └───┬────┘ │
│         │              │              │              │            │      │
│    ┌────┼────┐    ┌────┼────┐    ┌────┼────┐   (依赖 Cache)   ┌────┼────┐│
│    ▼    ▼    ▼    ▼    ▼    ▼    ▼    ▼    ▼                 ▼    ▼    ▼│
│  自研  Supa- Auth0 MySQL Postg Cloud  Redis Memcached 内存LRU Pino Winston云│
│  JWT   base       (现状) reSQL  RDS   (推荐)                    日志服务  │
│                                                                            │
│   ┌────────────┐ ┌────────────┐ ┌──────────────────────┐                 │
│   │IErrorReport│ │IStorageProv│ │IRealtimeBroadcast     │                 │
│   └─────┬──────┘ │ (已达标)   │ └─────┬────────────────┘                 │
│         │         └────────────┘       │                                  │
│    ┌────┼────┐                    ┌────┼────┐                            │
│    ▼    ▼    ▼                    ▼    ▼    ▼                            │
│  Sentry Bugsnag 自建           Socket.io  Socket.io    Pusher            │
│                                 单实例   +Redis适配器                      │
│                                                                            │
│   贯穿全部 Provider 的统一契约（对齐 OSS 已验证的四要素）：                    │
│   ① 平台内置一个默认实现（保证 out-of-box 能跑）                             │
│   ② 开发者可注册自己的实现（implements 接口即可，不改业务代码）                 │
│   ③ 通过配置/环境变量选择激活哪个（对齐 `STORAGE_PROVIDER` 的模式）           │
│   ④ 健康检查 + 降级兜底（OSS 已有 `createFallbackService`，其余待补）         │
└──────────────────────────────────────────────────────────────────────────┘
```

### 图中几个容易被忽略但重要的点

1. **缓存层画在中间，是因为它是限频、跨实例会话、实时通信广播的共同地基。**
   如果这三项各自单独抽象、不统一依赖缓存层接口，会重复建设三次"要不要用
   Redis"的决策，且三套实现之间大概率不一致。

2. **数据库这条线的箭头有两层独立含义，不要混为一谈：**
   - `IDataSource` 接口解决的是"换数据库引擎不改业务代码"（选型自由）
   - 真正的高可用短板是**当前单实例无冗余**——换成 PostgreSQL 一样是单点。
     这是部署形态决策（副本/读写分离），不是代码抽象能单独解决的问题。

3. **auth 这条线有一个未拍板的歧义，需要在写设计文档前先定：**
   如果目标是"允许开发者接自己的用户库/SSO"，`IAuthProvider` 接口 + 自研实现
   作为默认值是对的；但如果目标是"接入 Supabase 当身份源"，要注意 Supabase
   的用户体系和当前平台自己的 `op_sys_user` 表是**两套身份模型**——接口设计
   必须先回答"身份的事实源在哪"，这不是套一层接口就能解决的。见第五节。

4. **服务间身份（HKDF + service token）没有画进"可插拔"里**，因为它是信任
   模型的核心机制，特意选择不依赖外部服务；抽象反而会削弱安全保证。

---

## 四、优先级排序

不是所有"没抽象的能力"都同等重要。判据是"抽象后能不能解决实际的高可用短板"，
不是"值不值得做"（表面上都值得做）。

| 顺序 | 能力 | 理由 |
|---|---|---|
| 1 | **缓存层（新建）** | 限频、会话、跨实例状态共享全部要靠它兜底，是其余几项的地基。不先做这个，后面几项无从谈起 |
| 2 | **限频机制重构** | 从进程内 `Map` 迁到基于缓存层的实现，否则水平扩容当天限频失效——这是当前唯一一个"一扩容就立刻炸"的缺口 |
| 3 | **数据库高可用认知升级** | 从"连接池医生打补丁"升级到读写分离/故障切换；接口抽象是顺带的，物理形态才是重点 |
| 4 | **WebSocket 跨实例广播** | 只有 `large-uploadfile.gateway.ts` 真的要多实例部署时才紧迫，可以排后面 |
| 5 | **日志 / 错误监控抽象** | 对可观测性重要，但不直接决定"能不能水平扩容"，优先级最低 |

**一个更根本的问题，比表里任何一项都重要**：`optimus-api` 本身是单点——
它同时是认证中心和服务目录宿主（`ARCHITECTURE.md` 也承认"是唯一不能拆的
那个"）。讨论基础能力高可用，如果不同时讨论 `optimus-api` 自身能不能多实例
部署（当前它是不是无状态、能不能塞多个实例在负载均衡后面），就只是在处理
枝节。**这个问题应该在第 1、2 项动工前先有答案**，否则缓存层和限频做完，
`optimus-api` 挂了平台还是全灭。

---

## 五、开放问题（写设计文档前需要拍板）

1. **auth 抽象的目标是什么？** 二选一，会导向完全不同的接口形状：
   - (a) 仅允许"换一套自己的用户库/校验逻辑"，身份事实源仍在平台自己的
     `op_sys_user`/`op_biz_client_user` 表 —— 相对简单，`IAuthProvider` 只是
     把现有 `AuthService`/`ClientUserService` 的方法收敛成接口
   - (b) 允许接入外部身份服务（Supabase/Auth0/OIDC）作为**事实源** —— 需要
     先回答：外部身份服务签发的用户 ID 如何映射到平台内部的权限码体系？
     `introspect` 的三分支（admin/client/service）要不要变成四分支？

2. **数据库抽象的目标是什么？** 同样二选一或都要：
   - (a) 多实现可切换（MySQL/PostgreSQL/云 RDS 均可选）
   - (b) 隔离强制（每服务独立 DB 账号/库，把"禁止跨业务 JOIN"从应用层约定
     变成物理强制）—— `ROADMAP.md` §八已把这条列为"加固项"

   **方向 (a) 已完成交付**：`@optimus/database-config`（`packages/database-config/`）
   已落地，`createDatabaseConfig()` 按 `DATABASE_PROVIDER` 环境变量
   （`mysql`/`postgresql`/`sqlite`，非法值回退 mysql）组装 TypeORM 配置，
   `optimus-api`/`partner-service`/`marketing-service` 三个服务的
   `app.module.ts` 均已改为调用这个共享工厂（顺带修复了 `marketing-service`
   缺失连接池调优配置的历史漂移）。新增"零配置回退"：`DATABASE_PROVIDER`
   和 `DATABASE_HOST` 都未设置时自动回退到内置 SQLite（判定只看两个环境
   变量是否存在，不做任何连接尝试，不会被"偶尔连不上"误判成"没配置"）。
   `optimus-api` 28 个 entity 的列类型兼容性审计（`column-audit.md`）已
   完成并据此迁移：21 个 JSON 字段迁移到 `simple-json`、10 个 ENUM 字段
   迁移到 `simple-enum`、3 个 TINYINT 布尔字段迁移到 `boolean`；2 个原本
   因依赖 MySQL 原生 JSON 查询函数被判定"高风险"的字段
   （`I18nEntryEntity.translations`/`DictionaryEntity.value`）后来也完成
   迁移到 `simple-json`，配套重写了 `listEntries()`/`validateUniqueness()`
   两处查询逻辑（DB 层查询改为应用层全量拉取+过滤，接受这个性能特征变化）
   并补齐了单测。`UserEntity` 的 3 个字段（`status`/`isDeleted`/`type`）
   因涉及跨前后端数值契约，经用户确认维持 `tinyint` 现状不动（`tinyint`
   本身不受列类型改造影响，SQLite/MySQL/PostgreSQL 都原生支持）。三个服务
   的全部 entity（`optimus-api` 28 个、`partner-service` 6 个、
   `marketing-service` 3 个）已完成 `timestamp`→`datetime`、
   `enum`→`simple-enum`、`json`→`simple-json`、`longtext`→`text` 四类列
   类型改造，PostgreSQL 端到端验证（此前因本地 Docker 代理配置残留失败，
   已修复后重跑通过）与真实三服务零配置回退到 SQLite 的启动验证均已跑通
   （详见下方"SQLite AUTOINCREMENT 兼容性修复"）。NoSQL（MongoDB）仍如
   原计划排除在外，作为独立方向记录，不与 Spec 5 合并。**方向 (b)
   （隔离强制）本轮不做，维持暂缓**，设计与现状审计保留在
   `.kiro/specs/database-resilience-abstraction/` 的 requirements.md/design.md
   "未来方向（暂缓）"一节，触发条件已写明，未受本轮交付影响。

   **SQLite AUTOINCREMENT 兼容性修复（真实 bug，三服务零配置回退到 SQLite
   时发现）**：三个服务几乎所有 entity 的自增主键都写成
   `@PrimaryGeneratedColumn({ type: "bigint" })`（或 `"int"`/`"tinyint"`
   等数值类型别名字符串）。TypeORM 0.2.x 的 sqlite driver
   （`AbstractSqliteDriver.normalizeType()`）只对 JS 原生 `Number` 类型
   做 `integer` 归一化，遇到字符串 `"bigint"` 会原样透传成列的 SQL 类型，
   生成 `"id" bigint PRIMARY KEY AUTOINCREMENT`——但 SQLite 的语法规则是
   `AUTOINCREMENT` 只能加在字面类型正好是 `INTEGER` 的主键列上，于是
   `synchronize` 建表阶段直接报
   `SqliteError: AUTOINCREMENT is only allowed on an INTEGER PRIMARY KEY`，
   三个服务在零配置回退到 SQLite 时全部无法真正启动（此前的 Spec 5
   SQLite 端到端验证意外选用了没有显式指定主键类型的
   `DictionaryCollectionEntity` 作为样本，绕过了这个系统性问题，导致
   长期未被发现）。

   修复方案（`packages/database-config/src/database-config.sqlite-primary-key-fixup.ts`）：
   在 `createDatabaseConfig()` 的 sqlite 分支里，直接改写 TypeORM 全局共享
   的 `MetadataArgsStorage`——找到所有自增主键列，如果类型是 SQLite 不认的
   数值类型别名字符串，改写为 JS 原生 `Number`。只影响 sqlite 分支，不改
   entity 源码，mysql/postgresql 分支完全不受影响（已用测试验证三个分支
   的行为隔离）。之所以不直接改 entity 源码去掉 `type: "bigint"`：
   TypeORM 对 `type === "bigint"` 的自增主键有特殊处理（强制把返回值转成
   字符串，规避超过 2^53 精度丢失），去掉这个类型声明会把主键运行时类型
   从 `string` 变成 `number`，波及全代码库的类型标注和 API 契约，是一次
   不必要的破坏性变更。之所以不直接 monkeypatch
   `AbstractSqliteDriver.prototype`：pnpm 给 `database-config`/三个服务
   各自解析到了不同的 typeorm 物理拷贝（peer dependency 后缀不同），直接
   打补丁大概率不会生效于服务实际用到的那个 typeorm 实例；改写
   `MetadataArgsStorage` 能规避这个问题，因为 TypeORM 自己就把它存在
   Node.js 的 `global` 对象上（专门用来让同一进程里不同 typeorm 物理
   拷贝共享 entity 元数据），已用真实的两份不同 typeorm 物理拷贝验证过
   跨副本生效。修复后已实测三个服务在真实零配置回退到 SQLite（非
   `:memory:`，真实文件）下完整启动、监听端口、响应真实 HTTP 请求，且
   `PRAGMA table_info` 确认全部主键列都是 `INTEGER PRIMARY KEY
   AUTOINCREMENT`。

   **2026-09-27 迁移机制更新：**上述 `synchronize` 记述是历史实现。四服务现在为
   SQLite、MySQL 使用相同的显式 TypeORM `migration:run`；SQLite 在服务配置含
   migrations 时默认关闭同步，历史 baseline 与 Auth 增量迁移已冻结为
   `QueryRunner` 表定义。无迁移配置的独立内存测试夹具仍可显式同步建表。
   四服务空库在 SQLite/MySQL 已验证；PostgreSQL 的迁移类可在不加载 Entity
   的空库执行，但主服务 CLI 仍受既有 `OperationLogEntity.createDate` 的
   `datetime` 类型阻断，不能把它描述成已可启动的 PostgreSQL 服务。

3. **Provider 的"开发者自定义实现"要开到哪一层？**
   - 仅平台内部可切换（配置选内置实现）
   - 还是要让外部/三方开发者也能注册自己的实现——这会牵涉信任模型
     （`ARCHITECTURE.md` §五）：不可信代码提供方的 Provider 要不要沙箱、
     要不要审计，这条边界现在没有答案

4. **本次交付顺序**：是先写一份完整的 `platform-infrastructure-abstraction`
   （暂名）openspec 提案把全部能力的接口形状定完，还是先挑优先级最高的
   缓存层单独起一个变更、验证模式可行后再铺开？

---

## 六、与主线的关系

`extract-order-service`（订单域拆分，当前 0/23，是主线唯一在途任务）不依赖
本文档列出的任何一项才能开工——它依赖的是已经完成的 `gateway-topology` /
`trust-model` / `platform-client-sdk`。

但反过来，**本文档列出的缺口会在订单域拆分后被放大**：拆分完成时平台从
"2 个业务域独立进程"变成"3 个"，每多一个独立进程，限频的进程内 `Map`
失效范围、数据库单点的影响半径都在扩大。因此本文档是一条**与主线并行、
但优先级应该在 `extract-order-service` 之后或穿插进行**的支线，不阻塞主线。

---

## 七、下一步建议

本文档到此为止是分析结论，不是实施计划。建议的下一步（任一项都需要用户
先确认第五节的开放问题）：

1. 先解决第五节的开放问题（尤其 auth 与数据库两项的目标选择）
2. 按 §四 的优先级，从缓存层开始起第一个 openspec 变更（`proposal.md` 里
   引用本文档作为背景，不必重复分析过程）
3. 每个能力的 Provider 接口设计，要求对齐 §三 图中标注的四要素（内置默认
   实现 / 可替换 / 配置切换 / 健康检查与降级），这四条已经在 `IStorageService`
   + `StorageFactory` 上验证过，是现成的验收标准

---

## 八、路线图（7 个独立 Spec，按依赖顺序）

本文档第五、七节的开放问题已推动到可执行阶段。以下是与用户确认过的实施路线图，
每一项都是一个独立的 `.kiro/specs/{name}/` spec（requirements → design → tasks →
执行任务），不是单一的大提案。**这份清单的作用是防止后续任何一次会话偏离整体
计划**——打开本文档就能看到全局和当前所在位置，不需要重新翻聊天记录。

```
Phase A（无阻塞，立即开工）
  Spec 1: cache-provider-abstraction
Phase B（依赖 Spec 1）
  Spec 2: rate-limit-provider-abstraction   （消灭 6 处重复的进程内 Map 限频实现）
  Spec 3: realtime-broadcast-abstraction    （WebSocket 跨实例广播）
Phase C（审计型，可并行）
  Spec 4: stateless-scaling-audit           （optimus-api 自身能否水平扩容的单点审计）
Phase D（方向 a 已完成；方向 b 暂缓）
  Spec 5: database-resilience-abstraction
Phase E（独立，随时可插入）
  Spec 6: observability-provider-abstraction（日志 log4js + 错误监控 Sentry）
Phase F（阻塞：auth 抽象目标待拍板，需设计 Registry+Resolver，暂缓）
  Spec 7: auth-provider-abstraction
```

**逐项说明：**

| Spec | 名称 | 依赖 | 状态 | 备注 |
|---|---|---|---|---|
| 1 | `cache-provider-abstraction` | 无 | ✅ 已完成 | 对应第四节优先级 #1；是 Spec 2、3 的共同前提。分两轮交付：第一轮进程内可插拔缓存（`@optimus/cache-contract`/`@optimus/cache-redis`），第二轮跨服务访问（`CacheServiceController` + `@optimus/cache-remote`），见 §10.8 与 `.kiro/specs/cache-provider-abstraction/` |
| 2 | `rate-limit-provider-abstraction` | Spec 1 | ⬜ 未启动 | 消灭 6 处重复的进程内 Map 限频实现（见第二节表格 #4） |
| 3 | `realtime-broadcast-abstraction` | Spec 1 | ⬜ 未启动 | WebSocket 跨实例广播，对应 `large-uploadfile.gateway.ts` 的单实例假设 |
| 4 | `stateless-scaling-audit` | 无（可并行） | ⬜ 未启动 | 审计型任务，非实现型：判断 `optimus-api` 自身能否水平扩容。对应第四节"更根本的问题" |
| 5 | `database-resilience-abstraction` | 无 | ✅ 方向(a)已完成（含 SQLite/PostgreSQL 端到端验证），方向(b)暂缓 | 方向 (a)（多引擎可切换）已交付：`@optimus/database-config` 共享包 + 三服务接入 + 列类型改造 + SQLite/PostgreSQL 端到端验证均已跑通（PostgreSQL 首次因本地 Docker 代理配置残留失败，修复后重跑通过），详见第五节问题 2 与 `.kiro/specs/database-resilience-abstraction/`。后续追加了零配置回退到内置 SQLite 的能力（未配置任何外部数据库时自动生效，判定只看配置是否存在，不受连接失败影响）。方向 (b)（隔离强制）用户明确本轮不做，维持暂缓 |
| 6 | `observability-provider-abstraction` | 无（可随时插入） | ⬜ 未启动 | 日志 log4js + 错误监控 Sentry 的接口化，对应第二节表格 #6、#7 |
| 7 | `auth-provider-abstraction` | 阻塞 | ⬜ 未启动 | 阻塞原因：auth 抽象目标未拍板（第五节问题 1），需设计 Registry+Resolver，暂缓 |

**当前进度（2026-09-16）：Spec 1 已完成；Spec 5 方向 (a) 已完成、方向 (b) 暂缓；其余未启动。**

**端到端验证 demo 的约定（用户明确要求）：全部 7 个 Spec 共用同一个
`examples/infra-demo/`，不要一个 Spec/一个能力开一个 demo 文件夹。** Spec 1
已经落地这个模式：`run.mjs` 的 `main()` 依次调用各能力域自己的
`runCacheScenarios()`/`runXxxScenarios()`，每个函数内部覆盖该能力域的多个
场景（功能、隔离、拒绝……），共用同一套 `check()` 计数器和同一次进程运行。
Spec 2 起草时，新增验证场景写成 `runRateLimitScenarios()` 加进这个文件，
`main()` 里加一行调用即可；具体写法见 `examples/infra-demo/README.md`
"追加新能力域时怎么写"一节。

---

## 九、纵向替换 vs 横向扩展（Provider 接口设计的默认判断依据）

在给任何一项能力设计 Provider 接口形状之前，先回答一个问题：
**这个能力有没有真实的"同时多活"场景？** 答案决定接口是简单的 Factory，
还是需要 Registry + Resolver。这条原则同样是为了防止"技术上可以就统一升级"
式的过度设计——参照本仓库 `design-system` 抽包的决策先例：等第二个真实消费方
出现时再抽公共层，现在做是凭空猜。

### 两种形态的定义

- **纵向替换（Vertical Substitution）**：进程生命周期内只激活一个实现，换实现
  改配置重启（如 `STORAGE_PROVIDER=minio|aliyun`）。接口形状是 **Factory**——
  按配置选出一个单例，业务代码永远只拿到"当前生效的那一个"。
  适用场景：这项能力没有"同时存在多个"的真实需求，只有"要不要换后端"。

- **横向扩展（Horizontal Fan-out）**：同一能力同时存在多个实例，按请求上下文
  （租户 / 服务 / 区域）路由到其中一个。接口形状是 **Registry + Resolver**——
  注册多个具名实现，运行时按上下文解析出该用哪一个。
  适用场景：已经存在或即将存在真实的多活分支逻辑（不是"以后可能要"，是"现在
  就有"）。

### 判断依据（问自己这两个问题）

1. 现在或路线图内已确认的近期需求里，这项能力**是否已经有多活分支**的雏形？
   （比如 `introspect` 已经有 admin/client/service 三分支）
2. 如果换成"进程内只能激活一个实现"，会不会立刻挡住一个已知要做的场景？

两个问题任一回答"是" → Registry + Resolver。都回答"否" → 维持 Factory 单例，
不要因为"技术上可以"就统一升级。

### 逐项判断表

| 能力 | 有没有真实多活场景 | 判定 | 理由 |
|---|---|---|---|
| 对象存储 OSS | 无 | Factory（已落地） | `STORAGE_PROVIDER` 全程只有一个生效实现，`IStorageService` + `StorageFactory` 已验证 |
| 缓存（Spec 1） | 无 | Factory | 换 Redis/内置 LRU 只是后端选型，没有"同时用两种缓存路由"的场景 |
| 限频（Spec 2） | 无 | Factory | 限频算法/后端换一次即可，不存在按请求路由到不同限频实现的需求 |
| WebSocket 广播（Spec 3） | 无 | Factory | Socket.io adapter 换一次即可（单实例 vs Redis adapter），不是多活路由问题 |
| 日志 / 错误监控（Spec 6） | 无 | Factory | 换日志库/监控 SaaS 是纵向替换，没有"同时往两个后端分流"的真实需求 |
| 数据库（Spec 5） | **有**（读写分离、按业务域分库） | Registry + Resolver | 读写分离本身就是"同一能力同时存在多个实例，按操作类型路由"；按业务域分库也是同理 |
| 身份认证 auth（Spec 7） | **有**（`introspect` 已有 admin/client/service 三分支雏形） | Registry + Resolver | 三类主体已经是真实存在的多活分支，不是假设 |

**结论**：本路线图 7 个 Spec 中，只有 Spec 5（数据库）和 Spec 7（auth）需要在设计阶段
显式规划 Registry + Resolver；其余 5 个（缓存、限频、WebSocket、日志/监控、已完成的
OSS）维持 Factory 单例形状即可，不需要为"以后可能要多活"预留 Registry 层。

---

## 十、插件化机制：npm 分发 vs Registry 激活，以及 L1/L2 两种"开发者自实现"的区分

Spec 1（缓存能力）设计推进过程中，围绕"开发者怎么接入自己的实现"讨论出了几条
需要在动工前固定下来的结论。这些结论不只对 Spec 1 有效，会影响后续所有 Provider
类 Spec（限频、数据库、观测性、auth）的接口设计，因此记录在本文档，避免每个
Spec 重新讨论一遍。

### 10.1 npm 分发与 Registry 激活是两层不同的机制，不是二选一

讨论中容易把"要不要发 npm 包"和"要不要支持第三方实现"混为一谈，但这是两个
正交的问题：

- **npm（或 workspace 内部包）解决的是分发问题**——代码以什么形式被送到运行
  平台里：发布成 npm 包安装依赖，或者作为 workspace 内部包被引用。这一层只
  关心"代码怎么到位"，不关心"平台在运行时用不用它"。
- **Registry 解决的是激活问题**——平台在运行时，从若干个已注册的实现里选定
  一个真正生效的实例。这一层只关心"已经到位的代码，运行时选哪个"。

两者是组合关系，不是替代关系。一次完整的接入流程是：

1. 开发者编写一个实现了目标接口（如 `ICacheService`）的类；
2. 将该实现打包发布为 npm 包，或者作为 workspace 内部包提供给需要它的应用；
3. 在自己的初始化模块里 `import` 该实现，并调用对应的
   `XxxProviderRegistry.register("name", factory)` 完成登记；
4. 通过环境变量等配置项，将该名称设置为当前生效的 Provider，完成激活。

第 2 步（npm/workspace）解决"代码怎么送达"，第 3、4 步（Registry + 配置）解决
"平台运行时用哪个"。缺了任何一层都不完整：只发 npm 包不注册，平台不知道这个
实现存在；只有注册接口没有分发路径，开发者的代码根本没有机会执行到注册那一行。

### 10.2 "开发者自己实现"在本项目里是两件不同的事，不能用同一套机制

本次讨论明确了一个此前容易被混淆的点：当我们说"允许开发者自己实现"时，实际上
在指两个性质完全不同的场景，分别对应 `ARCHITECTURE.md` 的 L2 和 L1 分层。

**L2 业务模块（微服务）层面的"自己实现"** —— 这一层已经有验证过的成熟答案，
不需要在本次 Spec 系列里重新设计。做法是现有的**独立进程模式**（`partner-service`
/`marketing-service` 已验证）：开发者编写一个完全独立的服务进程，登记进服务
目录，通过 HTTP + `introspect` + service token 与平台交互。这是"业务能力"层面
的可扩展性，天然适合网络边界隔离。

**L1 基础能力（cache、限频、数据库、auth 等）层面的"自己实现"** —— 这才是
本文档第八节路线图 7 个 Spec 真正在讨论的范围，而且**不能套用 L2 的"独立进程
+ HTTP"模式**。原因是这些能力的调用性质是"每个请求都要用一次"：权限判定、
缓存读写、身份自省都发生在请求路径的关键位置。如果把这些能力做成每次请求都
要跳一次 HTTP 到外部进程，会带来两个直接问题：

- **延迟和可用性直接崩**——原本一次内存/本地调用变成一次网络往返，且外部进程
  的可用性直接叠加到主链路上；
- **违反依赖方向规则**——`ARCHITECTURE.md` 明确 L1 是叶子层，不依赖任何人；
  让 L1 能力反过来依赖一个外部进程，等于把 L1 变成了对外部服务有网络依赖的
  中间层，破坏了这条分层约定。

因此，L1 能力的"开发者自己实现"只能是**进程内替换**：实现接口 → 注册进
Registry → 配置激活，全程运行在平台自己的进程里，不是起一个新的微服务。

### 10.3 现有 OSS 的 `StorageFactory` 不是真正的插拔机制，是历史欠账

第二节表格里把 OSS 标注为"已达标"的样板，这个结论需要补充一个重要限定：
OSS 已达标的是"接口 + 工厂 + 多内置实现 + 配置切换 + 降级"这套**形状**，但
`StorageFactory` 的具体实现方式并不是真正对外开放的插件机制。

读代码可以确认：`StorageProvider` 的类型定义是一个封闭联合类型：

```typescript
export type StorageProvider = "minio" | "aliyun" | "memory";
```

`StorageFactory.createServiceInstance()` 是对这个封闭集合做的 `switch` 分支。
这意味着：**外部开发者要接入自己的存储实现，唯一路径是修改平台源码本身**——
改这个类型定义、改这个 `switch` 分支。这不是插件机制，只是"平台内置三选一"，
本质上和普通的 `if/else` 配置分支没有区别，只是恰好也叫作"Factory"。

这一点需要明确写清楚，避免误导后续 Spec：

- **后续新做的 Provider（缓存、限频等）不应该照抄这个封闭 switch 模式**，应该
  采用下一节（10.4）描述的开放 Registry 模式；
- **OSS 本身暂不返工**。原因是它已经在生产环境运行，改造存在回归风险，且
  不是当前路线图 7 个 Spec 的目标范围。这里只需要在文档层面把它定性为
  **"历史欠账，不是新样板该模仿的部分"**，避免以后有人把 OSS 当作标准答案
  照抄它的封闭 switch 写法。

### 10.4 新 Provider 应采用的开放 Registry 模式

区别于 10.3 描述的封闭 switch，后续新建的 L1 能力 Provider（缓存、限频、
观测性等，凡是第九节判定为"纵向替换 / Factory 单例"形状的能力）应该采用
一种开放的注册模式：接口本身仍然是核心契约，但"有哪些实现可选"不再是一个
写死在平台源码里的封闭集合，而是一个运行时可追加的注册表。示意代码：

```typescript
interface ICacheService {
    /* 接口不变，仍是核心契约 */
}

type CacheServiceFactory = (config?: unknown) => ICacheService;

class CacheProviderRegistry {
    private static providers = new Map<string, CacheServiceFactory>();

    static register(name: string, factory: CacheServiceFactory): void {
        /* 任何模块都能在启动时调用，不需要碰平台源码 */
        CacheProviderRegistry.providers.set(name, factory);
    }

    static resolve(name: string): CacheServiceFactory | undefined {
        return CacheProviderRegistry.providers.get(name);
    }
}

// 平台内置实现启动时"自己注册自己"，和第三方包地位对等，
// 不走任何内置实现专属的特殊路径
CacheProviderRegistry.register("memory", () => new MemoryCacheService());
CacheProviderRegistry.register("redis", (config) => new RedisCacheService(config));

class CacheFactory {
    create(): ICacheService {
        const providerName = process.env.CACHE_PROVIDER ?? "memory";
        const factory = CacheProviderRegistry.resolve(providerName);
        if (!factory) {
            throw new ConfigurationException(`未注册的 provider: ${providerName}`);
        }
        return factory(this.config);
    }
}
```

这套模式的关键区别在于：`CacheFactory.create()` 不再对已知实现名称做
`switch` 枚举，而是向 `CacheProviderRegistry` 查询——查询结果既可能是平台
内置实现，也可能是外部注册的实现，`CacheFactory` 本身不需要知道也不需要
区分。

开发者接入自定义实现的完整流程因此变成：

1. 编写一个实现了目标接口（如 `ICacheService`）的类；
2. 在自己的模块里调用 `XxxProviderRegistry.register("my-custom", factory)`；
3. 通过配置（如 `CACHE_PROVIDER=my-custom`）激活。

全程**不需要修改平台源码**，这是它与 10.3 描述的封闭 switch 模式的本质区别。

### 10.5 开放 Registry 有一条信任边界，不是无限开放

开放 Registry 解决的是"注册路径要不要开放"，但这不等于"任意代码都能注册"。
这条边界延续 `ROADMAP.md` 已经拍板的结论：**先支持一方（平台自己）/二方
（被信任的合作团队），三方暂缓**。

具体到本次讨论：这一轮 Registry 机制的定位是**"内部团队或被信任的二方可以
替换 L1 能力的后端实现"**，而不是**"任意第三方代码可以热加载进平台进程"**。
这两者的风险等级完全不同——把不可信代码直接 `import` 进 `optimus-api`（认证
中心）的进程空间里运行，和"外包团队交源代码给平台方审计、构建、部署"是两种
量级的风险。前者相当于让未经审查的代码拿到了和平台自身代码同等的运行权限。

如果将来确实需要接受不可信的外部实现（对应信任模型里的"三方"场景），需要
先补上沙箱或代码审计机制。**这不在本次 7 个 Spec 的范围内**，本次讨论也没有
就此展开设计，只是明确记录这条边界，避免 Registry 机制被误解为对任意外部
代码开放。

### 10.6 auth（Spec 7）的两种含义，本次讨论明确推后拍板

第五节开放问题 1 已经提出 auth 抽象目标的歧义，本次讨论进一步明确：这条歧义
和 Registry 机制本身是否适用无关，而是"接口该长什么样"的问题，需要单独拍板：

- **(a) 仅替换 `/auth/introspect` 背后的判定逻辑**：对外契约（`introspect`
  的输入输出）不变，只是判定过程换成开发者自己的逻辑。这种情况可以直接套用
  10.4 描述的开放 Registry 模式，不需要额外设计。
- **(b) 把身份事实源换成外部 IdP**（如 Supabase、Auth0）：这涉及外部身份
  服务签发的用户 ID 如何映射到平台自己的权限码体系，以及 `introspect` 现有
  的 admin/client/service 三分支要不要因此变化，是更复杂的设计问题。

这两种含义该选哪一种（或者都要支持、如何共存），**本次会话未拍板**，留给
Spec 7 真正启动时再确认。这不阻塞当前 Spec 1（缓存）的推进。

### 10.7 小结：本节结论对 Spec 5、Spec 7 的适用性

第八节路线图表格中，Spec 5（`database-resilience-abstraction`）和 Spec 7
（`auth-provider-abstraction`）已经因为"需要 Registry + Resolver 而非单纯
Factory"被标注为阻塞状态。这里补充一点：**本节 10.4 描述的"开放注册、内置
实现与外部实现地位对等、不修改平台源码即可接入"这几条原则，同样适用于
Spec 5 和 Spec 7 要设计的 Registry + Resolver，不是缓存/限频这类 Factory
单例场景独有的要求。** 换言之，Spec 5、Spec 7 在设计 Resolver 按上下文路由
到具体实现时，"有哪些实现可选"这一层依然应该是开放注册表，不应该重新退回
到 10.3 描述的封闭 switch 模式。

### 10.8 缓存新增了一种"跨服务能力"形态，不是对 10.2 的推翻

`cache-provider-abstraction` 交付（`@optimus/cache-contract` + `@optimus/cache-redis`）
之后，用户提出了一个 §10.2 写作时没有覆盖的场景：**partner-service/marketing-service
等 L2 微服务，不应该各自实例化缓存、各自管连接信息与环境变量——应该由基座
（optimus-api）统一持有缓存实例，微服务作为消费者获取。** 这推动新增了
第三种实现 `@optimus/cache-remote`（`RemoteCacheService`）和 optimus-api 上的
`CacheServiceController`（`/service/cache/*`）。

**这不是推翻 10.2 的结论，是新增了一类不同的场景，两者的适用范围没有重叠：**

- **10.2 管的是"L1 能力给 L1 自己用"**——比如 optimus-api 要用缓存去实现自己的
  限频、去缓存自己进程内的某个查询结果。这条路径**必须**保持进程内（10.2 的
  延迟/可用性/依赖方向三条论证原封不动成立），`MemoryCacheService`/
  `RedisCacheService` 服务的正是这个场景。
- **`@optimus/cache-remote` 管的是"L1 暴露一个跨服务能力给 L2 用"**——这不是
  optimus-api 自己在用缓存，是 optimus-api **把自己正在用的那份缓存实例，
  经 HTTP 分享给别的进程**。这条路径复用的是本仓库已经验证过的跨服务能力
  范式（`user-profile-query`：`@ServiceAuth()` + `@RequireGrant(...)` +
  `ServiceGrantGuard`，service token 鉴权，grants 现读服务目录），不是
  重新发明一套"L1 能力做成 HTTP 服务"。

**判断某个新场景该走哪条路径，问一个问题就够**：这次调用是"某个 L1 能力在
它自己的请求路径里用一次"，还是"一个完全不同的进程，主动发起一次跨服务
请求来读写共享状态"？前者永远是 10.2 的场景，进程内解决；后者是本节的场景，
HTTP + service token 解决——`user-profile-query`（读别的服务的用户资料）、
`cache-remote`（读写基座的共享缓存）都是后者的例子，未来任何"L2 想要一份
由 L1 统一持有的共享状态"的需求，大概率也是同一个答案。

**这也解释了为什么 `@optimus/cache-remote` 不违反"L1 是叶子层"这条依赖方向
规则**：违反规则的是"L1 反过来依赖一个外部进程才能完成自己的工作"（10.2 说的
那种），不是"L1 主动暴露一个能力供别人调用"——后者本来就是 L1 的定义（平台
提供能力，业务消费），`introspect`、`user-profile-query`、`cache-remote` 都
是这个方向，从未反过来。

---

## 十一、Monorepo 包级拆分：Registry 解决"运行时选哪个"，包边界解决"代码住在哪、能不能整体替换"

第十节讨论的 Registry 机制解决的是运行时问题：同一进程里已经注册了若干实现，
该激活哪一个。本节讨论一个与之正交的第三个维度：代码的物理边界问题——接口
定义和实现的代码应该住在哪个包里，能不能作为一个独立单元被替换、发布、
版本化，而不需要碰平台仓库（`optimus-api` 等应用）的一行代码。

这两个维度必须组合起来才构成完整的答案。如果 `ICacheService` 接口和
`CacheProviderRegistry` 直接写在 `optimus-api/src/system/cache/` 目录下，即使
Registry 本身设计得再开放，开发者要接入自己的实现时，第一步就必须想办法从
`optimus-api` 内部引用这个类型——这条引用路径本身就不通。换句话说，"整个
模块可以被替换成自己的实现"这个诉求，仅靠开放 Registry 并没有被真正满足，
还需要接口所在的代码本身就是一个可以独立引用、不依赖宿主应用内部路径的包。

### 11.1 仓库里已有先例，不是新发明

这个模式在本仓库并非首次提出。`@optimus/permission`、`@optimus/server-sdk`、
`@optimus/platform-client`、`@optimus/admin-embed` 均已经是独立的 workspace
包，零运行时依赖（或依赖极少），且各自的说明文字中明确写着"也要能被平台外的
团队独立安装"。这些包就是"整个模块可替换"诉求现成的答案：接口与契约本身要
作为独立包发布，不能嵌在某个应用的 `src` 目录里。

参照已读取的 `packages/server-sdk/package.json` 与
`packages/platform-client/package.json`，独立包的结构性字段大致包括：

- `name`：`@optimus/xxx`
- `main` / `types`：均指向 `dist` 目录下的产物
- workspace 内部依赖：使用 `workspace:*` 声明（如 `server-sdk` 依赖
  `@optimus/permission`）
- `publishConfig.registry`：指定内部或镜像 registry
- `scripts`：`build`（`tsc`）、`clean`（`rimraf dist`）、`test`（对
  `dist/__tests__` 运行）

后续任何一个 L1 能力要拆独立包，都可以直接照这个模板走，不需要重新设计包
结构。

### 11.2 反过来指出 OSS 的第二层历史欠账

第 10.3 节已经指出 OSS 的 `StorageFactory` 是封闭 `switch`，不是真正开放的
插件机制，这是第一层欠账。本节要补充第二层：`IStorageService` 接口目前定义
在 `optimus-api/src/system/oss/interfaces/` 下，本身就不是一个独立包。这意味着
即便未来把 `StorageFactory` 的封闭 `switch` 换成开放 Registry，开发者要编写
自己的存储实现时，仍然要先弄清楚如何从 `optimus-api` 内部引用这个接口——这条
路径现在就不通。

也就是说，OSS 现在同时存在两层欠账：第一层是运行时激活机制封闭（10.3），
第二层是接口本身的代码物理位置不是独立单元（本节）。两层欠账互相独立，即使
修好其中一层，另一层仍然会挡住"整个模块替换成自己的实现"这个诉求。本节不
要求现在修复 OSS（同第十节的结论一致：已在生产运行，历史欠账不在本轮处理），
但需要在文档中把这层欠账明确记录下来，避免后续新做的 Provider 重复同样的
错误。

### 11.3 包拆分有真实成本，不该对所有能力一刀切

拆独立包不是免费的：需要独立的构建配置、独立的版本管理、独立的发布流程，
这些都是真实的维护成本。因此判断标准是——只有当"实现"本身足够重（有自己的
重量级依赖、值得独立版本演进、或明确要给平台外团队使用）时才值得拆包；如果
只是"换一个后端配置"这种轻量场景，第十节描述的 Registry 机制本身已经足够，
不需要再叠加一层包边界。

逐项评估如下：

| 能力 | 值得拆独立包吗 | 理由 |
|---|---|---|
| 缓存（Spec 1，在办） | 值得 | 接口 + Registry 应作为零依赖契约包，对齐 `@optimus/server-sdk` 先例；具体实现（Memory/Redis）可留在包内，不必再拆更细 |
| 数据库（Spec 5） | 值得，且更必要 | 涉及 Registry+Resolver，独立包能让"接自己的数据源实现"不用碰 `optimus-api` 一行代码；且数据库驱动依赖（mysql2/pg 等）体积大，独立包能让不需要的驱动不进主应用依赖树 |
| auth（Spec 7） | 值得，但要等拍板 | 同数据库的理由，且 introspect 契约本身值得独立版本化 |
| 限频 / WebSocket 广播 / 日志监控 | 不必要 | 这些能力的"实现"通常轻量（一个 Redis 客户端调用而已），拆包的版本管理成本大于收益，维持在 optimus-api 内部按 Registry 切换即可 |
| OSS | 暂不动 | 已在生产运行，历史欠账不在这轮处理 |

### 11.4 对 Spec 1 的直接影响

当前 `cache-provider-abstraction` 的 `requirements.md` 措辞没有限定
`Cache_Service` / `Cache_Provider_Registry` 应该住在哪个 workspace 位置。
如果不显式约束，design 阶段容易顺着"跟 OSS 一样"的惯性，落地成"塞进
`optimus-api/src/system/cache/`"——这样即使 Registry 设计得再开放，也仍然
没有解决"整个模块换成自己的包"这个诉求，等同于重复本节 11.2 描述的 OSS
第二层欠账。因此需要在 requirements 阶段补一条硬约束：接口与 Registry
必须发布为独立的 workspace 包，不嵌在任何应用的 `src` 树内。这条约束已经
作为 Requirement 10 补充进 `cache-provider-abstraction` 的 requirements.md。

### 11.5 小结

本节"值得拆包"的判断标准（11.3 的判据与表格）同样适用于 Spec 5、Spec 7
启动时参照，不需要在那两个 Spec 里重新讨论一次。

---

## 十二、数据库抽象范围细化：SQL 家族与 NoSQL 是两条不同的抽象线

第五节开放问题 2（数据库抽象目标）此前处于"完全开放、两个方向都待评估"的
状态。本次调研针对方向 (a)（多实现可切换）做了实际核实，把这个问题往前推进
了一步：方向 (a) 本身确认可行，但范围需要收窄——不是"所有数据库都能塞进同一
个接口"，而是"SQL 家族内部可以，NoSQL 不能"。以下记录调研过程和结论，供
Spec 5 requirements 阶段直接引用，不需要重新调研一次。

### 12.1 当前 ORM 现状：三个服务、同一版本线、同一驱动

读代码确认，仓库里三个用到数据库的服务——`optimus-api`、`partner-service`、
`marketing-service`——均使用 TypeORM，版本锁定在 `^0.2.41`，搭配 `mysql2`
驱动。这个版本细节此前未被记录，属于一个之前遗漏的风险点：

- TypeORM 0.2.x 与当前主线 0.3.x 之间存在 API 变化（例如 `createConnection`
  在 0.3.x 被 `DataSource` 取代），这意味着**本文档此前基于 TypeORM 通用能力
  做的分析，如果引用的是当前主线（0.3.x）文档，需要注意具体行为以 0.2.41
  为准，不能直接假设两个版本线完全一致**。
- 一些新数据库驱动的官方支持是在 0.3.x 之后才加入的（例如 PGlite 的 TypeORM
  驱动），在 0.2.x 上可能无法使用——如果后续选型考虑这类新驱动，需要先确认
  0.2.41 是否支持，不能想当然。
- 三个服务共用同一个大版本线，好处是未来切换 ORM 能力（如启用 `DataSource`
  新特性）时三者的起点一致、成本可预估一致；风险是一旦决定升级到 0.3.x，
  三个服务需要一起验证，不能只改一个。

### 12.2 SQL 家族（MySQL/PostgreSQL/SQLite）：确认可以走同一套抽象接口，但有前置成本

TypeORM 原生支持 MySQL、PostgreSQL、SQLite 等多种 SQL 数据库，且这几种数据库
共用同一套 `Repository`/`QueryBuilder` API，Entity 装饰器基本不需要改动——
切换数据库本质上是一个配置项（`type` 字段从 `"mysql"` 换成 `"postgres"` 或
`"sqlite"`）。这与第五节开放问题 2 的方向 (a)（"多实现可切换"）是同一件事，
本次调研的结论是：**方向 (a) 确认可行**。

但"可行"不等于"零成本"。已知有实际案例显示，部分 SQL 引擎特有的列类型
（例如 MySQL 特有的 `json`/`enum` 类型、某些精度相关的数值类型）在 SQLite
下不被支持或行为不一致。这意味着理论上"同一套接口"和实际上"每个 entity 能
不能真的在多个 SQL 引擎下无损运行"是两个不同层次的问题，后者需要逐个 entity
审计列类型兼容性才能确定真实的迁移成本。

**因此，这项 entity 级别的列类型兼容性审计，应作为 Spec 5 requirements 阶段
的一个具体前置任务**，不能跳过直接进入接口设计——否则设计出来的 `IDataSource`
接口可能在实际迁移某个 entity 时才发现某个列类型不兼容,倒逼接口返工。

### 12.3 NoSQL（MongoDB）：不能同构进同一个接口，需要独立的数据访问路径

TypeORM 确实支持 MongoDB（官方文档称为"basic MongoDB support"，不是完全不
支持），但支持的是一套结构性不同的编程模型，与 SQL 家族存在四点具体差异：

1. **主键装饰方式不同**：MongoDB 下必须使用 `@ObjectIdColumn`，不能使用
   SQL 家族通用的 `@PrimaryColumn`/`@PrimaryGeneratedColumn`。
2. **没有关联关系（relations）的完整支持**：本仓库的 entity 之间大量使用
   外键关联（服务目录、权限、用户体系互相引用），这些关联写法在 MongoDB
   驱动下基本不可用。
3. **没有 schema 迁移能力**：SQL 家族依赖的 schema-sync 相关契约在 MongoDB
   驱动下不实现。
4. **查询语义不同**：查询不走 SQL 转义路径，而是原生 MongoDB filter 文档，
   事务语义和查询构建方式都与 SQL 家族不同。

这四点差异共同指向一个结论：**即使都使用 TypeORM，MySQL 分支和 MongoDB
分支写出来的 Repository 代码，在能力上是两套不同的子集，不是同一份代码换
一下 connection 配置就能跑**。这不是"支不支持 MongoDB"的问题（TypeORM 支持），
而是"MongoDB 支持的编程模型形态，能不能塞进 Registry+Resolver 这种要求
同构的统一接口里"的问题——本次调研的结论是**不能同构**。

MongoDB 如果未来要接入，需要自己独立的接口契约，或者从设计上明确把数据库
能力拆成"关系型"和"文档型"两条并行的抽象线，而不是试图用一个 `IDataSource`
接口同时覆盖两者。

另需注意：`typeorm@0.2.41` 这个具体版本下 MongoDB driver 的成熟度**尚未针对
该版本单独核实**——上述四点限制的调研主要参照 TypeORM 当前主线文档（对应
0.3.x）。如果未来真要推进 MongoDB 这条线，需要针对 0.2.41 单独复核，不能
直接沿用本节的结论。

### 12.4 范围结论：Spec 5 本次只覆盖 SQL 家族，NoSQL 作为独立方向记录

综合 12.2 与 12.3，本次调研对第五节开放问题 2 的推进结论是：

- **Spec 5（`database-resilience-abstraction`）本次范围明确限定为 SQL 家族**
  （MySQL/PostgreSQL/SQLite），设计 `IDataSource` / Registry+Resolver 时只
  需要覆盖这几种数据库之间的同构切换与路由。
- **NoSQL（MongoDB）作为独立记录的后续方向，不合并进 Spec 5**。理由是两者
  的抽象形状完全不同：SQL 家族内部切换是"同一套读写语义换后端"问题，
  Registry+Resolver 能够覆盖；MongoDB 与 SQL 家族之间是"读写语义本身不同"
  的问题，勉强塞进同一接口只会导致接口被 MongoDB 的能力子集拖累（关联关系、
  schema 迁移等能力对 SQL 家族本该可用却被迫裁剪）。
- 方向 (b)（隔离强制）不受本次调研影响，仍待拍板。

### 12.5 一句话总结：可复用的判断标准

本节这条判断——"读写语义/编程模型是否同构，而不是名字上是否都叫数据库"——
同样适用于评估其他"看似可以塞进同一接口"的候选项。后续任何一个 Provider
类 Spec（包括但不限于数据库、auth）在评估"要不要把某个新的候选实现也纳入
同一套接口"时，都应该先问这个问题，而不是仅凭"两者都能完成同一类任务"就
假设可以同构。


### 12.6 NoSQL 内置默认实现候选调研

记录调研过的候选及结论，按调研顺序：

**已排除的候选：**
- **LokiJS**：项目已在 2022 年被放弃，官网重定向到 RxDB，不再有安全更新，排除。
- **NeDB（原始项目）**：最后一次实质代码更新在 2016 年，2021 年官方标注"not maintained anymore"，排除；但存在维护 fork `@seald-io/nedb`（见下）。
- **PouchDB**：设计目标是浏览器端离线优先 + CouchDB 复制协议同步，虽然技术上能跑在 Node.js，但要求后端实现 CouchDB 复制协议、文档需要 `_rev` 版本标记处理冲突——这套机制是为客户端离线同步设计的，不是为纯后端服务存取数据设计的，即使目前是 Apache 孵化项目、维护活跃，方向不匹配，排除。
- **RxDB**：核心定位同样是本地优先 + 响应式查询 + 客户端同步复制，与 PouchDB 定位类似，同样排除，理由相同。
- **AxioDB**：调研未能找到独立于项目自身宣传的第三方验证信息（搜索被同名的"axios 供应链攻击"新闻完全淹没，无法获取有效信息），信息不足，不采纳，不是"排除"而是"无法评估"。

**证据较强但定位不完全匹配的候选（记录但不采纳，供未来参考）：**
- **`@seald-io/nedb`**：NeDB 的维护 fork，由 Seald 公司维护，有持续发版记录（npm 显示 2025 年仍在更新），100% JavaScript 无二进制依赖，API 是 MongoDB 子集。定位匹配文档存储需求，但维护规模是单一公司为自身需求维护的 fork，长期性不如社区级大项目确定。
- **`lmdb-js`**：有真实生产案例（Parcel 构建缓存、Elastic Kibana、HarperDB、Gatsby 存储层），工程质量证据最强。但本质是 key-value + 有序范围查询，不是天然文档数据库，没有查询语言，"按字段过滤"这类文档查询能力需要在应用层自建。
- **`classic-level`（LevelDB 家族）**：LevelDB 血统，历史验证最久，但同样只是纯 key-value store，没有二级索引和查询语言。
- **SurrealDB 嵌入式模式（`@surrealdb/node`）**：唯一发现的"嵌入式 + 有查询语言（SurrealQL）+ 理论上未来可无缝升级到分布式部署不用换接口"的候选，官方文档描述的能力与本文档系列追求的目标高度吻合。但目前只有官方一方信息源，未找到独立第三方生产案例验证；且底层是 Rust 实现，`@surrealdb/node` 大概率是原生 binding，与"零 native 依赖"的诉求存在张力，实际打包/部署体验需要单独验证（装包实测），本次调研未做这一步。

**结论性发现**：在 Hacker News 上，"NoSQL 领域是否存在一个像 SQLite 一样成熟统一的方案"这个问题已经被直接提出过且没有共识答案。这不是偶然的调研空白，而是有结构性原因：SQLite 的成熟度建立在 SQL 这个几十年的标准语法之上（不同 SQL 引擎之间语法基本兼容），而 NoSQL 从诞生起就是"抛弃 SQL、各自发明查询语言"，各家协议互不相通，没有统一标准可以依附，因此"NoSQL 的 SQLite"这个提法在逻辑起点上就缺一块地基，目前没有找到有效反例。

### 12.7 关键转折：SQLite 本身已经是一个可用的轻量文档存储

调研中发现一个比继续寻找 NoSQL 专用库更现实的路径：现代 SQLite 内置 JSON1 扩展，可以对 JSON 列做结构化查询和索引。这与本文档此前分析的仓库现状直接呼应——`op_sys_dictionary`（`value` 列为 JSON 类型）、`op_sys_dictionary_collection`（`schema` 列为 JSON，存储该集合的 JSON Schema 定义）、`op_sys_operation_log`（`beforeData`/`afterData` 均为 JSON 列）这几张表，本质上已经是"用 SQL 数据库模拟弱 schema 文档存储"的模式。这不是权宜之计，是当前业界正在承认的合理实践：轻量的半结构化数据存储需求，不必引入独立的 NoSQL 进程或库，SQLite 的 JSON 列 + JSON1 查询能力足以覆盖。

这一发现直接支撑了 SQL 侧的选型方向：内置默认实现改为 SQLite 后（详见 12.2），SQLite 的 JSON1 能力可以承担起目前发现的三个"看似需要 NoSQL"的场景（`agent-service` 的 runs 记录、`operation-log`、`dictionary`），不需要额外引入一个独立的 NoSQL 库。

### 12.8 最终决定：NoSQL 方向评估后暂缓，非删除

综合 12.6、12.7 的调研结果，对 NoSQL 抽象方向做出以下决定：

**决定：暂缓，不是放弃，不是从路线图删除。**

判断依据（套用本文档第九节已确立的"没有真实多活场景就不该上 Registry"、第十一节"只有实现足够重才值得拆包"这两条一致的过度设计判断原则，本次同样适用）：

1. **真实痛点强度不足**：本次调研找到的三个候选场景（agent-service runs 记录、operation-log、dictionary）中，只有 runs 记录是真的绕开了数据库（用手写 JSONL 文件），但其"痛"的程度是"能跑但不优雅"，不是"跑不下去"——不同于 Spec 1 缓存层立项时"进程内 Map 一扩容就形同虚设"这种真正阻塞水平扩容的缺口。
2. **没有一个候选够格作为内置默认实现**：本文档系列已确立的标准是"内置默认实现必须是生产合法值，不是占位符"（`Memory_Cache_Service` 在 Spec 1 中已验证做到这一点）。12.6 调研的全部候选均未达到这个门槛——要么定位不匹配（PouchDB/RxDB）、要么证据不足（AxioDB）、要么只是 key-value 缺查询能力（lmdb-js/classic-level）、要么缺独立验证（SurrealDB 嵌入式）、要么是单一公司维护的 fork（`@seald-io/nedb`）。
3. **不做不会阻塞任何已确认要做的事**：SQL 家族的抽象（Spec 5）、`extract-order-service` 主线均不依赖 NoSQL 抽象。
4. **现在选型有真实的返工风险**：如果勉强选一个当前证据不足的候选定下接口，一旦未来出现更成熟的方案（例如 SurrealDB 嵌入式模式经过实测验证后证明可行），现在设计的接口大概率要跟着返工，这与"等第二个真实消费方出现再抽公共层"的既有原则相悖。

**替代方案（现在就能落地，不需要等待）**：12.7 已经说明，SQLite 的 JSON1 扩展本身可以覆盖目前发现的全部三个候选场景。SQL 家族内置默认实现改为 SQLite 后，`agent-service` runs 记录可以直接迁移到同一个 SQLite 文件的 JSON 列存储，`operation-log`/`dictionary` 现有的 JSON 列模式可以保持不变或进一步规范化，均不需要引入额外的 NoSQL 依赖。

**未来重新评估的触发条件（明确写下，避免以后重新讨论时要从头来一遍）：**

- 出现一个经过独立验证（不只是官方自述）、维护活跃度和生产使用证据达到与 SQLite 相当量级的嵌入式文档数据库方案；或
- 出现一个 SQLite JSON1 确实无法覆盖的真实场景（例如需要原生的跨文档聚合查询、或数据量/查询模式已经超出单文件 SQLite 的合理承载范围）。

**未来落地时的起点参照**：本文档系列此前已分析确认，仓库现有的 `dictionary`/`dictionary-collection`（`op_sys_dictionary` + `op_sys_dictionary_collection`）这套"集合（collection）+ JSON 值"抽象，是仓库里语义上最接近文档存储的既有设计——"集合"这个概念本身已经存在，且已经承载着"业务方想要灵活的、不强制列级 schema 的数据存储"这一诉求。因此，如果未来触发条件成立、真正启动 NoSQL 独立方向，**这套现有的"数据集合"抽象应作为设计起点和自然的迁移落点**，而不是从零设计一个全新的、与现有概念平行的"文档集合"机制——沿着现有的"集合"语义去扩展它背后的存储实现（比如让某些集合可以选择由未来验证过的 NoSQL 引擎承载），比凭空创造一套新词汇更符合这个仓库一贯"不要有名字不同、实质相同的两套机制"的做法。但这仍然是"表面语义相似，底层机制需要重新设计"（呼应 12.7 之前已经指出的结论），接入时不能只是换驱动。

---

## 十三、未来方向（暂缓）：跨服务能力的"可注册化"——从固定 Registry 到 Broker 式目录

`cache-provider-abstraction` spec 第二轮（跨服务访问，见其 requirements.md
Requirement 11-13、design.md"范围修正"一节）落地后，讨论中提出了一个更远的
问题：现在 `CacheServiceController` 背后只认 `optimus-api` 本地实例化出的
那一个 `Cache_Service`（`memory` 或 `redis`，写死在 `CacheProviderRegistry`
里）。如果未来某个团队想提供自己的缓存后端（或其它基础设施能力）给别的
微服务用，能不能像"注册一个服务"那样把自己接进来，而不是必须改
`optimus-api` 的代码？

**结论：明确记录为未来方向，本轮不做，也不在当前任何 spec 的范围内。**
理由与本文档一贯的判断原则一致（§九"没有真实多活场景就不该上 Registry"、
§十一"只有实现足够重才值得拆包"）：**现在只有 `memory`/`redis` 两个内置
实现，没有第二个真实的"外部团队想接自己的后端"这类需求**，为假设的未来
需求现在就设计一套动态注册协议，是典型的"技术上可以就做"式过度设计。

### 13.1 这类需求在业界的名字：Open Service Broker API（OSB API）

已有标准化先例，不是要凭空发明。Cloud Foundry 基金会联合 Google/IBM/Red Hat/
SAP 等定义的 [Open Service Broker API](https://www.openservicebrokerapi.org/)，
解决的正是"第三方服务提供商如何注册到平台、再被平台上的应用统一消费"这个
问题，Cloud Foundry、Kubernetes（Service Catalog）、Red Hat OpenShift 均已
落地。核心生命周期动词：

```
Catalog（发布目录）→ Provision（开一个实例）→ Bind（拿到范围受限的连接凭证）
                   → Unbind（回收凭证） → Deprovision（销毁实例）
```

Bind 这一步产出的是"范围受限的临时凭证"，与本仓库讨论过的 Token Vending
Machine / 动态凭证是同一类思路（见"Redis ACL 实现多租户隔离"一节的历史
讨论），只是 OSB API 把它标准化成了跨平台的固定协议。

### 13.2 本仓库已有的雏形，不是从零开始

`op_sys_service_registry` + manifest 自声明机制
（`/.well-known/optimus-manifest`，子应用自己声明"我有什么能力"，平台
每 60 秒拉一轮）已经是一个简化版的 Catalog——服务已经在"注册自己、声明
能力"了，只是现在声明的方向是单向的（"我消费平台的哪些能力"），没有反向
声明"我能向平台提供一种基础设施能力，供其它服务消费"。

如果未来触发条件成立，自然的落点是扩展现有的服务目录/manifest 机制，而不是
另起一套注册协议——**沿着已有的"集合"/"服务目录"概念去扩展语义**，是这个
仓库一贯的做法（同样的原则也写在本文档 §12 数据库抽象一节）。

### 13.3 触发前必须先解决的信任边界（现在明确没解决）

`docs/INFRASTRUCTURE_ABSTRACTION.md` §10.5 已经指出现有 `CacheProviderRegistry`
的边界：**面向内部团队与被信任的二方开放，不支持沙箱化执行不可信第三方
代码**。"允许外部团队注册自己的 Cache_Service 实现"分两种性质完全不同的
情况，触发时必须先分清楚是哪一种：

1. **对方提供的是一个独立跑在自己进程里的服务，经 HTTP 消费**——信任问题
   好办，本质是一次跨服务调用，可以复用 OSB API 的 Bind/凭证模型，不需要
   把对方的代码加载进平台进程
2. **对方提供的是要被 `import`/加载进 `optimus-api` 进程里跑的代码**——
   这是完全不同量级的信任风险（未经审查的代码获得与平台自身代码同等的
   运行权限），§10.5 已经写明现在的设计不支持这种情况，且明确不在当前
   任何 spec 的范围内解决

### 13.4 触发条件（写下来，避免以后重新讨论要从头来一遍）

- 出现第二个真实的"外部/独立团队想提供自己的基础设施能力后端"的具体需求
  （不是假设，是有人真的要接）；且
- 该需求明确落在 13.3 的情况 ①（HTTP 服务，不需要代码加载进平台进程）——
  情况 ② 在信任模型补上沙箱/代码审计机制之前，不应该启动

**不要在触发条件到达前开工**——参照本文档已有的 `micro-frontend` 有意
挂起的先例（迭代四"以真实用例校准 v0→v1"，触发条件写死在 tasks.md 里）。

---

## 十四、服务注册表"内置服务走配置、非内置走数据库"（已设计，见 `subapp-lifecycle-protocol`）

`cache-provider-abstraction` 落地后审计 `op_sys_service_registry` 发现：
现状是 **100% 数据库驱动**，没有任何 JSON/环境变量的兜底路径——

- 所有服务（含 `optimus-api` 自己、`optimus-ui`、`optimus-next`、
  `agent-service` 这几个内置一方服务）都是靠 `packages/optimus-api/db/
  service_ops_tables.sql` 里的 `INSERT IGNORE` 种子数据落库，或者经 admin
  端"登记服务"按钮（`POST /api/service/:key`）写入
- `ServiceRegistryService` 的读路径（探测页、路由分流、Agent 工具发现、
  introspect）全部是纯 `repo.find()`，没有任何一行走配置文件或环境变量
- 后果：种子 SQL 没跑过、或者这一行被误删/误操作删除，**连平台自己
  （`optimus-api`）都会从服务目录里完全消失**，没有任何兜底

用户明确指出这个设计不合理：内置的、不可通过管理界面随意增删的平台自身
服务，不应该和后续动态接入的三方/业务服务混在同一张可写数据库表里管理，
应该分两类——**内置服务走 JSON/环境变量声明（随代码走、部署即生效、不可
被误删），非内置的服务才走数据库（可运营、可在管理台增删改）**。

**本节记录的四个未决问题已经在讨论"子应用发现→注册→安装"生命周期协议
（用户要求"用解耦的方式实现，任何子应用都可以"）时被自然回答，设计已
正式落地为 `.kiro/specs/subapp-lifecycle-protocol/requirements.md`**，
不再是"下一轮才设计"的待办：

1. **合并优先级/冲突处理** → `ServiceRegistryService` 的读路径改为"配置
   声明的 Builtin_Core_Service + 数据库里的动态服务"合并视图，同一个
   `key` 若两处都有，**配置声明优先**（`subapp-lifecycle-protocol`
   Requirement 6.2）
2. **admin 写路径要不要拦截内置 key** → 拦截：`upsert()`/`remove()`
   对 Builtin_Core_Service 的 `key` 直接拒绝，防止配置与数据库两个
   事实源互相矛盾（`subapp-lifecycle-protocol` Requirement 6.3）
3. **`CLAUDE.md`/`ARCHITECTURE.md` 表述要跟着改** → 交付时"专表是唯一
   事实源"改为"专表是**动态接入服务**的唯一事实源，平台自身核心组成
   部分走配置声明"，避免文档与代码不一致（`subapp-lifecycle-protocol`
   设计阶段处理）
4. **内置/非内置边界怎么划** → 判据不是"谁写的代码"，是"有没有运行时
   会变化的观测状态"：`optimus-api`/`optimus-ui`/`optimus-next`/
   `agent-service`（`entry_type = "none"`，不接 manifest/install 流程、
   字段永不被平台运行时写回）是 Builtin_Core_Service，挪配置声明；
   `partner-service`/`marketing-service` 尽管是自己团队写的代码，但接入
   了 manifest 拉取与 install reconcile 流程（`manifestFetchedAt`/
   `installStatus` 等字段每轮可能被平台写回），归为 Builtin_Subapp——
   `key`/`baseUrl` 由配置自动登记免去人工首次登记，但可变观测状态仍
   走数据库，与第三方动态接入的服务走同一条 Install_Reconciler 路径，
   无特殊待遇（`subapp-lifecycle-protocol` Requirement 6/7，Introduction
   "设计依据：为什么内置应用要拆成两类处理"）

具体设计细节（`ServiceRegistryEntity` 新增列、`ServiceInstallReconcilerService`
的 reconcile loop、manifest 的 `install` 声明扩展、Discovery_Anchor 最小
登记流程）见 `.kiro/specs/subapp-lifecycle-protocol/requirements.md`，
后续 design.md/tasks.md 也在该目录下产出。

暂不涉及本文档 §八路线图的 7 个 Spec 排期——`subapp-lifecycle-protocol`
与 `onboarding-seed-abstraction`（optimus-api 自身系统种子数据，处理
`/api/setup/initialize` 在 SQLite 下的初始化缺口）是路线图之外新出现的
两个架构缺口 spec，彼此边界已在各自文档中互相标注，不与 §八 的 7 个
Spec 排期合并管理。
