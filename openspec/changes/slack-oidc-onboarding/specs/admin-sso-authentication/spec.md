# Spec Delta

## ADDED Requirements

### Requirement: IdP 自证邮箱证明（oidc-verified-email）
generic-oidc Driver 在 IdP 于 id_token 或 userinfo 显式签发 `email_verified: true` 且携带 `email` 时，SHALL 产出已验证邮箱证明（source `oidc-verified-email`，method `oidc-email-verified`，evidenceRef `verified-oidc-id-token`）；IdP 未签发或签发 `false` 时 SHALL NOT 产出该证明。该证明的采信 SHALL 由身份域可信来源白名单显式决定。管理完成泳道禁止声明登录域名，该证明源是管理域经 generic-oidc 邀请钉死的唯一邮箱证明形态；既有 `oidc-domain-email`（域名声明信任锚）语义不变。

#### Scenario: IdP 签发 email_verified 时产出证明
- **WHEN** Slack 等 IdP 的 id_token 携带 `email` 且 `email_verified: true`，Connection 未声明 loginDomains
- **THEN** 完成身份携带 source 为 `oidc-verified-email` 的邮箱证明，邀请认领可采信（白名单登记后）

#### Scenario: IdP 未签发 email_verified 时不产出
- **WHEN** IdP 的断言携带 `email` 但无 `email_verified` 或其值为 `false`
- **THEN** 不产出邮箱证明，邀请认领按证明缺失路径拒绝（严格策略下）

#### Scenario: 证明形态精确准入
- **WHEN** 证明的 source/method/evidenceRef 任一项与约定形态不符，或上游 issuer/subject 与身份不一致
- **THEN** 运行期准入闸拒绝（400），不进入链接判定

#### Scenario: Google 预设路径不受影响
- **WHEN** Google 预设连接（含 Auth0 google-oauth2）完成认证
- **THEN** 邮箱证明仍按既有 `google-id-token`/`auth0-google-social` 分支产出，未分类连接不产出 Google 系证明与 canonical 身份
