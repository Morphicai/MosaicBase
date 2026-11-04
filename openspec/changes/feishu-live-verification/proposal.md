# Proposal

## Why

飞书 Driver（`feishu-web`）结构完整但从未对真实租户联调，且有一个硬缺口：它不产出 `verifiedEmail` 邮箱证明——邀请制开通（invitation-based-account-onboarding）的 SSO 钉死以「IdP 已验证邮箱 = 邀请邮箱」为 join key，飞书路径因此不可用。「国内代表」的第三方登录要真正闭环，必须补上邮箱证明并对真实自建应用跑通全链。

## What Changes

- 飞书 Driver 的 userinfo 信封扩展 `email`/`enterprise_email` 字段读取，当应用已开通 `contact:user.email:readonly` 权限且拿到邮箱时，产出 `verifiedEmail` 证明（proof source：`feishu-tenant-email`），供身份域可信白名单采信；拿不到邮箱（未授权该权限）时行为与今天一致（无证明，不报错）。
- 身份域 linkPolicy 的可信来源白名单登记 `feishu-tenant-email`（由部署方在域配置中显式加入，不默认信任）。
- 真实租户联调协议：以测试凭据（`.env.auth-e2e.local`，git 忽略）配置真实飞书自建应用的 Connection，跑通「邀请 → 飞书登录 → 严格邮箱匹配 → sub 钉死 → 管理会话」全链，产出验收记录（凭据不入库、不回显）。
- onboarding 清单的飞书条目补充权限前置说明（需要的 scope 与重定向白名单）。
- 不改动：union_id/open_id 主体作用域语义、state 防护、上游故障脱敏、C 端 JIT 语义。

## Capabilities

### New Capabilities

（无新能力面——本变更是既有能力的规定性补强与真实环境验收。）

### Modified Capabilities
- `admin-sso-authentication`: feishu-web Driver 契约补充——userinfo 阶段读取邮箱并在满足条件时产出已验证邮箱证明（proof source `feishu-tenant-email`），证明来源仍需身份域白名单显式采信；缺权限不产出证明且不报错。

## Impact

- **代码**：`packages/optimus-api/src/system/client-auth/providers/feishu.provider.ts`（信封字段 + 证明产出）；onboarding adapters（字段说明文案）；测试规格。
- **配置**：真实联调需要部署方提供 `FEISHU_E2E_APP_ID/FEISHU_E2E_APP_SECRET`（git 忽略文件）与身份域白名单配置；不改必需环境变量契约。
- **验收**：真实租户全链验收记录入 `openspec/changes/feishu-live-verification/verification.md`。
- **依赖**：无新增依赖。
