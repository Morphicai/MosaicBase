# Tasks

> 2026-10-02 当前实施方向见 [auth-provider-probe-consumption](../../../../openspec/changes/archive/2026-10-04-auth-provider-probe-consumption/tasks.md)。未完成管理 OAuth/生命周期任务暂缓；既有 Config/Probe/Runtime 契约和测试供新变更复用。保留历史完成与失败记录，不能将暂缓项勾选为完成或作为首期阻塞条件。

## 1. Contract and Registry

- [x] 1.1 Add versioned Provider Extension types for Config, Management, Probe, Method Directory and Management Grant; verify TypeScript build and sensitive-field guards.
- [x] 1.2 Add the deployment-time Provider Extension Registry, validate capability declarations and preserve the existing Runtime Driver conformance suite.

## 2. Management and Probe Runtime

- [ ] 2.1 Implement generic management authorization state handling with one-time state/PKCE, encrypted Credential Store references, refresh/revoke status and audit; verify replay, expiry and scope failure scenarios.
  - State/PKCE、浏览器绑定、加密保存、真实 Supabase refresh 和 replay/expiry 测试已通过；重新打开任务以补齐标准化 revoke/scope/reauthorization 状态和原 Integration 重连入口，当前失败仍主要为 generic sync failure。
  - 2026-10-02：原 Supabase Integration 重连入口已实现，固定 Integration ID/Key 与 Project Ref，管理凭据在原引用轮换版本；当前剩余标准化授权失效/权限不足状态，任务继续保持未完成。
  - 2026-10-02 管理设置闭环：设置读取/预览/保存可区分 401、403 与未知失败，管理刷新继续复用原凭据服务，真实回调写权限验证通过；不代表原生命周期的主动 revoke 与全局管理状态均完成，此任务仍未勾选。
- [x] 2.2 Implement the generic Probe Adapter execution path and readiness result merge; verify ready/disabled/unknown/stale states and that Probe never creates sessions or user accounts.
- [x] 2.3 Refactor Management Discovery to consume the generic adapter and plan executor; remove Provider-specific apply branching and verify partial discovery never deletes prior facts.

## 3. Provider Integrations

- [ ] 3.1 Implement Supabase OAuth Connect, Project selection, Auth Config discovery and automatic Publishable Key reuse/creation; verify OAuth callback, refresh, revoked grant and minimum scopes.
  - 真实浏览器 callback、Project 选择、Auth Config discovery、加密 Token refresh 已通过；真实 Secrets Read 不足返回 403，发现不受影响并提示补充运行 Key。撤销/重新授权仍需上述生命周期接线与验收。
  - 2026-10-02：原 OAuth App 的真实重新授权已完成，管理凭据在原引用更新至版本 3、来源数保持 3；API Keys 读取 HTTP 200 并取得 Publishable Key，原来源已存运行凭据。5 个 API suite / 29 tests、后台 workflow / 4 tests 通过，后台构建与 API watch 编译通过；标准化失效/撤销状态仍未完成。
  - 2026-10-02 后续项目诊断：当前新项目 API Keys HTTP 200，只返回 legacy anon/service_role，未创建 Publishable Key；读取权限已验证。已修复缺 Key/权限失败/授权失效/异常的原因分类与提示，API 33 项、提示 2 项测试通过，未引入 legacy Key 回退或自动创建上游 Key。
- [x] 3.2 Implement Supabase runtime settings Probe using Project URL + Publishable Key; verify provider flags, redaction and fallback when the endpoint is unavailable.
- [x] 3.3 Refactor Auth0 discovery behind the Management Adapter with M2M Client Credentials and dedicated Connection-Client assignment reads; verify pagination, scope failure and tenant scope immutability.

## 4. Admin and Acceptance

后续上游配置写入和 Provider 自定义 React 管理组件由 `auth-provider-management-panels` 承担；共享授权失效/权限不足的收尾复用本变更任务 2.1，不另起授权服务，完成记录按实际验收回写。

- [x] 4.1 Update the admin source wizard to prefer OAuth Connect, show Probe/Management/Runtime/Published states separately, and keep PAT/manual configuration as an advanced fallback.
- [x] 4.2 Add Provider Extension conformance fixtures for Supabase, Auth0, Better Auth and a mock third-party extension; verify SQLite/MySQL tests and runtime builds.
- [ ] 4.3 Run real Supabase OAuth/Probe and Auth0 M2M acceptance with injected credentials, update architecture/spec records, and archive this change after all tasks pass.
  - 2026-10-01：本次真实 OAuth/refresh/Probe/Auth0 M2M 已通过，6 suite / 28 tests，API/Admin 构建通过。Auth0 统计更正为 3 Connections / 5 Applications。验收记录已更新；尚有 2.1/3.1 的通用管理生命周期收尾，暂不归档。

## 2026-10-02 自动化 Key 准备补充

按后续用户要求，缺 Publishable Key 时不再停留在手动创建指导。已补齐 `prepareRuntimeCredential`：读取现有 Key → 不存在时 Secrets Write 创建 publishable 类型 → Credential Store 加密保存；复用原 Integration，保留发现、草稿与发布门槛。当前实际新项目 GET 200、POST 创建 403，返回 `requiredScope=secrets:write`；待原来源重新授权后进行真实成功验收。此记录替代上方较早交付时的默认手动引导，不改写历史验收事实。
