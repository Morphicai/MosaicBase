# Design

## Context

现状（邀请制开通落地后）：

- `FeishuWebProvider.complete()` 走三段上游调用（app_access_token → user_access_token → userinfo），产出 `VerifiedExternalIdentity{issuer, subject}`，但 `FeishuEnvelope` 没有邮箱字段，返回的身份无 `verifiedEmail`。
- 邀请制认领（`AdminInvitationService.claimByEmailProof`）要求 IdP 邮箱证明存在、来源在身份域 `linkPolicy.trustedEmailSources` 白名单内、规范化后与邀请邮箱一致——三者缺一即拒。
- 飞书 userinfo（`/open-apis/authen/v1/user_info`）在应用开通 `contact:user.email:readonly` 后返回 `email`（企业邮箱）与 `enterprise_email` 字段；未开通时字段缺省，接口不报错。
- 真实联调凭据约定：`.env.auth-e2e.local`（git 忽略，值不回显），已有 `AUTH_E2E_*` 先例。

## Goals / Non-Goals

**Goals:**
- 飞书路径产出可供邀请钉死消费的邮箱证明。
- 真实自建应用全链验收（邀请 → 飞书登录 → 钉死 → 管理会话），产出可复核的验收记录。
- 不破坏既有飞书登录路径（无权限应用的租户照常登录）。

**Non-Goals:**
- 不做飞书 C 端 JIT 的语义变更（证明产出对 C 端同样可见，由身份域白名单决定是否采信）。
- 不做 Slack（独立变更 slack-oidc-onboarding 复用本模式）。
- 不做飞书通讯录增量同步（SCIM 类，另行立项）。
- 不自动配置身份域白名单——采信 `feishu-tenant-email` 是部署方的显式决策。

## Decisions

### D1：邮箱证明的信任锚 = 企业邮箱字段 + 租户应用边界
userinfo 返回的 `email`（无则 `enterprise_email`）在应用已开通 `contact:user.email:readonly` 时由飞书侧保证属于该租户成员。proof source 定名 `feishu-tenant-email`，`method: "feishu-userinfo"`，`evidenceRef` 记录本次令牌交换（不落令牌本体）。是否采信由身份域 `trustedEmailSources` 显式登记——与既有 `oidc-domain-email` 同构。

备选：要求飞书额外签 email_verified 类声明。否决——飞书非 OIDC，userinfo 无该字段；企业自建应用的租户边界（应用只能读到本企业成员）就是信任锚。

### D2：缺权限降级为「无证明」而非报错
userinfo 无 email 字段时不产出证明、登录照常。邀请钉死在证明缺失时按既有「不匹配」拒绝路径处理（审计 claimant digest）。备选「创建邀请时校验方式具备邮箱证明能力」：做一半——Driver 清单标注「邀请钉死需要邮箱权限」的提示文案（onboarding 字段说明），不做运行期硬门槛。

### D3：真实联调的凭据与回调拓扑
联调在本地 dev 栈跑（`pnpm dev:api` 起 Core :8084）：飞书重定向白名单填 `http://localhost:8084/api/auth/callback`（Driver 的 `isSafeRedirectUri` 已允许非生产 localhost）。凭据经 `.env.auth-e2e.local` 注入联调脚本，不打印、不落库为明文（Connection 密钥走 write-only credentialRef）。验收记录只写证据形态（状态码/行存在性/审计动作），不含任何凭据与个人信息明文。

### D4：联调步骤的自动化边界
建应用、配权限、配白名单由操作者在飞书控制台完成（无可用免登录 API）；其余全部脚本化：配 Connection（凭据引用）、发布到管理泳道、创建邀请、驱动浏览器完成飞书授权、断言钉死与会话。E2E 脚本放 `scripts/auth-admin-invitation-feishu-e2e.mjs`（凭据从 env 读，缺失即明确跳过并提示）。

## Risks / Trade-offs

- [飞书权限审批延迟阻塞联调] → 企业自建应用权限多为租户管理员即时生效；阻塞时先以「无证明降级」路径验收登录本身。
- [企业邮箱与邀请邮箱不一致（如别名）] → 严格匹配拒绝 + 管理员核对后重发邀请，符合 spec；不做模糊匹配。
- [union_id 需要 contact 权限同步开通] → 联调清单要求同时开通 `contact:user.base:readonly`（subject 所需），文档写明。

## Migration Plan

无数据迁移；白名单采信是域配置变更（管理界面可操作）。回滚 = 还原 Driver 补丁，无状态残留。

## Open Questions

- 真实租户的 userinfo 邮箱字段名（`email` vs `enterprise_email` 优先级）在联调中以实际返回定稿——实现先取 `email`，空则 `enterprise_email`，验收记录写实际形态。
