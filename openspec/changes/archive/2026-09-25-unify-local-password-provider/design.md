# Design

## Context

见 [proposal.md](proposal.md)。当前 `username-password` Connection 只用于在旧
`ClientUserService` 登录/注册前检查启用状态；密码哈希、username/email/phone 与业务资料均存于
`op_biz_client_user`，且该路径直接调用 Session Service。外部 Provider 已使用
Connection → Driver → Runtime → External Identity → ClientUser → Session 主链路。

## Goals / Non-Goals

**Goals:**

- 让内置用户名密码使用与 Auth0/Supabase 相同的 Realm、Connection、transaction、身份映射和
  平台 session 主链路。
- 将本地登录标识与密码凭据的事实来源移至 Auth-owned TypeORM entities，同时保持已有 ClientUser
  userId 与登录凭据可用。
- 让管理端与 C 端只消费强类型、无 Secret 的 Provider Policy；安全底线由服务端固定强制。
- 让本地、外部身份可显式绑定到同一 ClientUser，且不引入 email/phone 自动合并。

**Non-Goals:**

- 不在本 change 接入真实短信或邮件投递供应商；没有受支持投递通道时找回入口保持关闭。
- 不把 Auth 立即拆为独立部署服务，也不将 ClientUser 的业务资料整体迁移到新的用户表。
- 不在本 change 设计或发布 C 端登录 SDK、Portal 登录/注册页面；它们将在 API 与管理后台稳定后单独重构。
- 不自动把历史 `ClientUserExternalAccount` 迁移为 Auth0/Supabase 身份；该兼容模型单独审计后处理。
- 不允许管理员自定义任意密码正则、哈希算法或限流参数。

## Decisions

### 1. ClientUser 保留为业务主体，新增 Auth-owned 本地身份数据

新增 `AuthLocalIdentifier` 与 `AuthLocalCredential`：前者归属 Identity Domain、Connection 与
ClientUser，存储标识类型、规范化查找指纹、验证/启用状态和必要的展示密文；后者关联本地
External Identity，存储自适应单向密码哈希、hash version 与凭据变更时间。email/phone 的查找值
使用受版本化 Auth key 保护的确定性指纹，原值仅在确有展示/验证需要时加密保存；密码永不加密
可逆保存。

`op_biz_client_user` 继续保存 `userId`、nickname、avatar、status 与业务侧生命周期字段。旧
`username/email/phone/password_hash` 在迁移期只作为导入源与兼容读取字段，不再作为新认证事实。

替代方案是继续在 ClientUser 增加 verification、lockout、passwordVersion 等列。拒绝原因是这会把
Provider-specific 认证状态继续扩散到业务用户表，阻碍未来的 Auth service extraction。

### 2. 本地身份也使用 External Identity，不让 Driver 创建用户

每个本地账号拥有固定身份：

```text
issuer  = optimus://local/<identity-domain-key>
subject = client-user:<userId>
connection = username-password
```

`LocalPasswordDriver` 只通过 Auth-owned store 查找标识并校验凭据，然后返回
VerifiedExternalIdentity。Identity Directory 仍是唯一可创建/解析 ClientUser 与
AuthExternalIdentity 的位置。注册由 Auth Runtime 中的 native enrollment capability 原子创建
ClientUser、External Identity、identifier 与 credential，再按 Policy 决定是否签发 session。

替代方案是让 Driver 返回 `userId` 或直接调用 ClientUserService。拒绝原因是 Driver 将获得平台
用户创建权，破坏当前 Provider contract 的信任边界。

### 3. Policy 分为平台安全基线、Connection 与 Binding 三层

`LocalPasswordPolicy` 只允许配置：可用 identifier 类型、注册状态、受限的最小/最大长度、验证要求
和已经具备交付能力的恢复方式。平台服务端定义绝对最小长度、允许的最大范围、自适应哈希策略、
transaction TTL、IP/identifier/Realm 限流、统一错误响应和密码日志脱敏。Realm binding 只处理可见性、
排序和默认入口。

Policy 必须经 Provider Catalog schema 校验、版本化保存，并以安全公开 descriptor 暴露给 C 端；页面
不保留一套复制的规则。替代方案是让管理员提交 JSON 或让 C 端定义密码规则。前者不可审计且可产生
危险配置，后者会产生客户端与服务端行为漂移。

### 4. 公开登录方式 discovery 是未来消费端的稳定边界

新增 Realm-scoped discovery，返回每个可展示标准 Connection 的 key、显示信息、交互类型和公开
descriptor。当前 API 与管理后台以此作为可验证的公开契约；未来 Portal/SDK 重构后按该结果显示
Auth0、Supabase 或 credential 表单。配置仍在服务端，浏览器不得获得 runtime/provisioning Secret。

### 5. 未上线阶段直接删除旧认证端点，不保留平行 Runtime

新的唯一 API 是 begin → credential-request → complete，注册进入 native enrollment capability，
刷新统一使用 `/auth/session/refresh`。项目尚未正式上线，没有需要保护的线上兼容窗口，因此旧
`/client-user/login`、`register`、`refresh` 直接删除；保留 facade 只会延长第二条认证链路的寿命。
调用方审计负责区分当前可运行后端与尚未迁移的 Portal/SDK：后者明确归入
`portal-auth-consumption` change，在迁移完成前不得被文档描述为可用消费端。

## Risks / Trade-offs

- [迁移中本地用户丢失登录能力] → MySQL/SQLite 上使用可重跑、幂等 backfill；迁移前后对 userId、
  identifier 数、credential hash 数和可登录性做核对，保留 rollback 到只读旧字段的窗口。
- [identifier 规范化导致碰撞] → 每种标识类型定义明确规范化规则；先 dry-run 报告冲突，冲突用户不
  自动迁移并由管理员处理。
- [Policy 配错使用户无法登录] → Policy schema、平台下限、preview、配置版本审计与最后有效版本回滚。
- [存量 Portal/SDK 继续调用已删除端点] → 仓库审计明确列出并由
  `portal-auth-consumption` change 接管；当前文档、权限基线与运行时不得继续宣称旧端点可用。
- [外部资料覆盖用户资料] → 本 change 只初始化空 display 字段；后续登录更新 identity snapshot，不
  自动覆盖用户维护的 nickname/avatar。

## Migration Plan

1. 先增加 Auth-owned entity/migration、Policy schema 和只读 discovery，不切换登录入口。
2. 为 canonical `default-client` 的历史本地用户生成 local External Identity、identifier 与 credential；
   生成迁移报告并验证 userId 保持不变。
3. 启用 LocalPasswordDriver 与统一 begin/complete/registration；在隔离 SQLite 和干净 MySQL 中验证新旧
   用户、重复标识、禁用、撤销、过期与回滚。
4. 删除旧 Controller 认证入口并完成调用方审计；Portal/SDK 消费端另开重构 change。
5. 移除业务用户表中的认证读取路径；历史物理列删除另开 schema cleanup change，避免把不可逆 DDL
   混入本次运行时切换。
