# Tasks

## 1. Driver 邮箱证明

- [x] 1.1 `FeishuEnvelope` 扩展 `email`/`enterprise_email` 字段；complete() 在拿到邮箱时产出 `verifiedEmail`（source `feishu-tenant-email`，method `feishu-userinfo`，evidenceRef 不含令牌本体）；验证：feishu provider 单测覆盖产出/缺省两分支
- [x] 1.2 onboarding 清单飞书条目补权限前置说明（`contact:user.email:readonly` + `contact:user.base:readonly` + 重定向白名单）；验证：清单单测/快照通过

## 2. 联调脚本

- [x] 2.1 `scripts/auth-admin-invitation-feishu-e2e.mjs`：凭据从 env 读（缺失即明确跳过提示），自动化配置 Connection（write-only 凭据引用）→ 发布管理泳道 → 创建邀请 → 驱动飞书授权 → 断言钉死行与管理会话；输出只含状态与 digest；验证：脚本 dry-run/缺凭据分支可运行
- [x] 2.2 身份域白名单在联调夹具中显式登记 `feishu-tenant-email`；验证：白名单未登记/来源不可信的拒绝分支由 admin-sso-completion.service.spec.ts「untrusted source」用例覆盖

## 3. 真实租户验收（凭据就位后执行）

- [x] 3.1 用真实自建应用跑通全链（邀请 bob 邮箱 → 飞书登录 → sub 钉死 → 管理后台会话）；验证：验收记录写入 verification.md（只有证据形态，无凭据/个人信息明文）
- [ ] 3.2 负向实测：邮箱不匹配的飞书账号登录被拒且审计只含 digest；验证：verification.md 记录（**延期：待第二个真实飞书成员账号**；负向逻辑已由单测覆盖，且同构负向路径已在 slack-oidc-onboarding 真实 IdP 下实测——错邮箱 → 403 + digest-only 审计）

## 4. 收尾

- [x] 4.1 全量回归 + `openspec validate --specs --strict` + `git diff --check`；验证：0 失败（client-auth 54 套件 427 用例全过；openspec 88 项全过；diff 干净）
- [x] 4.2 ADMIN_LOGIN/SELF_HOSTING 补飞书联调指引（建应用步骤、权限与白名单，不写秘密）；验证：`pnpm check:docs` 通过
