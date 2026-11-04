# Proposal

## Why

当前管理端账号开通只有两条路：超管直接在用户管理里建账号（需要管理员先知道并转告密码），或 SSO 预绑定（要求管理员预先拿到 IdP 侧的 issuer + subject——现实中管理员根本不知道 sub 是什么）。缺一条「管理员只管发邀请、用户自助完成认证、系统把外部身份钉死」的受控开通通道。这是企业客户交付时最先被问到的问题，也是后续 SCIM 目录同步的前置能力（SCIM 写入的就是同一套预绑定行）。

## What Changes

- 新增**邀请管理**：管理员（超管）按邮箱创建邀请，系统生成一次性 token 并通过既有邮件通道投递；邀请可撤销、可重发、有有效期（默认 7 天）。
- 新增**邀请接受闭环**：受邀人点击链接后先完成邮箱归属验证（复用既有 claim 验证码机制），然后二选一激活：
  - **外部 SSO 激活（推荐路径）**：引导至邀请指定的方式完成企业 SSO 登录，回调时用 IdP 断言的 `issuer + sub` 回填预绑定行并钉死；此后登录只认 `(connection, issuer, sub)`，邮箱变更不影响登录。
  - **本地密码激活（降级路径）**：受邀人直接设置本地密码，成为管理后台本地账号（当邀请未指定外部方式或方式不可用时）。
- **严格邮箱匹配**：SSO 回调携带的已验证邮箱必须与邀请邮箱一致才允许钉死；不一致即拒绝并提示管理员核对。不提供自动降级到人工认领，补救走既有 dispute/管理员人工通道。
- 预绑定模型扩展：`AdminAuthIdentityEntity` 增加 **PENDING_CLAIM 待认领状态**（登记时只持邮箱 digest 作 join key，尚无 subject），首登回调完成钉死后进入既有 PENDING → 已验证流转；同一 `(connection, issuer, subject)` 唯一约束不变。
- 全程审计：邀请创建/撤销/重发/接受/钉死成功与失败均落 OperationLog；token 只存哈希，不回显、不进日志。

## Capabilities

### New Capabilities
- `admin-invitation-onboarding`: 管理端邀请制账号开通——邀请创建/投递/撤销/重发、邮箱验证、SSO 首登钉死 sub 或本地密码激活、严格邮箱匹配与人工补救边界。

### Modified Capabilities
- `admin-sso-authentication`: 预绑定授权模型扩展——除登记完整 (issuer, subject) 外，允许以邮箱为 join key 的 PENDING_CLAIM 预绑定；SSO 完成服务在回调时认领该预绑定并钉死 sub。

## Impact

- **数据模型**：`AdminAuthIdentityEntity` 增加状态枚举值与邮箱 digest 列（可空，仅 PENDING_CLAIM 行持有）；新增邀请表（token 哈希、邮箱、目标方式、过期、状态、审计字段）；TypeORM 迁移随本变更提供（DB_SYNCHRONIZE=false 约束不变）。
- **API**：新增管理端邀请 CRUD 端点（`auth-control-plane` 控制面下）与受邀人公开接受端点（`/auth/invitations/*`，AllowAnonymous + token 校验）；SSO 完成服务（`admin-sso-completion.service.ts`）增加 PENDING_CLAIM 认领分支。
- **UI**：管理后台身份工作区/用户管理增加「邀请」入口与邀请列表；受邀人落地页（Accept Invitation）在 admin 应用内新增公开路由。
- **邮件**：复用既有 CONTACT_VERIFICATION_SENDER 通道与模板体系，新增邀请模板。
- **安全边界**：邀请 token 一次性、限时、哈希存储；邮箱严格匹配防钉错人；SSO 路径继承 D10 enforced 域名全局约束与 D11 能力泳道判定；本地密码激活路径沿用登录保护与验证码约束。
- **不改**：C 端 client-jit JIT 建档语义、三层模型（Integration/Connection/Realm）、既有预绑定 `register()` 的完整 subject 登记路径（两种形态并存）。
