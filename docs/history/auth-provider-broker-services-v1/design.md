# Design

## Context

基于 `e6e7991` 的 RCAM、平台 Cookie、Provider Registry、服务目录和按服务隔离密钥；需求和架构见 `docs/history/auth/designs/AUTH_BROKER_FINAL_DESIGN.md`。旧 Remote sample 只有 `/assert`，管理发现仍含供应商分支；Better Auth 1.7.6 已完成源码调研但未集成。

## Goals / Non-Goals

**Goals:** 建立可复用的供应商服务协议、真实 Better Auth 独立服务和平台接入，交付实例／方法管理、逐能力检查、多路径与账号／会话闭环。

**Non-Goals:** 不将平台 Auth 拆成另一个主服务，不替换平台底层模型，不创建 auth-next/auth-native，不安装 Keycloak，不发布未实现的非 Google 社交或短信方式，不固化 CLI 验收到 CI。

## Decisions

### 1. 供应商微服务与模型边界

新增 ESM 包 `@optimus/auth-provider-better-auth-service`，依赖精确 Better Auth 1.7.6 和现有 Provider Contract、server-sdk、database-config。主服务只调用 HTTP，避免导入库类型、Cookie 和 Guard。为服务分配项目端口槽位并提供 health/manifest。Provider 数据独立，开发可共用 SQL 实例；业务表仍引用 ClientUser。

### 2. 协议 v1

复用服务目录和 `identity:assert` 授权，演进同一 `remote-provider` Driver。请求携带固定上下文：protocol、transactionId、realmKey、identityDomainId、integrationId、connectionId、methodKey、configFingerprint、nonce、expiresAt。元数据仅声明能力；运行／管理命令要求调用方身份与受众，第三方不得获得平台主密钥。

`/begin` 返回 credential-request/redirect/challenge；`/complete` 验证凭据或消费短期 ticket。Google 回调位于 Provider 自己的库路由；用户只携带不透明 ticket 回平台，平台经服务身份消费。取消、超时及配置改变拒绝过期 flow；不自动写重试，不保留旧 `/assert` 委托。

专用 HS256 proof envelope 使用服务自己的派生密钥，签名绑定响应身份摘要、上下文和 jti/iat/exp。平台按已登记服务派生对应验签材料，校验 type、sub、aud、摘要、nonce、源方法及当前授权；普通 service token 不作用户证明。摘要用同一 Contract 的确定性 JSON 编码。

### 3. 稳定身份与证明

复用 CanonicalIdentity 的域内唯一键，增加受审核 `provider-account` 证明：命名空间由平台按 Integration 和 Domain 固定，subject 为本次核实的供应商账号 ID。它与原始 Google iss/sub 分开。Remote 服务仅具 identity:assert 时只能返回基本身份；额外证明能力由平台明确注册准入，不能由 manifest 升级。

邮箱仍是候选，默认自动关联名单为空。新来源证据不足或候选冲突不发会话；Better Auth 的隐式邮箱关联关闭，同邮箱库拒绝不能被当作认证成功。现有原生仅用户名登录保持实际能力。

### 4. Better Auth 私有存储

服务拥有 `op_ba_user/account/session/verification`，自定义 TypeORM Adapter 支持官方 CRUD、count、事务和原子操作。每次操作包含不可由客户端覆盖的 Integration＋Domain scope；记录使用随机稳定 ID，唯一键带 scope，join 默认关闭。SQLite/MySQL 复用一份 MigrationInterface；不运行 Better Auth CLI migrate 或 synchronize。

库有唯一主邮箱，不替代平台多别名；需要映射平台登录别名时限定到选中 Connection 的准确凭据关系。库创建与平台归属不承诺分布式原子事务，失败保持待完成状态且没有业务会话。密码哈希迁移不在本期自动进行。

### 5. 实例管理与发布

Integration 保存共用公开配置、Credential 引用、独立本地 enabled 和安全发现快照。Connection 接通外键，保存稳定 methodKey、kind、interaction、实例版本和路径开关。readiness 表按 Connection＋能力记录配置指纹、stage、checkedAt/validUntil、原因与实际试登录时间。

Management Adapter 返回方法、上游 state 与发现完整性；导入方法键幂等，首次不自动发布新方法。实例来源改变需新实例；缺权限／失败记 unknown，不删除身份。Auth0 检查目标 Application Connection 分配；Supabase 基本 flags 与管理检查分开。手动与定时检查复用同一路径。

### 6. 会话和消费端

public-config、begin/complete 共用准入函数。暂停新登录不撤销已有会话；安全停用按范围撤销，并在 Session 校验中兜底。需要上游租约的 session 持久化上限，refresh 不丢失该值；ticket 期限不充当业务 Session 期限。

SDK 保持平台协议和状态订阅，支持显式 Connection 与多路径；注册按能力调度。后台用同一 Manifest 的字段定义，区分上游／本地／检查／发布。未知 kind/interaction 不假装成密码。CLI 新增必要的通用注册／供应商管理调用，仍可用 api call 组合验证。

## Risks / Trade-offs

- [Better Auth 回调公开 Hook 无法安全取得本次证明] → 先技术试点；无法完成的方式不发布，不依赖 private internalAdapter。
- [Scope/并发破坏唯一性] → 官方 Adapter 测试加 SQLite/MySQL 数据库约束、原子消费与跨 scope 行为测试。
- [第三方服务伪造证明类型] → manifest 不授信；平台部署期准入、固定 namespace、事务签名和当前服务授权。
- [真实 Google 缺凭据] → 本地 OIDC fixture 与真实 Provider 分开记证据，外部验收保持待完成，不能将 task 全勾选。
- [新依赖 lockfile 平台差异] → Linux 生成 pnpm lockfile，宿主只用 frozen-lockfile 验证安装。

## Migration Plan

先创建平台关联／readiness／租约和 Provider 私有表迁移，核对旧 integrationId 与既有身份；不自动按名称／邮箱合并数据。空库和现有 SQLite 备份副本验证，MySQL 使用相同迁移。更新调用方并删除旧 Remote endpoint 后部署，再通过 CLI 配置、发布、登录、撤销。失败关闭对应新路径，保留旧业务用户及原生用户名方式；涉及存量归属的迁移回滚先核对引用。
