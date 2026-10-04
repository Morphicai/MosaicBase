# Auth 账号、身份与标识模型

## 唯一性到底约束什么

平台业务用户只有稳定的 UUID `ClientUser.userId`。唯一性指同一 Identity Domain 内一条正式标识或受信身份锚点至多归属一个用户，不代表一个自然人、一个展示邮箱必然只对应一个用户。

Realm 是登录入口，Domain 是归属边界；管理员自建并选择共享或隔离，不内置地区。邮箱、手机号、用户名是可分别开放的登录别名，不要求用户同时具备三项，也不是三个数据库主键。

## 数据关系

```mermaid
erDiagram
    DOMAIN ||--o{ REALM : scopes
    DOMAIN ||--o{ IDENTIFIER : owns
    DOMAIN ||--o{ EXTERNAL_IDENTITY : scopes
    DOMAIN ||--o{ CANONICAL_IDENTITY : scopes
    CLIENT_USER ||--o{ IDENTIFIER : binds
    CLIENT_USER ||--o{ EXTERNAL_IDENTITY : authenticates
    CLIENT_USER ||--o{ CANONICAL_IDENTITY : anchors
    CLIENT_USER ||--o{ SESSION : opens
    REALM ||--o{ SESSION : enters
    CONNECTION ||--o{ EXTERNAL_IDENTITY : proves
    CLIENT_USER {
      uuid user_id PK
    }
    IDENTIFIER {
      bigint identity_domain_id FK
      uuid user_id FK
      string identifier_kind
      string lookup_digest
      datetime verified_at
    }
```

| 表/对象 | 核心关系 |
| --- | --- |
| op_biz_client_user | 稳定 user_id，业务外键只引用它 |
| op_auth_identity_domain / op_auth_realm | Domain 的 linkPolicy；Realm 选择 Domain 和入口 |
| Integration / Connection / Realm Binding | 供应商实例、执行路径与项目发布 |
| op_auth_external_identity | Domain + Connection + issuer + subject → userId |
| op_auth_canonical_identity | Domain + 受信 issuer/subject 锚点 → userId |
| op_auth_account_identifier | Domain + kind + 标准化值的 HMAC 摘要 → userId |
| claim/challenge 与标识审计 | 待验证、过期、换绑/解绑历史；不占正式查找键 |
| op_auth_session | 用户、Realm、路径、认证时间、撤销及账号安全上下文 |

实体与实现：[标识](../packages/optimus-api/src/system/client-auth/entities/auth-account-identifier.entity.ts)、[外部身份](../packages/optimus-api/src/system/client-auth/entities/auth-external-identity.entity.ts)、[锚点](../packages/optimus-api/src/system/client-auth/entities/auth-canonical-identity.entity.ts)、[归属服务](../packages/optimus-api/src/system/client-auth/client-identity-directory.service.ts)。

## 数据库约束

- `UNIQUE(identity_domain_id, identifier_kind, lookup_digest)`：正式邮箱/手机/用户名在 Domain 内唯一；不包含 Connection，所以不为每个供应商复制别名归属。
- `UNIQUE(identity_domain_id, connection_id, issuer, subject)`：同一外部主体不会指向两个用户。
- `UNIQUE(identity_domain_id, canonical_issuer, canonical_subject)`：受信锚点在 Domain 内唯一，可连接不同路径。

标识值由统一标准化函数处理，查找用带密钥摘要，必要展示值加密保存；不能用普通 profile.email 字段、昵称或客户端成功声明替代归属索引。一个用户可有多个正式别名。

## 当前归属判定顺序

1. Runtime 先验证本次身份、声明来源及时间，Directory 读取该 Domain 的策略。
2. **准确 ExternalIdentity 已存在**：返回原用户，更新安全展示资料；新联系值只在未占用时绑定，不夺走他人的别名。
3. **受信锚点已有归属**：复用稳定用户；多个锚点指向不同用户时冲突，不静默合并。
4. **新的身份带可信邮箱**：按正式别名找候选；只有新旧证明来源都允许自动关联、现有账号也满足安全条件时复用。存在本地密码或不满足条件的候选要求独立旧账号再认证。
5. **新的身份只有已有手机号候选**：没有稳定锚点时要求独立账号证明，不能仅靠当前号码控制权接管旧账号。
6. 没有候选时按准入/注册策略建立用户与稳定身份；未验证声明不抢正式唯一键。没有稳定锚点的未验证邮箱可按 pending 策略要求补证。

并发首次认证由事务和唯一索引收敛，不能只靠应用层先查询再插入。

## 邮箱变化与后来验证

稳定主体优先于邮箱：GitHub 等上游修改主邮箱后，同一已绑定 issuer/subject 仍进入原 userId。新邮箱验证与占用另行处理；若新邮箱已属于另一用户，当前实现保留原账号并不转移别名，也不自动合并两人的业务数据。

两个未绑定身份若都能提供 Domain 允许的可信同邮箱证明，可以进入同一账号。若某身份已先绑定到另一个账号，后来验证邮箱不会自动改写那个稳定映射。这个区别见 [两次登录流程](AUTH_TWO_PROVIDER_LOGIN_FLOWS.md)。

Google/Microsoft 等名称不构成证明。额外 upstream 锚点或 verifiedEmail/verifiedPhone 必须由已准入 Driver 核验；仅有普通 email/email_verified、用户可编辑 metadata 或前端值不足以自动关联。未提供该能力的具体适配器不能宣称已支持所有跨供应商合并。

## 管理、绑定与恢复

Domain 可选择允许的邮箱/手机号证明来源及自动关联策略；Realm 发布登录方式与 Domain 归属策略是两个决定。换绑/解绑要当前账号的新近认证、新标识证明及所需通知通道，未配置投递器时相关操作拒绝执行。

已归属他人的标识返回受控冲突，不泄露其资料、不抢占。争议只记录处置，不自动迁移用户或业务表。跨 Domain 不因字符串相同自动关联。手机号回收与单因素限制见 [风险边界](AUTH_PHONE_OTP_RISK.md)。
