# Proposal

## Why

现有 Integration 和 Connection 未完整关联，管理发现含 Auth0/Supabase 核心分支且不能可靠表述方法状态。需要按实例管理方法，同时避免管理 API 故障使已配置的认证不可用。

## What Changes

- 接通 Integration→Connection 外键、共用运行配置及独立本地开关；部署期 Catalog 与可选 Management Adapter 驱动目录。
- 方法发现有完整性范围/时间/来源；Auth0 按选定应用分配，Supabase 基础 flags 与管理配置分开。新增不自动发布，未知不冒充关闭。
- 配置/执行信任与管理检查健康分别处理；过期/管理超时默认不单独停登录，明确禁用和管理员严格策略另行处理。
- 后台按实例展示四状态和原因；SDK/UI 返回全部安全有效路径，准确选择，不限制单 Google。
- 区分暂停和撤销，并明确一次认证 proof 与持续上游租约；统一 TypeORM 迁移，不做接口兼容别名。

## Capabilities

### New Capabilities

- `provider-method-reconciliation`: 方法目录、观察范围、检查和同步状态与运行可用性的关系。

### Modified Capabilities

- `auth-control-plane`: 实例关系、稳定身份来源与本地发布控制。
- `auth-admin-console`: 四状态、原因和独立方法管理。
- `client-session-management`: 暂停/撤销和持久上游租约边界。

## Impact

optimus-api onboarding/control/runtime/session、平台 TypeORM 迁移、auth-console、auth-sdk/auth-ui/Portal 及 CLI 现有通用 API 用例。与联邦基础分别交付，不创建 Better Auth 或实现 Microsoft/SMS。严格外部验收见独立清单。
