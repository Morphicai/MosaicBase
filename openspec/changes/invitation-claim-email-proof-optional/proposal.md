# Proposal

## Why

飞书真实租户联调（feishu-live-verification）实证：邀请认领的 join key 依赖「IdP 已验证邮箱 = 邀请邮箱」，但飞书的邮箱是**可选的通讯录档案数据**——登录方式邮箱（账号凭据）不出现在任何 API，成员资料邮箱需租户管理员手工登记，且字段受权限与可见性约束。通讯录数据不全的租户无法完成 SSO 钉死，邀请制在这些租户整体不可用。需要一个**显式、可审计的降级路径**：以「邀请链接持有 + 受邀邮箱验证码闭环」为 join key 完成钉死，而不强制 IdP 邮箱证明。

## What Changes

- 身份域 linkPolicy 增加显式策略项（如 `invitationClaimEmailProof: "required" | "optional"`），缺省 `required`（fail-closed，行为与今天一致）；`optional` 允许无 IdP 邮箱证明时按邀请引用认领。
- 邀请接受路径的 SSO begin 增加专用入口：把邀请引用绑定进认证事务 context（现有公共 begin 不变），回调时认领目标由该引用唯一确定，不再依赖邮箱扫描。
- 回调认领优先级：可信邮箱证明匹配优先（现行严格路径不变）；无证明/来源不可信且域策略为 `optional` 且事务携带邀请引用时，按「链接持有 + 邮箱已验证」认领并钉死；降级认领写独立审计动作，与严格匹配可区分。
- 管理端身份域配置界面暴露该策略项，附明确安全警示文案（降级语义、适用场景）。
- 不改动：严格匹配语义（默认）、sub 占用冲突拒绝、防枚举统一响应、token 哈希存储、本地密码激活路径。

## Capabilities

### New Capabilities

（无新能力面——本变更是既有邀请认领能力的策略扩展。）

### Modified Capabilities
- `admin-invitation-onboarding`: 「SSO 首登钉死」的邮箱证明强制要求改为受身份域策略控制；新增降级认领（bearer 模式）的行为契约与审计要求。

## Impact

- **代码**：`admin-sso-completion.service.ts`（认领优先级与降级路径）、`admin-invitation.service.ts`（事务绑定邀请引用、按引用认领）、邀请接受控制器（专用 begin 入口）、`auth-domain-link-policy`（策略项解析）、管理端身份域配置界面。
- **配置**：身份域 linkPolicy 新增策略项，缺省值保持现行行为，无迁移负担。
- **测试**：降级认领的正/负路径单测（策略缺省拒绝、optional 放行、事务引用缺失/不匹配拒绝、审计分离）。
- **依赖**：无新增依赖。
