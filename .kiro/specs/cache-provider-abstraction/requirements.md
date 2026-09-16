# Requirements Document

## Introduction

当前平台没有统一的缓存能力层。`server-sdk` 的 `introspect()` 结果缓存、C 端代理
（`optimus-next`）的服务目录路由表缓存等场景，都是各自实现的进程内 `Map` /
局部变量 + TTL，彼此不共享、多实例部署下互不可见。

本 spec 的目标是抽象出一个统一的缓存能力接口 + 工厂，形状对齐仓库里已经做对的
样板 `packages/optimus-api/src/system/oss/`（`IStorageService` 接口 +
`StorageFactory` 工厂 + Minio/Aliyun/Memory 三个实现 + 配置切换 + 降级兜底）。

按照《基础设施能力抽象》文档第九节的判断依据，缓存能力走**纵向替换**
（Factory 单例）：进程生命周期内只激活一个实现，换实现改配置重启，不存在
"同一能力同时存在多个实例、按上下文路由"的真实场景，因此不采用 Registry +
Resolver 形状。

本 spec 只交付缓存能力本身（接口、工厂、内置默认实现、Redis 实现、配置、
健康检查与降级）。不改造限频（Spec 2）或 `introspect` 缓存、路由表缓存等
现有调用方的代码——那些改造是后续 Spec 的范围，本 spec 只需保证接口设计能被
它们复用。

### 范围修正（第二轮，纠正"谁来实例化"这个初始假设）

第一轮实现（任务 1-13，已完成并交付）遗留了一个**未言明、且事后被证明是错的
假设**：把 `Cache_Contract_Package`/`Cache_Redis_Package` 做成独立
workspace 包，隐含地默认"任何微服务都可以各自 `import` 它、各自实例化一份
`Cache_Service`"——这是"基座提供一个 lib，各人自己组装"的模型。

用户在设计讨论阶段明确纠正了这个假设：**基座（`optimus-api`）应该提供的是
"能力"，不是"lib"**。微服务不应该各自持有缓存的连接信息、各自读一套环境变量、
各自决定用哪个后端——这些决策权和配置权应该只留在基座这一侧。微服务作为
**消费者**，应该通过基座暴露的一个跨服务能力来使用缓存，而不是各自在自己的
进程里重新走一遍"读配置 → 选 Provider → 实例化"这条路径。

这条修正**只影响"谁来调用 `Cache_Factory`/`Cache_Provider_Registry`"**，
不推翻第一轮的任何交付物：

- `Cache_Contract_Package`（`@optimus/cache-contract`）、`Cache_Factory`、
  `Cache_Provider_Registry`、`Memory_Cache_Service`、`Redis_Cache_Service`
  —— 全部保留，且**现在明确只由 Host_Application(`optimus-api`) 自己调用**，
  不再期望被其它微服务各自 `import` 后各自实例化。
- 新增一个角色 **Cache_Service_Endpoint**：Host_Application 把自己实例化出的
  那一个 `Cache_Service`，通过 HTTP 接口暴露给其它微服务消费，复用本仓库已有的
  跨服务能力范式（service token 鉴权 + 按能力授权，与
  `platform-user-profile-query` 同一套机制）。
- 新增一个角色 **Remote_Cache_Service**：微服务侧的消费方式，同样实现
  `ICacheService` 接口，内部通过 HTTP 调用 Cache_Service_Endpoint 完成读写——
  对微服务的业务代码而言，用本地实现还是远程实现是透明的，只是
  `CacheFactory` 里注册的 Registration_Name 不同（`memory`/`redis`/`remote`）。
- **隔离方式**：不同微服务各自的缓存数据必须互不可见。隔离前缀由
  Cache_Service_Endpoint 根据**调用方经 service token 验证出的身份**强制加上，
  不接受调用方在请求里自行声明——否则一个服务只要在请求里填另一个服务的名字
  就能读到对方的数据，等于没有隔离。

具体的验收标准见下方新增的 Requirement 11-13。

## Glossary

- **Cache_Service**: 实现统一缓存能力接口（`ICacheService`）的组件，业务代码
  通过该接口读写缓存，不感知背后是内存实现还是 Redis 实现。
- **Cache_Factory**: 根据配置创建并返回当前生效的 Cache_Service 单例的组件，
  对齐 `StorageFactory` 的职责。
