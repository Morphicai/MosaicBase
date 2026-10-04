# Tasks

## 1. 平台配置与直接 Google 登录

- [x] 1.1 为 Auth Connection 增加与内部 `driverKey` 分离的 `methodKind`，在统一的 TypeORM 迁移机制中处理存量数据；验证旧 Connection 不会被自动改成 Google 或按 email 合并身份。
  - 2026-09-27 完成：`1733390000000-AuthMethodKind` 使用 QueryRunner 增列，历史 OIDC 保持 `null`；四服务 SQLite/MySQL 空库迁移通过，主服务现有 SQLite 数据库的备份副本升级后 39 张旧表无行数减少。PostgreSQL 迁移类通过空库，服务 CLI 的既有 Entity `datetime` 类型问题另记在架构文档。
- [x] 1.2 在现有 Provider Catalog/Onboarding Plan 中加入直接 Google 配置与就绪校验；验证 Client Secret 只通过 Credential Store 引用保存，公开响应不含密钥。
- [x] 1.3 使用平台控制的 Google OIDC 授权码 + PKCE 流程完成 begin/callback；验证 state、nonce、issuer、audience、签名、过期、重放及固定回调路径。
- [x] 1.4 新增唯一的 Realm `public-config` 安全摘要，移除无人调用的旧 `/methods`；验证禁用、解绑、归档、测试资源、缺失配置不会被公开为可用登录方式。
- [x] 1.5 新增 `GET /auth/session` 与 `POST /auth/session/logout`，复用当前 session 验证／撤销；验证未登录、网络故障和已撤销会话可区分，响应不共享缓存且 Cookie 被正确清除。

## 2. 独立 Auth SDK

- [x] 2.1 新建 `@optimus/auth-sdk`，以注入的请求／会话传输和显式配置构造实例；验证 Node 导入不访问浏览器全局、不同请求／Realm 的客户端状态隔离，且不依赖 React、Next、React Native 或 Provider SDK。
- [x] 2.2 实现 `getConfig`、`beginRedirect`、`signInWithPassword`、`register`、`getUser`、`refreshSession`、`signOut` 与统一 `{data,error}` 结果；验证浏览器端不持久化平台 token、Google token 或密码。
- [x] 2.3 实现请求级服务端客户端：转发当前请求 Cookie、以 `no-store` 查询经平台核实的用户，保持只读；验证同一进程中的不同用户请求不会串状态。
- [x] 2.4 实现用户状态订阅、初始快照、跨标签失效通知和重新聚焦核实；移除 localStorage 旧用户抢先覆盖 SSR 的行为；验证取消订阅、事件顺序、并发刷新、网络错误不误报退出且事件不含凭据。
- [x] 2.5 将仓库内 Auth 调用方直接迁至 `@optimus/auth-sdk`，删除 `@optimus/client-sdk` 的旧 Auth 面；验证业务 SDK 非认证能力正常，Auth SDK 不反向依赖 client-sdk。

## 3. Auth UI 与 Portal

- [x] 3.1 重建 `@optimus/auth-ui` 为依赖 Auth SDK 的 React `AuthProvider`、`AuthPanel` 与 `useAuth`；验证仅显示公开配置中的 Google／密码方式，遵循公开 Policy，并有加载、空方式与可恢复错误状态。
- [x] 3.2 将 Portal 登录页、Header 登录／注册弹窗、回调、退出、Profile View 改为消费同一 Auth SDK/UI；移除 Auth0/Supabase 环境变量可用性判断和旧 client-user 登录／注册／退出端点。
- [x] 3.3 在 Portal 需要认证的布局／页面读取请求级用户与公开配置，向 Auth UI 传递相同的 SSR/hydration 初始快照；通过宿主 Proxy/Route Handler 处理过期 Cookie 刷新与 `Set-Cookie`，不创建 `auth-next` 包。
- [x] 3.4 清理示例、搜索数据和 API 文档里的旧认证调用；运行旧端点扫描并验证未登录跳转、网络故障、资料展示和浏览器凭据不泄漏。

## 4. 验收

- [x] 4.1 运行 Auth SDK、UI、API 的相关单元／契约测试与构建；验证首屏已登录／未登录／过期／撤销 Cookie、hydration 一致性和认证响应不被共享缓存。
- [x] 4.2 运行 Portal 浏览器 E2E，覆盖 Google 按钮动态出现／隐藏、密码登录与注册、刷新、退出、跨标签状态变化以及配置不可达时的错误状态。
- [ ] 4.3 使用真实 Google Connection 完成授权码回调、平台 Cookie、当前用户、禁用后拒绝和凭据脱敏验收；不以历史 Auth0/Supabase 实验结果代替。
- [x] 4.4 运行 OpenSpec strict validation、相关仓库检查和 `git diff --check`，记录实际命令、结果及未执行的外部 Provider 验收边界。
  - 2026-09-27：`pnpm --filter @optimus/auth-sdk test`、`pnpm --filter @optimus/client-sdk test`、`pnpm --filter @optimus/auth-ui build`、`pnpm --filter optimus-next build`、`node scripts/auth-portal-fixture-e2e.mjs`、`pnpm check:legacy-client-auth`、`node scripts/perm-snapshot.mjs --check`、`openspec validate portal-auth-consumption --strict` 和 `git diff --check` 已通过。4.3 仍未运行：本机 `mx-env inspect` 未列出 Google 凭据，现有 SQLite Connection 仅有 Auth0 历史配置，且正式库未执行新迁移；fixture 浏览器试验不能代替真实 Google 回调。
- [x] 4.5 清理历史迁移生成的无引用 `legacy-client`／`legacy-local-password` 重复拓扑与运行时 key 别名；在隔离 SQLite 副本运行增量迁移，并验证管理员拓扑和 C 端密码登录仍可用。
  - 2026-09-28：新增 `1733400000000` TypeORM 迁移，只删除无身份、会话、事务、标识或自定义配置引用的重复旧拓扑；隔离副本迁移后 Auth Console 仅返回 `default-client` 和 `username-password`，C 端真实注册、HttpOnly Cookie 与 Profile 回归通过。原 SQLite 未迁移。
