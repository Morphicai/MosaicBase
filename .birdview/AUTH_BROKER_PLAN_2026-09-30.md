# Auth Broker 评审后的修改范围

> 2026-09-30；当前图是代码事实，目标图是目标职责。旧大变更保存在 docs/history/auth-provider-broker-services-v1，未作为已完成变更归档。

## 复用的图

- [当前图](auth-current-20260928.html)：既有平台模型、Google/OIDC、原生凭据、Remote /assert 与现有控制面。
- [目标图](auth-multi-provider-target.html)：修订 19，OIDC 优先、独立非对称用户证明、管理健康与 Runtime 解耦、Better Auth 独立 IdP。
- [有效设计](../docs/AUTH_BROKER_FINAL_DESIGN.md) / [逐项评审](../docs/AUTH_BROKER_REVIEW_RESPONSE_2026-09-30.md)。

## 按顺序执行

1. auth-federation-foundation：provider-contract、provider-runtime、remote-provider-bridge、identity-resolution-policy；实际文件为 Contract、OIDC/JWT/Remote Driver、Remote sample、目录与其测试，必要依赖/统一迁移。验收本地真实签名和 HTTP，不依赖外部 Google。
2. auth-provider-method-management：provider-integration、auth-control-plane、readiness-publisher、auth-console、auth-sdk/auth-ui、identity-session；实例/方法管理和发布检查不把管理超时当作运行禁用。
3. better-auth-oidc-pilot：better-auth-service、provider-persistence，标准 OIDC RP 接入已有 Runtime。先托管本地登录，再单独验证精确 Google 来源。

## 安全与限制

平台 ClientUser/Domain/Session 的所有权不变。具体 Connection 与原始身份、供应商账号锚点各自有固定范围，manifest 不授信，别名只按合格证明与 Policy 处理，冲突不合并。SQLite/MySQL 统一 TypeORM 迁移。项目未上线，不保留只为旧形状的兼容委托。

用户已要求继续实施，且此前明确无需逐步确认；按上述范围自主推进。仅范围实质变化或未决安全选择才重新澄清。新图与计划不代表代码已经通过验收，活动只记录实际执行阶段。