- **Memory_Cache_Service**: Cache_Service 的内置默认实现，基于进程内 LRU
  （Least Recently Used）结构，不依赖任何外部服务。
- **Redis_Cache_Service**: Cache_Service 的可插拔实现，基于 Redis 后端存储，
  使内存态在多实例之间共享。
- **Cache_Provider**: 配置项的取值类型，标识当前激活哪个 Cache_Service 实现，
  取值为 `"memory"` 或 `"redis"`。
- **Cache_Entry**: 缓存中的一条键值记录，包含键（Cache_Key）、值（Cache_Value）
  和可选的存活时间（TTL）。
- **Cache_Key**: 标识一条 Cache_Entry 的字符串，由调用方提供的命名空间前缀和
  业务键拼接而成。
- **Cache_Namespace**: Cache_Key 的前缀部分，用于隔离不同调用方（如限频、
  introspect 缓存、路由表缓存）写入的数据，防止键冲突。
- **TTL**: Time To Live，一条 Cache_Entry 从写入起可被读取的秒数上限；超过该
  时长后 Cache_Service 视其为不存在。
- **Cache_Health_Status**: Cache_Service 当前可用性状态，取值为
  `"healthy"` 或 `"degraded"`。
- **Fallback_Service**: Cache_Provider 配置为 `"redis"` 但 Redis 连接不可用时，
  Cache_Factory 临时切换到的 Memory_Cache_Service 实例。
- **Cache_Provider_Registry**: 维护 Cache_Provider 名称到对应 Cache_Service
  构造逻辑（Provider_Factory_Function）映射关系的组件；Cache_Factory 通过查询
  Cache_Provider_Registry 来解析当前配置对应的构造逻辑，而不是在自身内部以
  封闭分支枚举所有已知名称。
- **Provider_Factory_Function**: 一个函数，接受可选的配置参数并返回一个
  Cache_Service 实例；Memory_Cache_Service 与 Redis_Cache_Service 均以
  Provider_Factory_Function 的形式注册进 Cache_Provider_Registry。
- **Registration_Name**: 调用方在注册 Provider_Factory_Function 时提供的字符串
  标识，与 Cache_Provider 配置值对应，用于从 Cache_Provider_Registry 中检索
  该函数。
- **Cache_Contract_Package**: 一个独立的 workspace 包，发布 Cache_Service 相关
  的接口类型定义（如 `ICacheService`）与 Cache_Provider_Registry 的实现，
  不嵌在 `optimus-api` 或任何其他应用的 `src` 树内。平台外的团队可以仅依赖
  Cache_Contract_Package 完成自定义 Cache_Service 实现并注册，不需要引用
  `optimus-api` 的任何内部模块。
- **Host_Application**: 在运行时实际加载并激活 Cache_Service 的应用（如
  `optimus-api`）。Host_Application 依赖 Cache_Contract_Package，而不是
  反过来。**范围修正后，Host_Application 是唯一直接调用 Cache_Factory 的
  角色**——其它微服务不再是 Host_Application。
- **Consumer_Service**: 需要使用缓存能力、但自身不实例化 Cache_Service 的
  微服务（如 partner-service、marketing-service）。Consumer_Service 通过
  Cache_Service_Endpoint 消费 Host_Application 持有的那一份 Cache_Service，
  不持有缓存后端的连接信息，也不读取 `CACHE_PROVIDER` 等配置类环境变量。
- **Cache_Service_Endpoint**: Host_Application 暴露的一组 HTTP 接口，把自己
  本地持有的 Cache_Service 实例（读写操作）转发给经过身份验证与授权的
  Consumer_Service。要求 Service_Token（服务身份令牌）与
  Cache_Grant（能力授权）两者同时满足，与 `platform-user-profile-query`
  的鉴权范式一致。
- **Cache_Grant**: 服务目录（`op_sys_service_registry.grants`）里的一项授权
  字符串，取值为 `"cache:read"` 或 `"cache:write"`，标识某个 Consumer_Service
  是否被允许调用 Cache_Service_Endpoint 的读类/写类接口。与用户权限码是
  平行且独立的两套体系。
- **Service_Scoped_Namespace**: Cache_Service_Endpoint 实际用来读写底层
  Cache_Service 的最终命名空间，由 Consumer_Service 经 Service_Token 验证出的
  身份标识（Service_Key）与该次调用自带的 Cache_Namespace 组合而成。
  Consumer_Service 无法通过请求参数影响 Service_Key 部分——这是隔离得以
  成立的前提。
