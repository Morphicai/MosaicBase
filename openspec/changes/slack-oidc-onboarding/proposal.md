# Proposal

## Why

管理后台第三方账号闭环的「国外代表」：飞书真实租户已闭环（feishu-live-verification），需要用 Slack 验证 generic-oidc 通道在真实 IdP 下的邀请制全链——Slack 是标准 OIDC（有发现文档、id_token 携带 `email`/`email_verified`），正好实证「企业 OIDC 声明域名」邮箱证明路径（`oidc-domain-email`）在非 Google 预设下的真实可用性。

## What Changes

- 联调脚本泛化：支持 provider 维度参数化（feishu-web / generic-oidc-slack），Connection 配置、白名单来源、授权页自动化按 provider 切换；缺凭据即明确跳过。
- 用真实 Slack 自建应用跑通全链：邀请 → 邮箱验证码 → Slack OIDC 授权 → `oidc-domain-email` 邮箱证明 → sub 钉死 → 管理会话；产出验收记录（凭据不入库、不回显）。
- 若联调暴露 generic-oidc 对 Slack 的适配缺口（nonce、token 端点认证方式、claim 形态等），按根因修复并补单测——预期不改契约。
- 不改动：generic-oidc Driver 契约、`oidc-domain-email` 证明语义、严格匹配的缺省行为。

## Capabilities

### New Capabilities

（无新能力面——本变更是既有 generic-oidc 能力的真实环境验收。）

### Modified Capabilities

（预期无；若联调发现规格级缺口再补 delta。）

## Impact

- **代码**：`scripts/auth-admin-invitation-feishu-e2e.mjs` 泛化（或重命名为通用邀请联调脚本）；可能的 generic-oidc 小修与单测。
- **配置**：联调凭据 `SLACK_E2E_CLIENT_ID`/`SLACK_E2E_CLIENT_SECRET`（git 忽略文件）；Connection 声明 `loginDomains` 含受邀邮箱域名；身份域白名单登记 `oidc-domain-email`。
- **验收**：记录入 `openspec/changes/slack-oidc-onboarding/verification.md`。
- **依赖**：无新增依赖。
