# Proposal

## Why

管理员重复接入测试供应商后无法删除未使用来源，只能暂停。增加受依赖约束的本地来源删除，清理重复配置而不影响身份与上游项目。

## What Changes

- 后台供应商来源提供带确认的删除入口，API 使用 DELETE。
- 按实际用户消费判断删除：没有用户身份、供应商账号锚点或用户会话的 Integration 可以删除，即使已有登录路径、项目发布或试登录记录；已有用户关系则返回明确原因。
- 在同一 TypeORM 事务清理来源、未被用户消费的登录路径/项目绑定/认证事务、接入计划和不再被引用的凭据版本，保留操作审计与 Realm/Domain。
- 后台删除后刷新列表；异步同步结果不能重新创建已删除来源。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `auth-admin-console`: 删除未使用供应商来源的界面与结果。
- `auth-control-plane`: 来源删除依赖检查、凭据与计划清理边界。

## Impact

涉及 API onboarding/凭据服务、来源管理页面与实际 SQLite/HTTP 验证。没有新表、迁移或旧数据兼容层；不删除上游项目、OAuth App、用户、身份或会话。本次不自动选择用户现有来源进行删除。