- **Remote_Cache_Service**: `ICacheService` 的第三种实现（继 `"memory"`、
  `"redis"` 之后），发布在独立包 `@optimus/cache-remote` 里。内部通过
  Service_Token 鉴权的 HTTP 调用访问 Cache_Service_Endpoint，对
  Consumer_Service 的业务代码而言与本地实现在行为契约上等价（包括
  Requirement 7 的优雅退化：网络故障时读操作视为未命中、写操作视为失败，
  不向业务代码抛出未处理异常）。

## Requirements

### Requirement 1: 统一缓存读写接口

**User Story:** As a 平台内部服务（如 server-sdk、限频模块）, I want 一个统一的
缓存读写接口, so that 我可以在不关心底层是内存还是 Redis 的情况下存取缓存数据。

#### Acceptance Criteria

1. THE Cache_Service SHALL 提供一个写入方法，接受 Cache_Key、Cache_Value 和
   可选 TTL 参数，并将该 Cache_Entry 存入缓存。
2. WHEN 调用方使用一个存在且未过期的 Cache_Key 读取缓存, THE Cache_Service
   SHALL 返回该 Cache_Key 对应的 Cache_Value。
3. WHEN 调用方使用一个不存在或已过期的 Cache_Key 读取缓存, THE Cache_Service
   SHALL 返回一个表示"未命中"的结果，且不抛出异常。
4. THE Cache_Service SHALL 提供一个删除方法，接受 Cache_Key，并将该 Cache_Key
   对应的 Cache_Entry 从缓存中移除。
5. THE Cache_Service SHALL 提供一个判断方法，接受 Cache_Key，返回该 Cache_Key
   当前是否存在且未过期。
6. WHERE 调用方需要一次性写入多个 Cache_Entry, THE Cache_Service SHALL 提供
   批量写入方法。

### Requirement 2: TTL 过期控制

**User Story:** As a 缓存的调用方, I want 为每条缓存数据指定存活时间, so that
过期数据能够被自动清理，不需要我手动维护过期逻辑。

#### Acceptance Criteria

1. WHEN 调用方写入 Cache_Entry 且指定 TTL, THE Cache_Service SHALL 在该 TTL
   秒数耗尽后，将该 Cache_Entry 视为不存在。
2. WHEN 调用方写入 Cache_Entry 且未指定 TTL, THE Cache_Service SHALL 对该
   Cache_Entry 应用一个平台默认 TTL 值。
3. THE Cache_Service SHALL 提供一个查询方法，接受 Cache_Key，返回该 Cache_Key
   剩余的存活秒数；若 Cache_Key 不存在则返回一个表示"不存在"的结果。

### Requirement 3: 缓存键命名空间隔离

**User Story:** As a 缓存的调用方（如限频模块、introspect 缓存模块）, I want
写入缓存的键与其他调用方相互隔离, so that 多个功能共享同一个缓存后端时不会
发生键冲突。

#### Acceptance Criteria

1. THE Cache_Service SHALL 要求调用方在读写操作中提供 Cache_Namespace，并将
   Cache_Namespace 与业务键组合成最终的 Cache_Key。
2. WHEN 两个调用方使用不同的 Cache_Namespace 写入相同的业务键, THE
   Cache_Service SHALL 将其存储为两条互不覆盖的 Cache_Entry。

### Requirement 4: 内置默认实现（Memory_Cache_Service）

**User Story:** As a 运维人员, I want 平台在不配置任何外部缓存服务的情况下也能
正常运行, so that 缓存能力不会成为部署的强制前置依赖。

#### Acceptance Criteria

1. WHERE Cache_Provider 配置为 `"memory"` 或未配置, THE Cache_Factory SHALL
   创建 Memory_Cache_Service 作为当前生效的 Cache_Service，且不依赖任何外部
   网络服务。
2. THE Memory_Cache_Service SHALL 维护一个容量上限；该容量上限的取值 SHALL
   通过环境变量配置，未配置时应用一个平台默认值。
3. WHEN 写入操作使已存储的 Cache_Entry 数量超过容量上限, THE
   Memory_Cache_Service SHALL 按最近最少使用（LRU）策略淘汰一条已存储的
   Cache_Entry。
4. IF 进程重启, THEN THE Memory_Cache_Service SHALL 丢失重启前存储的全部
   Cache_Entry。

