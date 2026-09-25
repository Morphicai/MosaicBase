# Design

## Context

Auth API 已提供 Realm method discovery、begin/complete、native registration、session refresh 与统一
Profile View。Portal 仍有已删除旧端点调用，SDK 缺少对这些 Auth API 的稳定消费面。

## Goals / Non-Goals

**Goals:**

- 让 SDK 只提供无框架 Auth API 消费能力，Portal 负责页面与导航。
- 按 Realm descriptor 统一展示 Auth0、Supabase、用户名密码登录。
- 保持所有认证凭据只存在于请求过程或 httpOnly Cookie。

**Non-Goals:**

- 不让 Portal 配置 Provider、验证上游 token、合并账号或签发平台 session。
- 不将 Auth0/Supabase SDK 包引入核心 client-sdk。

## Decisions

### 1. discovery 是唯一可用登录方式来源

Portal 不再以环境变量决定 Connection 可用性。环境变量仅保留 Supabase browser client 的公开 URL/key；
是否显示 Supabase 由 Realm discovery 决定。

### 2. SDK 只表达协议结果

SDK 返回 descriptor、transaction 和 Profile View，不管理路由或 UI。Auth0 redirect 由 Portal 导航；
Supabase bridge 接收 Portal 已创建的 client；用户名密码按 descriptor 提交。

### 3. 资料和 token 分离

展示资料由 Profile View 提供，认证真相由 Cookie/session 提供。SDK 的内存用户缓存仅用于渲染，
每次初始化通过 me 校验。

## Risks / Trade-offs

- [Realm discovery 暂不可用] → Portal 显示可恢复错误，不回退到硬编码 Provider。
- [旧调用仍存在于示例] → 全仓扫描与 browser E2E 阻止旧端点重新出现。
- [Supabase metadata 可被用户编辑] → 仅展示，不用于权限、连接选择或平台身份唯一性。

## Migration Plan

1. 先扩展 SDK 并补单测。
2. Portal 改为 discovery、Auth API 和统一 Profile View。
3. 删除旧 API 示例与 auth-ui 默认旧路径。
4. 用浏览器 E2E 验证所有已启用 Provider 与 refresh/logout。

## 2026-09-25 调用方审计基线

旧 `/client-user/login|register|refresh` 已不在 optimus-api Controller、权限基线或当前 Auth 文档中作为
可用接口出现。尚未迁移的消费端债务全部归本 change，不由 API 恢复兼容入口：

- `packages/auth-ui/src/LoginModal.tsx`：默认登录 URL。
- `packages/optimus-next/src/components/auth/AuthProvider.tsx`：旧用户名密码登录与注册。
- `packages/optimus-next/src/services/ApiService.ts`：旧登录/注册 service facade。
- `packages/optimus-next/src/lib/universal-api.ts`：旧登录/注册/刷新 facade。
- `packages/optimus-next/src/components/docs/api/sampleData.ts`：旧 API 示例数据。
- `packages/optimus-next/src/components/docs/search/sampleData.ts`：旧搜索文案。
- `packages/optimus-next/src/app/docs/api/auth/page.tsx`：旧 Auth API 页面。

在 1.x/2.x/3.1 完成前，Portal 的 Auth0/Supabase 实验闭环可用于 Provider 回归，但 Portal 的本地
用户名密码登录/注册不得被描述为已交付能力。`scripts/check-legacy-client-auth-references.mjs` 将上述文件
作为有界债务清单，并阻止旧端点扩散回 API 或其他调用方。
