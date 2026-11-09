# Mosaic Base 平台能力需求

> 定位：现状与目标范围文档，不是所有能力已完成的声明。实际交付看正式规范与归档任务，当前未完成项看 [TASKS](../TASKS.md)。

> 状态：需求基线草案
>
> 日期：2026-09-13
>
> 本文定义 L1 基础能力的边界、目标行为、Provider 扩展方式和验收标准。
> 本文描述“需要支持什么”，具体实现由对应 OpenSpec 决定。

本文描述长期平台目标。首个可自部署开源版本与官方演示站的范围见 [Public Build 需求](PUBLIC_BUILD_REQUIREMENTS.md)；首版优先级由该需求基线确定，不直接继承本文的终局排序。

外部竞品和架构参考见 [`COMPETITOR_REFERENCE_RESEARCH.md`](history/research/COMPETITOR_REFERENCE_RESEARCH.md)。
本文只保留经过筛选后的平台需求，不把任何单一竞品当作实现事实源。

当前运行组合与实现入口见[基础设施指南](INFRASTRUCTURE.md)，早期选型与实施流水保留在[历史研究](history/research/INFRASTRUCTURE_ABSTRACTION.md)。本页维护长期需求，不追踪实现进度或承诺全部能力已交付；进度只看Public Build总表和具体OpenSpec。

## 1. 产品目标

Mosaic Base 的核心产品不是内置多少业务模块，而是提供一套可控、可扩展、可验证的平台能力，
让一方、二方和后续三方应用在统一入口、身份、权限、数据和审计边界内运行。

平台能力必须满足：

1. 核心契约与具体 Provider 解耦。
2. 业务服务不直接依赖平台数据库或厂商 SDK。
3. 平台能够回答谁在调用、能访问什么、数据存在哪里、发生过什么。
4. 新增 Provider 不需要修改业务服务。
5. 低代码、AI 生成页面和外部应用使用同一套能力接口。

## 2. 终局能力地图

    L0 接入层
    ├── mosaic-admin            管理后台
    ├── optimus-next            C 端主站
    ├── zone / embed             页面承载
    └── client-sdk               页面侧平台 SDK
                 │
                 ▼
    L1 平台层
    ├── Identity                 身份、登录、会话
    ├── Authorization            角色、权限、策略
    ├── Gateway                  统一入口、Scope、Plane
    ├── Registry                 服务、Provider、Connector 注册
    ├── Secret / Config          密钥和运行配置
    ├── Database                 数据源、事务、迁移契约
    ├── Object Storage           文件对象存储契约
    ├── Collection               Schema 驱动的数据集合
    ├── Event / Outbox           事件记录和可靠投递
    ├── Notification             邮件、短信、Webhook
    ├── Audit / Observability    审计、日志、指标、Trace
    └── SDK                      C端、服务端、Embed SDK
                 │
                 ▼
    L2 扩展层
    ├── order-service
    ├── marketing-service
    ├── Auth Provider
    ├── Storage Provider
    ├── Notification Provider
    └── 业务扩展应用

> **删减记录（D8，明确损失不是延期）**：原 L2 的 `agent-service`（智能助理执行器，
> 承载 AI 补全/翻译等工具能力）与 `partner-service`（合伙人/积分/外部任务）已随
> release 删减整体移除。对应能力——智能助理控制台、任务执行轨迹、AI 补全/翻译执行器、
> 合伙人/积分账本/外部任务——**不再提供**，且当前路线图不承诺恢复；若未来重新提供，
> 须另行立项，不视为本文件既有需求的未完成项。

## 3. 统一概念

### 3.1 Capability

Capability 是平台对外提供的稳定能力，例如：

    ObjectStorage.upload
    Collection.record.create
    Notification.send
    Identity.verify

Capability 只定义行为、输入输出和错误契约，不包含厂商名称。

### 3.2 Provider

Provider 是同一 Capability 的具体实现，例如：

    ObjectStorage       Local / RustFS / R2 / Supabase / S3 / TOS / OSS
    Identity            Local / Supabase / Keycloak / OIDC
    Notification        SMTP / SendGrid / SMS / Webhook
    Database            PostgreSQL / MySQL / SQLite

### 3.3 Connector

