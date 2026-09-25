# Design

## Context

Auth 控制面已有 write-only credential、Connection、Realm、binding 与启停 API，但没有安全的
读取模型或管理 UI。现有 optimus-ui 使用 Ant Design、静态路由与明暗主题，后台接口通过
`RequireSuperAdmin` 限制。

## Goals / Non-Goals

**Goals:**

- 让系统管理员能完整配置 Auth0/Supabase 并看见 Realm → Connection 拓扑。
- 让 credential 的写入、引用、轮换状态清晰可操作，且不让页面获得 secret 明文。
- 支持 SQLite + Memory 单进程本地体验，同时说明生产要求。

**Non-Goals:**

- 不建立开发者组织自助控制面、Provider 登录 UI、手机号 OTP 或真实短信供应商。
- 不让普通管理员通过前端绕过系统超级管理员限制。

## Decisions

### 后端提供安全摘要读取端点

控制台不从数据库直读，也不复用 write API 猜测状态。新增系统超级管理员读取端点，返回
Connection/Realm/binding 与 credential metadata；credential payload 永远不在 DTO、日志或响应中。

### 拓扑优先，配置按需展开

页面主视图先显示 Realm 与其 Connection binding。创建 Realm、Connection、Credential 使用独立
表单；复杂 `publicConfig` 以结构化 JSON 输入作为高级选项。这样管理员先理解关系，再处理供应商
细节，避免把 Auth0/Supabase 配置散成孤立表单。

### Auth Console 使用 superAdmin 路由语义

控制面已经是 super-admin-only。菜单增加明确 `superAdmin` 可见性状态，而不是捏造一个没有后端
对应的权限码；路由守卫与后端都验证该身份。

### Local readiness 仅作说明

SQLite/Memory 模式由现有数据库与缓存工厂决定，控制台只展示解释性状态。它不是生产模式切换器，
也不会将生产 Auth 降级为内存缓存。

## Risks / Trade-offs

- [管理员将 secret 填进 publicConfig] → 后端递归拒绝敏感字段，UI 单独呈现 credential 写入。
- [复杂配置 JSON 难用] → Auth0/Supabase 预设字段先行，JSON 仅作高级配置。
- [前端 superAdmin 判断失误] → 后端保持 `RequireSuperAdmin` 为唯一强制边界。

## Migration Plan

1. 发布只读摘要 API 和管理 UI 路由。
2. 本地 SQLite/Memory 下创建 Realm/Connection 并走 Provider fixture 验证。
3. 生产部署保持 MySQL + Redis，逐项由系统管理员录入真实 Auth0/Supabase 配置。
4. 回滚只移除菜单与 UI；既有 Auth API/数据不受影响。