### Requirement 5: 可插拔实现（Redis_Cache_Service）

**User Story:** As a 运维人员, I want 将缓存后端切换到 Redis, so that 多个服务
实例之间可以共享缓存数据，支持水平扩容。

#### Acceptance Criteria

1. WHERE Cache_Provider 配置为 `"redis"`, THE Cache_Factory SHALL 创建
   Redis_Cache_Service 作为当前生效的 Cache_Service。
2. THE Redis_Cache_Service SHALL 实现与 Memory_Cache_Service 相同的
   Cache_Service 接口契约。
3. WHEN 通过 Redis_Cache_Service 写入的 Cache_Entry 被另一个进程实例读取, THE
   Redis_Cache_Service SHALL 返回与写入值等价的 Cache_Value。

### Requirement 6: 配置驱动的实现切换

**User Story:** As a 运维人员, I want 通过环境变量选择激活哪个缓存实现, so that
切换缓存后端不需要修改业务代码。

#### Acceptance Criteria

1. THE Cache_Factory SHALL 读取一个环境变量以确定 Cache_Provider 的取值，
   命名与配置模式对齐 `STORAGE_PROVIDER` 的既有约定。
2. WHEN Cache_Provider 被配置为一个格式不合法的值（如空字符串或非字符串类型),
   THEN THE Cache_Factory SHALL 记录一条配置错误日志，并回退到创建
   Memory_Cache_Service。此场景与 Requirement 9.7 描述的"取值格式合法但对应
   Registration_Name 未在 Cache_Provider_Registry 中注册"是两种独立的失败
   模式：本条处理的是配置值本身不合法，Requirement 9.7 处理的是配置值合法但
   缺少注册记录，两者不应合并处理。
3. THE Cache_Factory SHALL 在同一进程生命周期内返回同一个 Cache_Service 单例
   实例，不重复创建。

### Requirement 7: 健康检查与降级兜底

**User Story:** As a 运维人员, I want 当 Redis 后端不可用时缓存能力仍然可用,
so that 外部依赖故障不会导致依赖缓存的功能整体失效。

#### Acceptance Criteria

1. IF Cache_Provider 配置为 `"redis"` 但初始化 Redis 连接失败, THEN THE
   Cache_Factory SHALL 记录一条错误日志，并创建 Fallback_Service 作为当前
   生效的 Cache_Service。
2. IF Redis_Cache_Service 已投入使用后，某次读写操作因连接不可用而失败, THEN
   THE Redis_Cache_Service SHALL 不向调用方抛出未处理异常，并将该次操作的
   结果视为未命中或写入失败。
3. THE Cache_Service SHALL 提供一个健康检查方法，返回当前的
   Cache_Health_Status。
4. WHILE Redis_Cache_Service 处于不可用状态, THE Redis_Cache_Service SHALL 按
   固定间隔尝试重新建立 Redis 连接；该间隔的取值 SHALL 通过环境变量配置，
   未配置时应用一个平台默认值。
5. WHEN Redis_Cache_Service 从不可用状态恢复为可用状态, THE
   Redis_Cache_Service SHALL 将 Cache_Health_Status 更新为 `"healthy"`。

### Requirement 8: 数据序列化往返

**User Story:** As a 缓存的调用方, I want 存入的复杂对象在读取时保持结构一致,
so that 我不需要在每次读写时手动处理序列化格式差异。

#### Acceptance Criteria

1. WHEN 调用方写入一个可 JSON 序列化的对象作为 Cache_Value, THE Cache_Service
   SHALL 在之后的读取操作中返回与写入对象结构等价的值。
2. IF 调用方写入一个不可 JSON 序列化的 Cache_Value（如包含循环引用的对象),
   THEN THE Cache_Service SHALL 向调用方返回一个明确的错误，而不是静默丢弃
   数据。

### Requirement 9: 可扩展的实现注册机制

**User Story:** As a 平台开发者（内部团队或被信任的合作方）, I want 通过一套
统一的注册接口接入自定义的 Cache_Service 实现, so that 我不需要修改
Cache_Factory 或平台核心代码就能让平台使用我提供的缓存后端。

#### Acceptance Criteria

1. THE Cache_Provider_Registry SHALL 提供一个注册方法，接受 Registration_Name
   和对应的 Provider_Factory_Function，并将该映射关系保存供后续检索。