Connector 是平台托管的一组外部连接配置，至少包含：

    connectorId
    providerType
    scope / tenant
    credentialRef
    capabilities
    healthStatus
    configurationVersion

Connector 负责配置、密钥引用、启停、健康检查和能力发现，不把认证、存储、通知和支付
强行合并成一个万能接口。

### 3.4 Scope 与 Tenant

当前 Scope 主要是 order、marketing 等服务域。未来云化时必须允许 Scope 组合为：

    tenant + service + capability

不能永久把 Scope 写死成 serviceKey，否则多租户和同一服务多实例会产生 breaking change。

## 4. 认证与身份需求

### AUTH-001：认证与授权分离

系统 SHALL 将以下职责分开：

    Authentication Provider → 验证凭据
    Identity Directory      → 映射内部身份
    Session Issuer          → 签发平台会话
    Authorization           → 角色、权限、策略

Provider 不得直接决定平台权限。

### AUTH-002：Provider SPI

平台 SHALL 提供与厂商无关的认证 Provider 接口，至少覆盖：

    beginLogin
    handleCallback
    verifyCredential / verifyToken
    refreshSession
    logout / revoke
    getProfile

### AUTH-003：首批 Provider

第一阶段 SHALL 支持：

1. local-password：当前管理员和 C 端账号密码登录。
2. oidc：通用 OIDC Provider。
3. oauth2：非完整 OIDC 的通用 OAuth2 Provider。

