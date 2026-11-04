# Design

## Context

现状（identity-source-method-application 收尾后）：

- 管理端 SSO 要求预绑定：`AdminAuthIdentityEntity` 唯一键 `(connectionId, issuer, subject)`，状态机 `PENDING / LINKED / REVOKED`；`AdminSsoCompletionService` 回调时按完整 `(connectionId, issuer, subject)` 查行，`PENDING` 首登转 `LINKED`，无行或未 `LINKED` 拒绝建会话。
- `AdminIdentityLinkService.register()` 要求登记时持有 issuer + subject（D9/D11：只允许落在已发布到管理完成泳道的方式上），全程 OperationLog。
- 邮箱验证闭环已存在：`AccountIdentifierClaimService.begin/confirm`（验证码 proof 落 `platform-contact-verification / email-code`），邮件经既有 `CONTACT_VERIFICATION_SENDER` 通道投递。
- 邮箱存储/查找基础设施已存在：`lookupDigestV1(AUTH_IDENTIFIER_LOOKUP_KEY, "email", normalized)` HMAC digest + `encryptIdentifierValue` 密文，规范化走 `normalizeIdentifier`。
- IdP 邮箱可信门槛已存在：`trustedEmailCandidate()`（`email_verified` 证明 + `linkPolicy.trustedEmailSources` 白名单）。

动机见 proposal.md——管理员不可能预先知道受邀人在企业 IdP 里的 sub，需要「邮箱为 join key、首登回填钉死」的待认领形态。

## Goals / Non-Goals

**Goals:**
- 邀请全生命周期：创建/投递/重发/撤销/过期/接受，token 哈希存储、一次性、限时。
- 双激活路径：SSO 首登钉死（主路径）与本地密码激活（降级路径），同一邀请闭环承载。
- 严格邮箱匹配：SSO 回调的已验证邮箱与邀请邮箱规范化一致才允许钉死，不一致拒绝并留审计。
- 全程可审计、防枚举、token 不外泄。

**Non-Goals:**
- 不做 C 端用户邀请（C 端保持 JIT 语义）；本变更只管管理端账号开通。
- 不做 SCIM（后续独立变更；本变更的预绑定扩展即其落库目标）。
- 不做批量邀请（CSV/批量导入后续按需叠加）。
- 不改 C 端 `AuthAccountIdentifier` 归属语义与 dispute 通道。
- 不做「邮箱不匹配时的登录态内自助认领」——严格模式为唯一自动路径，人工补救走管理员核对后重发邀请。

## Decisions

### D1：邀请与预绑定分离成两张表，受邀接受时才落预绑定行
新增 `AdminInvitationEntity`（独立表）承载邀请生命周期：`invitationId / emailDigest / emailCiphertext / targetUserId(可空,既有账号激活) / newAccountProfile(可空,新建账号的账号名/姓名) / connectionId(可空,指定 SSO 方式) / tokenHash / status(pending|accepted|revoked|expired|delivery-failed) / expiresAt / createdBy / acceptedAt` 等。预绑定行只在钉死（SSO 路径）或激活（本地路径）时创建。

备选：直接在 `AdminAuthIdentityEntity` 上加 PENDING_CLAIM 行（邮箱 digest 列）。否决——预绑定表的唯一键是 `(connectionId, issuer, subject)`，待认领行没有 issuer/subject，硬塞进去要放宽三列非空约束、污染唯一键语义，且邀请元数据（token/过期/重发次数）不属于身份链接表。分离后预绑定表语义不变，邀请表可独立过期清理。

### D2：状态机扩展——`AdminAuthIdentityStatus` 不加新值
既有 `PENDING`（已登记待首登验证）语义正好覆盖邀请钉死后的行：SSO 路径在回调中直接创建 `LINKED` 行（回调本身就是验证）；本地密码路径若同时登记了 SSO 方式，可创建 `PENDING` 行等首登确认。邀请自身状态机在邀请表上，两个状态机不混。

备选：加 `PENDING_CLAIM` 枚举值。否决——它描述的是邀请的状态而非身份链接的状态；spec 层说的「PENDING_CLAIM 预绑定」在实现上就是「邀请行 pending + 尚无预绑定行」，语义更干净。

### D3：邮箱作为 join key 的信任门槛复用 trustedEmailCandidate 同款规则
回调认领时，从 `VerifiedAdminIdentity`（或等价载荷）取邮箱证明，要求：proof 存在、来源在身份域 `linkPolicy.trustedEmailSources` 白名单内、`normalizeIdentifier` 后与邀请邮箱 digest 一致。三条任一不满足即拒绝。不复用函数本体（它在 client 目录域，参数形态不同），抽一个共享小helper（规范化 + digest 比较）到 `auth-login-domains` 同层，两侧各自调用。