2. THE Cache_Provider_Registry SHALL 提供一个解析方法，接受 Registration_Name，
   返回此前以该名称注册的 Provider_Factory_Function；若不存在该名称的注册
   记录，则返回一个表示"未注册"的结果。
3. THE Memory_Cache_Service SHALL 通过与外部调用方相同的注册方法，将自身的
   Provider_Factory_Function 注册进 Cache_Provider_Registry，不使用任何
   内置实现专属的注册路径。
4. THE Redis_Cache_Service SHALL 通过与外部调用方相同的注册方法，将自身的
   Provider_Factory_Function 注册进 Cache_Provider_Registry，不使用任何
   内置实现专属的注册路径。
5. WHERE 开发者提供一个实现 Cache_Service 接口的自定义构造逻辑, THE
   Cache_Provider_Registry SHALL 允许该开发者以一个新的 Registration_Name
   完成注册，且此过程不要求修改 Cache_Factory 或平台核心代码。
6. WHEN Cache_Factory 创建 Cache_Service 实例, THE Cache_Factory SHALL 以当前
   Cache_Provider 配置值作为 Registration_Name，通过 Cache_Provider_Registry
   的解析方法获取对应的 Provider_Factory_Function，而不是在自身内部以封闭
   分支枚举已知实现名称。
7. IF Cache_Provider 配置值对应的 Registration_Name 在 Cache_Provider_Registry
   中不存在注册记录, THEN THE Cache_Factory SHALL 向调用方抛出一个明确标识
   "配置的 Provider 未注册"的配置错误，且不静默回退到 Memory_Cache_Service。
   此失败模式与 Requirement 6.2 所描述的配置值格式错误场景相互独立：前者
   表示某个注册逻辑本应执行但未在 Cache_Factory 初始化前完成注册（需要被
   诊断出来以便定位遗漏的注册代码），后者表示配置值本身不符合既有取值约定。

本条 Requirement 描述的是注册机制本身的行为契约（谁能注册、如何注册、如何
解析），并不约束 Cache_Provider_Registry 的实现代码应该住在哪个 workspace
位置。该位置约束由 Requirement 10 单独规定：Requirement 9 中"不修改
Cache_Factory 或平台核心代码就能完成注册"这一诉求，前提是注册接口本身可以
被平台外的团队直接引用到——如果 Cache_Provider_Registry 的代码嵌在
`optimus-api` 内部，这条前提就不成立。两条 Requirement 需要放在一起理解：
Requirement 9 保证"注册路径在设计上是开放的"，Requirement 10 保证"这条
开放路径在物理上是可达的"。

### Requirement 10: 独立 Workspace 包边界

**User Story:** As a 平台外的开发团队, I want 仅依赖一个独立的缓存契约包就能
实现并注册自己的 Cache_Service, so that 我不需要引用 `optimus-api` 的任何
内部模块，也不需要平台方修改其应用代码来接纳我的实现。

#### Acceptance Criteria

1. THE Cache_Contract_Package SHALL 作为一个独立的 workspace 包发布，包含
   Cache_Service 相关的接口类型定义与 Cache_Provider_Registry 的实现，且
   该包的代码不嵌在 `optimus-api` 或任何其他 Host_Application 的 `src`
   树内。
2. THE Cache_Contract_Package 的 `package.json` SHALL 在 `name`、`main`、
   `types`、`publishConfig` 字段上，采用与仓库现有独立包（如
   `@optimus/server-sdk`、`@optimus/platform-client`）一致的结构：`name`
   遵循 `@optimus/xxx` 命名，`main` 与 `types` 指向构建产物目录，
   `publishConfig` 指定发布目标 registry。
3. WHERE Cache_Contract_Package 需要引用 workspace 内部的其他包, THE
   Cache_Contract_Package 的 `package.json` SHALL 以 `workspace:*` 声明该
   依赖，对齐现有独立包的既定做法。
4. THE Cache_Contract_Package SHALL 允许平台内置实现（Memory_Cache_Service）
   位于该包内部，或作为消费 Cache_Contract_Package 接口的独立子包；具体
   采用哪一种由 design 阶段决定，本条不对此做限定。
5. WHEN 平台外的团队仅依赖 Cache_Contract_Package（不依赖 `optimus-api` 的
   任何内部模块）, THE 该团队 SHALL 能够据此完成一个自定义 Cache_Service
   实现，并通过 Cache_Provider_Registry 完成注册。