Supabase、Keycloak、ZITADEL、Auth0 和企业 IdP 优先通过 Generic OIDC 接入，而不是为每个
厂商复制一套登录逻辑。OIDC 是建立在 OAuth 之上的身份层，使用 Claims 表达用户身份。
参考：[OpenID Connect Core](https://openid.net/specs/openid-connect-core-1_0.html)

### AUTH-004：身份绑定安全

外部身份唯一键 SHALL 至少包含：

    providerId + issuer + subject

不能以 email 作为唯一身份依据。外部账号绑定必须经过已登录用户确认或重新认证。

当前外部身份只可由 Auth Provider Runtime 验证后写入 AuthExternalIdentity；系统不再提供
“传入 platform 和 externalUserId 就创建用户”的旧映射接口。

### AUTH-005：管理员与 C 端身份隔离

管理员身份和 C 端用户身份 SHALL 使用独立 realm、session、audience 和权限链路；两者
不得因为 email 相同而自动合并。

### AUTH-006：外部 Provider Token 不下发到 L2

外部 Token 只在平台认证边界内使用。L2 服务只接收平台签发的 client、admin 或 service
session/token。

### AUTH-007：密钥管理

Provider Secret SHALL 只通过 Secret Manager 或部署环境注入，不进入 manifest、前端包、
数据库普通业务字段和日志。

## 5. Object Storage 需求

本节是长期平台需求。多连接并存与后台动态配置的首版边界、配置切换协调和验收场景以[专项需求](history/public-build/STORAGE_MANAGEMENT_REQUIREMENTS.md)为准；当前可运行组合仍见[存储指南](STORAGE.md)，需求不等于已实现能力。

### STORAGE-001：核心只提供对象存储契约

L1 SHALL 提供最小对象存储接口：

    putObject
    getObjectStream
    headObject
    deleteObject
    listObjects
    createPresignedUpload
    createPresignedDownload

Multipart、复制、版本控制、Object Lock 等属于可选 Provider Capability，不能假设所有
Provider 都支持。

### STORAGE-002：文件元数据与对象本体分离

平台 SHALL 将文件元数据和对象内容分开管理：

    FileCatalog
    ├── fileId
    ├── providerId
    ├── bucket
    ├── objectKey
    ├── checksum
    ├── contentType
    ├── visibility
    ├── owner / tenant / scope
    └── lifecycle status

    Object Storage Provider
    └── 实际文件内容

### STORAGE-003：Provider 按 Profile 选择

存储 Provider 不得由请求参数直接决定。平台 SHALL 根据 tenant、service、business 或
storageProfile 解析目标 Provider。

### STORAGE-004：大文件直传

大文件 SHALL 优先采用：

    申请上传会话
    → 平台返回 presigned URL
    → 客户端直传 Provider
    → complete/HEAD 校验
    → FileCatalog 落库

不能让所有大文件都经过 optimus-api。

### STORAGE-005：Provider 分级

| Provider | 定位 |
|---|---|
| RustFS | 可选自部署对象服务，固定版本与独立持久卷 |
| Cloudflare R2 | 海外、边缘、低出口成本 |
| Alibaba OSS | 国内阿里云环境 |
| Tencent COS | 国内腾讯云环境 |
| Supabase Storage | 本轮服务端S3；原生RLS/REST/TUS扩展另验 |
| AWS S3 | 海外标准S3服务 |
| 火山引擎 TOS | 使用S3兼容入口和实际region |
| Local | 默认CMS持久化文件存储 |
| Memory | 仅测试，不能替代生产持久化 |

RustFS 官方文档支持常见 S3 工作流，但明确列出了 ACL、POST Object、部分 Multipart
等兼容差异，因此必须按能力矩阵接入。[RustFS S3 Compatibility](https://docs.rustfs.com/en/reference/s3-compatibility)

R2 支持 S3 和 Presigned URL，但 Presigned URL 使用 R2 S3 Endpoint，不能直接使用自定义域名。[Cloudflare R2 Presigned URLs](https://developers.cloudflare.com/r2/api/s3/presigned-urls/)

Supabase Storage 支持 S3、REST、TUS，但不支持 S3 Versioning，需要独立的 Supabase
Provider 语义。[Supabase Storage S3 Compatibility](https://supabase.com/docs/guides/storage/s3/compatibility)

### STORAGE-006：兼容性测试

每个 Provider SHALL 通过统一测试矩阵：

    put / get / head / delete
    presigned GET / PUT
    multipart（如果声明支持）
    checksum
    metadata
    private/public policy
    错误映射

## 6. Database 需求

### DB-001：数据库是平台能力，不是单一厂商

平台 SHALL 通过 Database Profile 选择数据源：

    engine
    connectionRef
    database / schema
    transactionCapabilities
    jsonCapabilities
    migrationVersion

### DB-002：分层支持，不承诺所有数据库通用

| 级别 | 数据库 | 作用 |
|---|---|---|
| Tier 1 | PostgreSQL | 未来参考实现 |
| Tier 1 | MySQL/MariaDB | 当前存量实现 |
| Tier 2 | SQLite | 单机、Demo、测试 |
| 独立能力 | MongoDB/Redis/Search | 有真实场景后单独设计 |

TypeORM 支持多种数据库并允许多个 DataSource，但 ORM 不会自动抹平 SQL 方言、事务和
索引差异。[TypeORM Getting Started](https://typeorm.io/docs/getting-started/)、[TypeORM Multiple Data Sources](https://typeorm.io/docs/data-source/multiple-data-sources/)

### DB-003：业务服务数据库隔离

L2 服务 SHALL 只能访问自己的 Database Profile：

    optimus-api       control database
    order-service     order database
    marketing-service marketing database

不得跨服务注入 Entity、JOIN 表或共享 Repository。

### DB-004：迁移优先，禁止自动同步

所有数据库 SHALL 使用可审计 Migration；生产环境 synchronize 必须关闭。MySQL 专用 SQL、
JSON_ARRAY、方言枚举和 mysqldump 不能出现在声称跨数据库的核心契约中。

### DB-005：事务边界

平台 SHALL 提供明确的 UnitOfWork/Transaction 边界。订单、积分、奖励和账本的一致性
不能依赖跨服务数据库事务，必须使用同步 API、幂等键和事件补偿。

## 7. Collection 需求

### COLLECTION-001：统一 Collection Runtime

Dictionary、Data Collection、Dynamic Content 和 Form 的底层数据模型 SHALL 收敛到：

    CollectionDefinition
    CollectionRecord
    CollectionPolicy
    CollectionVersion

### COLLECTION-002：不同产品只保留不同视图

    Form           = Collection 的输入视图
    DynamicContent = Collection 的内容视图
    Dictionary     = Collection 的低级键值视图
    DataCollection = Collection 的运营管理视图

不允许四套能力分别维护一套 Schema、权限和版本逻辑。

### COLLECTION-003：数据访问策略

每个集合 SHALL 明确：

    private
    public_read
    public_write
    user_private
    service_only

public_write 只能用于明确设计过的公开提交场景，不能用于订单、积分、奖励和账本状态。

### COLLECTION-004：Schema 和版本

集合 SHALL 支持：

- JSON Schema 校验
- schema version
- 记录版本或变更历史
- 字段级敏感数据声明
- 最大记录数和单用户额度
- 查询分页和字段白名单

### COLLECTION-005：低代码和 AI 页面

AI 只能生成待审核的 Schema 草稿，不能绕过平台校验直接写入生产集合。运营发布页面前
必须经过 Schema 校验、权限校验和版本发布流程。

## 8. Event、Notification 和 Connector 需求

### EVENT-001：Outbox 与投递分离

当前事件记录能力只能视为 Outbox/事件账本。完整事件能力还 SHALL 支持：

    订阅
    投递
    重试
    幂等
    失败记录
    Dead Letter
    消费游标

### EVENT-002：事件不是事务

事件 SHALL 被视为通知，不保证严格顺序和 exactly-once。关键业务结果必须由同步 API
和幂等状态机确认。

### EVENT-003：通知统一抽象

平台 SHALL 提供通知触发和模板契约，Provider 实现具体渠道：

    SMTP
    SendGrid
    短信
    Webhook
    站内通知
    Push

### CONNECTOR-001：统一连接管理

Auth、Storage、Notification 等 Provider 的配置、密钥引用、启停、健康检查和版本化 SHALL
统一进入 Connector 管理，但每种业务能力保留自己的运行时接口。

## 9. 审计、可靠性和安全需求

平台 SHALL 对所有 L1/L2 调用统一提供：

- requestId
- traceparent
- caller identity
- target service
- scope / tenant
- operation result
- latency
- error category

以下能力属于平台基座，而不是业务服务自行实现：

    rate limit
    idempotency
    quota
    audit
    error normalization
    secret redaction

## 10. 当前代码中的冗余和迁移方向

### 保留并加强

    @mosaic-base/permission
    Gateway / Service Registry
    @mosaic-base/server-sdk
    @mosaic-base/platform-client
    @mosaic-base/client-sdk

### 合并

    Dictionary + DataCollection + DynamicContent → Collection Runtime
    StorageFactory + StorageResolver + ConfigService → StorageRegistry/Router
    事件记录 + 事件查询 → Outbox/Delivery 模型

### 逐步迁出核心

    S3兼容/Aliyun 厂商实现
    支付 Provider
    预约/邀请/奖励业务
    Socket.IO 大文件上传
    MySQL 专用备份实现

### 清理候选

    CASL 的无实际消费路径
    旧 MenuService / routes.bak
    重复的 optimus-api-client
    永久文件 URL 方法

清理前必须完成 zero-use 扫描和对应测试迁移，不能只根据文件名删除。

## 11. 非目标

当前不要求：

- 同时支持所有数据库和所有 S3 扩展特性
- 立即迁移全部 MySQL 数据
- 立即实现真实支付
- 立即实现三方源码沙箱
- 立即支持共享部署的真多租户
- 立即引入 Kubernetes、Helm 或 MQ

## 12. 实施优先级

    P0  gateway-runtime-hardening 收口
    P0  Auth Provider SPI + 身份绑定安全
    P0  Secret / Config / Scope / Tenant 上下文
    P1  Object Storage 多 Provider + 预签名直传
    P1  Database Profile + Migration/Dialect 契约
    P1  Collection Runtime 合并
    P1  Event Delivery + Notification
    P2  Content 多语言、Page/Block
    P2  第一个营销活动扩展
    P3  三方源码构建、沙箱和 Marketplace

## 13. 验收总标准

满足以下条件后，平台基础能力才算完成：

1. 新增 Provider 不修改业务服务代码。
2. L2 服务不能访问平台或其它服务数据库。
3. 所有外部请求经过 Gateway 和对应身份边界。
4. 文件大对象可以直传，且平台保留元数据和审计记录。
5. Collection、Form、Dynamic Content 使用统一 schema/version/policy。
6. 事件可以追踪、重试和补偿。
7. 所有关键操作都能按 requestId、caller、scope、tenant 追踪。
8. 至少一个真实业务扩展在不修改基座业务代码的情况下完成接入。