备选：信任 IdP 裸 email 字段（不看 verified 标志）。否决——未验证邮箱可被 IdP 租户内用户自称，等于把钉死权交给冒用者。

### D4：钉死在 SSO 完成服务内同事务完成
`AdminSsoCompletionService` 增加认领分支（在「按 (connectionId, issuer, subject) 查行」 miss 之后、拒绝之前）：
1. 取邮箱证明 → 查 `AdminInvitationEntity`（status=pending、未过期、connectionId 匹配或为空）；
2. 命中则校验该方式当前仍发布在管理完成泳道（复用 `isPublishedToPrebindLane`）；
3. 事务内：创建/更新预绑定行（LINKED + verifiedAt + createdBy=invitation.createdBy）、目标账号（新建账号路径：先创建 `UserEntity` 再建行；既有账号激活：直接建行）、邀请标记 accepted、OperationLog 落「邀请钉死」；
4. 唯一键冲突（sub 已被占用）→ 事务回滚，返回明确冲突反馈。

备选：独立的 invitation-claim 端点先创建预绑定行再重定向走 begin。否决——多一次往返且引入「已建行但未验证」的中间态窗口；回调内原子认领没有该窗口。

### D5：受邀人落地页在 mosaic-admin 内新增公开路由
`/invite/:token`（公开，不走 BFF 会话）：第一步邮箱验证码（调用新的公开端点 `/auth/invitations/:token/begin-verify` + `confirm-verify`，内部复用 claim 发送/校验管线但挂邀请命名空间），第二步按邀请载荷展示「使用 <方式名> 登录激活」按钮（发起管理域 begin，带 `invitationToken` 关联参数）或本地密码表单（`POST /auth/invitations/:token/activate-local`）。

备选：Portal 侧承载落地页。否决——管理账号开通属于管理域，Portal 是 C 端参考应用；且 admin 应用已有公开 `/setup` 先例。

### D6：token 与验证码的安全参数
- 邀请 token：32 字节随机、URL-safe base64、仅存 SHA-256 哈希；默认 7 天有效（`ADMIN_INVITATION_TTL_HOURS` 可配，范围 1h–30d）。
- 重发 = 轮换 token（旧哈希作废），防链接泄露后不可控。
- 接受端点限流：复用既有登录保护/验证防护阈值；无效 token 一律返回同一通用 404 文案（防枚举），响应不区分不存在/过期/撤销/已使用。

### D7：新建账号路径的默认权限收敛
邀请可指定「新建管理员账号」：钉死/激活成功时创建 `UserEntity`（账号名取邮箱 local-part 规范化，冲突时管理员创建邀请时显式指定）。**默认不授任何业务角色**——仅获得登录后台的最低能力，角色由超管事后在用户管理分配。备选「邀请时预选角色」：本期不做（超管事后分配已够用，避免邀请表单变成权限编辑器）。

## Risks / Trade-offs

- [邮件通道未配置时邀请不可用] → 创建邀请时探测发送器配置，缺失即明确报错（不静默创建发不出去的邀请）；本地/测试环境允许 `invitationLink` 仅在服务端日志不可见的前提下经管理端一次性展示（token 不回显红线 → 改为：测试环境通过 TEST_MODE 夹具读取，生产强制邮件通道）。
- [受邀邮箱拼写错误导致邀请悬空] → 邀请列表展示邮箱密文解出的明文（仅管理端、带审计）；支持撤销重发。
- [IdP 不返回 email_verified 导致无法钉死] → 该方式的邀请在创建时给出警告（驱动能力探测）；不放宽信任门槛。
- [邀请有效期内方式被停用] → 接受时降级到本地密码路径并在邀请列表标记「方式不可用」；钉死前再次校验泳道发布状态（D11 判定复用）。
- [新建账号与既有账号用户名冲突] → 创建邀请时即校验账号名唯一（fail fast），不接受时撞唯一约束。

## Migration Plan

- TypeORM 迁移：新增 `op_auth_admin_invitation` 表；`AdminAuthIdentityEntity` 无结构变更（D2 决策下不加列不加枚举值）。
- 无存量数据迁移；旧行为（完整 subject 预绑定、直接建号）完全保留。
- 回滚：反向迁移删表即可——邀请表独立，无外键指向既有表（targetUserId 为软引用 + 应用层校验），删除不影响既有身份数据。

## Open Questions

- 邀请邮件模板的中英文案与站点品牌变量（实施时按既有邮件模板体系落位，不影响契约）。