6. THE Host_Application（如 `optimus-api`）SHALL 依赖 Cache_Contract_Package
   来获取 Cache_Service 接口类型与 Cache_Provider_Registry，而不是在自身
   `src` 树内重新定义这些类型。

### Requirement 11: 跨服务缓存访问入口（Cache_Service_Endpoint）

**User Story:** As a Consumer_Service（如 partner-service、marketing-service）,
I want 通过一个 HTTP 能力使用缓存, so that 我不需要在自己的进程里各自实例化
Cache_Service、各自持有连接信息与配置类环境变量。

#### Acceptance Criteria

1. THE Host_Application SHALL 暴露一组 Cache_Service_Endpoint 接口，覆盖
   Requirement 1、2 描述的读、写、删除、批量写入、判断存在、查询 TTL 六类
   操作。
2. THE Cache_Service_Endpoint SHALL 只接受 Service_Token 身份的调用，拒绝
   任何非服务身份（如管理员/C 端用户 token）的调用。
3. THE Cache_Service_Endpoint SHALL 要求调用方持有对应的 Cache_Grant
   （读类操作要求 `"cache:read"`，写类操作要求 `"cache:write"`），Cache_Grant
   的取值 SHALL 在每次请求时从服务目录实时查询，不信任 Service_Token 内
   携带的旧值。
4. IF 调用方未持有所需 Cache_Grant, THEN THE Cache_Service_Endpoint SHALL
   拒绝该请求，且不执行任何缓存读写操作。
5. THE Cache_Service_Endpoint SHALL 不暴露 Requirement 7.3 描述的健康检查
   方法——健康状态是 Host_Application 自身的运维关注点，不是 Consumer_Service
   需要的能力。

### Requirement 12: 调用方身份驱动的隔离（Service_Scoped_Namespace）

**User Story:** As a 平台运维人员, I want 不同 Consumer_Service 写入的缓存数据
严格隔离, so that 一个服务的缓存故障或误用不会波及、也无法读取到另一个服务的
数据。

#### Acceptance Criteria

1. WHEN Cache_Service_Endpoint 处理一次读写请求, THE Cache_Service_Endpoint
   SHALL 以该请求的 Service_Token 验证出的 Service_Key 与调用方提供的
   Cache_Namespace 组合成 Service_Scoped_Namespace，并以此访问底层的
   Cache_Service。
2. THE Cache_Service_Endpoint SHALL NOT 接受调用方通过请求参数直接指定
   Service_Scoped_Namespace 的前缀部分（即 Service_Key 段）——该段必须完全
   来自身份验证结果，调用方无法通过任何请求字段影响它。
3. WHEN 两个不同 Service_Key 的 Consumer_Service 各自使用相同的
   Cache_Namespace 与相同的业务键写入不同的值, THE Cache_Service_Endpoint
   SHALL 保证各自读取时只返回自己写入的值，不发生交叉可见。
4. IF 一个 Consumer_Service 尝试读取另一个 Service_Key 从未写入过的
   Service_Scoped_Namespace 组合, THEN THE Cache_Service_Endpoint SHALL
   返回"未命中"，而不是穿透到其它服务的命名空间。

### Requirement 13: 消费方 SDK（Remote_Cache_Service）

**User Story:** As a Consumer_Service 的开发者, I want 一个和本地实现同构的
`ICacheService` 实现, so that 我的业务代码不需要区分"用的是本地缓存还是跨服务
缓存"，只需要切换配置。

#### Acceptance Criteria

1. THE Remote_Cache_Service SHALL 实现与 Memory_Cache_Service、
   Redis_Cache_Service 相同的 Cache_Service 接口契约。
2. THE Remote_Cache_Service SHALL 通过与 Memory_Cache_Service、
   Redis_Cache_Service 相同的注册方法，将自身的 Provider_Factory_Function
   以 Registration_Name `"remote"` 注册进 Cache_Provider_Registry。
3. WHEN Remote_Cache_Service 调用 Cache_Service_Endpoint 遇到网络故障或
   非成功响应, THE Remote_Cache_Service SHALL 按 Requirement 7.2 相同的
   优雅退化契约处理：读类操作返回未命中，写类操作视为失败，不向调用方抛出
   未处理异常。
4. THE Remote_Cache_Service SHALL 发布在独立的 workspace 包
   `@optimus/cache-remote` 中，依赖 Cache_Contract_Package 获取接口类型，
   不依赖 `optimus-api` 的任何内部模块。
