# Tasks

## 1. 脚本泛化

- [x] 1.1 `scripts/auth-admin-invitation-feishu-e2e.mjs` 支持 `E2E_PROVIDER=feishu|slack`：Connection 载荷、白名单来源、授权主机按 provider 切换；slack 分支读 `SLACK_E2E_CLIENT_ID/SLACK_E2E_CLIENT_SECRET`；缺凭据明确跳过；加 `E2E_REDIRECT_URI` 覆盖与「配置收敛」步骤（复用时同步 publicConfig）；验证：feishu 分支 dry-run 回归不受影响（skip 分支实测）

## 2. 真实 Slack 验收（凭据就位后执行）

- [x] 2.1 跑通全链：Connection（generic-oidc，issuer `https://slack.com`）→ 绑定管理泳道 → 白名单登记 `oidc-verified-email` → 邀请 → 验证码 → Slack 授权 → sub 钉死 → 会话断言；验证：verification.md 记录（13/13，无凭据/PII）
- [x] 2.2 联调发现的适配缺口按根因修复 + 单测：①新增 `oidc-verified-email` 证明源（管理泳道禁止 loginDomains 的根因修复，规格 delta 入 admin-sso-authentication）；②Slack 拒 http://localhost 重定向 → 本机 mkcert TLS 终结代理；③配置端点合并语义 → 脚本配置收敛步骤；另实测收获负向证据（邮箱不一致 → 403 + digest-only 审计）；验证：providers 规格 120/120 全过

## 3. 收尾

- [x] 3.1 全量回归 + `openspec validate --specs --strict` + `git diff --check`；验证：0 失败（全量单测 1232 pass / 0 fail；openspec 88 项全过；diff 干净）
- [x] 3.2 ADMIN_LOGIN 补 Slack 接入指引（manifest 模板、scope、HTTPS 重定向前提、oidc-verified-email 采信语义）；验证：`pnpm check:docs` 通过（289 文档）
