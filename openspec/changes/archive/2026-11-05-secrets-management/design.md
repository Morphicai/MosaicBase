# Design

## Context

身份线已有可复用地基(见 proposal.md - Why):`AuthSecretCipher`(AES-256-GCM,密钥来自 `AUTH_SECRET_ENCRYPTION_KEY`,刻意独立于前端可用的 CryptoUtil)与 `op_auth_credential` 表(credentialRef 稳定句柄、版本化追加、`is_active`、轮换元数据)。但该表语义绑定身份 Connection,缺分组与按环境维度。部署控制面方案 v7(密钥管理部分)已定稿:自研薄层、不嵌入 Infisical/Vault;轮换传播与外部 SPI 对接为二期。

## Goals / Non-Goals

**Goals:**

- SecretGroup × 键 × 按环境值版本的领域模型与持久化(TypeORM 迁移)。
- write-only:值只进不出;清单与详情只暴露元数据(名称、各环境是否有值、引用方、最近轮换时间)。
- 服务端内部引用解析 SPI,供部署期注入消费;解析动作留审计。
- 管理端最小可用界面与统一守卫能力码。

**Non-Goals:**

- 不迁移、不改变身份线 `op_auth_credential` 的既有数据与语义。
- 不做轮换传播(config-stale)、外部 SecretStore 对接、运行时拉取注入(二期或永不做,见 proposal)。
- 不做浏览器端 E2EE;加密模型差异写进安全文档。

## Decisions

### D1 独立实体,复用 cipher

新建 `op_secret_group` / `op_secret` / `op_secret_value` 三表,复用 `AuthSecretCipher` 做值加解密,但**不**泛用 `op_auth_credential`。理由:身份凭据的生命周期绑定 Connection(随连接删除、按 connection 轮换),通用密钥绑定分组与环境;混表会让两边语义互相拖累。代价是两张三表模式相似的表,接受。

备选:扩 `op_auth_credential` 加 group/env 列——否决,身份线既有迁移与轮换逻辑会被波及。

### D2 值模型:按环境追加版本

`op_secret_value` 以 (secret, env, version) 唯一;写入即追加新版本并置为 active,同 env 旧版本保留(可审计、可回滚引用);**不提供按版本回读明文**。环境为自由命名字符串(与部署控制面 D7「环境自由命名」对齐),本变更不维护环境清单——环境合法性由消费方(部署控制面的环境映射)约束。

### D3 引用解析是内部 SPI,不是公开 API

`SecretResolver.resolve(ref: "group/KEY", env): Promise<string>` 仅注册为站内服务接口;管理 API 无返回明文的路由(含「仅本次展示」类设计也不做)。解析时校验:分组与键存在、该 env 有 active 值,否则抛稳定错误码供部署编排失败落摘要。每次成功解析写审计(调用方、ref、env、时间),不记值。

备选:注入经消息/文件通道——否决,部署控制面与密钥管理同进程,直接服务调用最简单。

### D4 权限与审计复用统一机制

能力码 `platform:secrets:read`(清单/元数据)、`platform:secrets:write`(建组/建键/写值/删)、`platform:secrets:rotate`(写新版本语义同 write,但单独授权以支持只许轮换不许改结构的角色);经平台统一守卫与通配匹配,不手写 `perms.includes`。全部写操作与解析进平台审计流。

### D5 MVP 轮换语义

改值 = 追加新版本。已注入到运行环境的旧值**不**自动失效;生效靠消费方重新部署(部署控制面 MVP 期手动触发)。这是有意接受的残余风险(MVP 引用方为个位数),写进安全文档;config-stale 传播链随二期。

## Risks / Trade-offs

- [服务端可见明文,非 E2EE] → 安全文档明示差异;密钥保护环境变量按既有约定处理,不打印、不入库明文。
- [SPI 被未来模块滥用为明文出口] → SPI 仅在服务端模块内注册,不进 HTTP 层;评审时检查无 controller 依赖它。
- [环境名自由导致错配] → 部署控制面注册应用时校验 manifest env 引用与目标环境映射;本变更只管存取。

## Migration Plan

新增一次 TypeORM 迁移建三张表,幂等可重复执行;回滚 = down 迁移删表(上线前无数据,风险低)。无既有数据迁移。

## Open Questions

(无阻塞性开放问题;config-stale 传播与外部 SPI 对接的细化随二期变更。)
