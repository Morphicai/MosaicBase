# Design

## Context

参见 `docs/AUTH_PROVIDER_EXTENSION_PROTOCOL.md` 和 `docs/history/auth/designs/AUTH_PROVIDER_EXTENSION_SPEC.md`。当前 `AuthProviderDriver` 已稳定承担运行时身份验证，`OnboardingAdapter` 同时承担配置、发现和 Manifest；`AuthManagedDiscoveryService` 仍有 Supabase 特殊分支。Credential Store 和 AuthStateStore 已可复用。

## Goals / Non-Goals

**Goals:**

- 保持 Runtime Driver 输入输出稳定。
- 新增通用 Management Adapter 和 Probe Adapter，支持不同供应商的授权差异。
- 在服务端统一处理 OAuth state/PKCE、Token 保存/刷新和管理状态。
- 由统一 Method Directory 和 Provider Manifest 驱动后台展示与 Realm 发布。
- Supabase 先实现 OAuth Connect + Runtime Settings Probe；Auth0 保留 M2M。

**Non-Goals:**

- 不允许 Provider 自己创建 ClientUser、签发平台 Session 或管理业务权限。
- 不做 Auth0 Tenant 的通用用户点击授权；Auth0 管理面仍使用 M2M Client Credentials。
- 不在本变更中新增邮箱/手机号登录或改变 RCAM 归属策略。
- 不支持运行时从数据库下载和执行扩展包。

## Decisions

1. **拆分四个接口边界**：`ProviderConfigAdapter` 负责字段与标准化；现有 `AuthProviderDriver` 负责运行时身份；`ProviderManagementAdapter` 负责 OAuth/PAT/M2M/发现；`ProviderProbeAdapter` 负责低权限探测。
2. **统一输出而非统一供应商协议**：Management Adapter 输出 `OnboardingDiscoverySnapshot`，Probe 输出 `ProviderProbeResult`，Runtime Driver 输出 `VerifiedExternalIdentity`。核心只处理这些平台对象。
3. **复用现有安全设施**：OAuth state/PKCE 使用 `AuthStateStoreService`；持久凭据使用 `AuthCredentialService`；发现快照只存脱敏摘要、方法、Scope、时间和配置指纹。
4. **Supabase 双通道**：Project URL + Publishable Key 可通过 `/auth/v1/settings` 做低权限能力探测；需要完整项目目录时使用 Supabase OAuth Management API。自动准备运行凭据先用 Secrets Read 读取已有 Publishable Key；不存在时通过 Secrets Write 创建 publishable 类型并加密保存。权限不足返回实际所缺 Scope、保留发现结果并引导原来源重新授权；只保存 publishable 值，不使用 legacy anon/service_role。
5. **Auth0 M2M**：使用 Tenant Domain、M2M Client ID/Secret 通过 Client Credentials 获取短期 Management API Token，读取 Connections、Applications 和专用 Connection-Client 关系接口；不实现通用用户委托 Tenant 管理 OAuth。
6. **部署期 Registry**：扩展包通过 allowlist 注册，Manifest 的 `contractVersion` 和能力列表在启动时校验。后台通过 Manifest 和部署期组件注册承载管理能力，父应用不增加供应商专用页面分支。后续 React 自定义面板与设置写入按 `auth-provider-management-panels` 实施，不建设通用表单生成引擎。
7. **复用当前存储结构**：使用 Integration 的 `credentialRef`/`provisioningCredentialRef` 与 discovery snapshot；不为历史测试数据增加兼容逻辑。必要字段通过统一 TypeORM migration 增加，不新增第二套凭据表。
8. **管理 OAuth 浏览器绑定**：start 为管理员 POST；外部 GET callback 不要求 Bearer，改为 HttpOnly Cookie + 一次性 state + 当前管理员有效性校验。授权与项目选择是两个阶段，项目选择仍要求原管理员 Bearer，Project 范围固定，轮询不延长 TTL。
9. **原来源重连**：start 可指定现有 Integration Key；授权上下文同时固定 Integration ID 和 Project Ref，后续仅接受该项目。更新管理凭据在原引用追加版本，保留原运行身份范围、本地开关和发布设置；目标删除或被替换时拒绝，不转为新建来源。

## Risks / Trade-offs

- [管理 Token 权限过大] → Supabase OAuth 使用最小 Scope；Auth0 M2M 仅授予只读 Management Scope；Token 只在服务端加密保存。
- [Probe 把“开关打开”误认为“登录可用”] → Probe 只能产生 ready/disabled/unknown，真实发布仍要求配置检查和试登录。
- [供应商目录部分失败] → 快照保留完整性和范围，unknown/stale 不清空旧事实，不自动删除 Connection。
- [扩展包引入恶意代码] → 仅部署期 allowlist，禁止数据库动态下载，要求 Conformance 和安全审查。
- [管理 OAuth 回调重放] → 一次性 state、PKCE、短 TTL、actor/tenant/project scope 绑定和原子消费。

## Migration Plan

1. 新增 Contract 类型和 Conformance fixtures，保持现有 Runtime Driver 编译与测试通过。
2. 将现有 Manifest/字段校验迁移到 Config Adapter，同步仓库调用方并移除旧内部接口。
3. 实现通用 Management Adapter 生命周期和 Supabase OAuth Connect。
4. 实现 Supabase Runtime Probe，并将快照合并到现有 Method Directory。
5. 将 Auth0 发现迁移到 Management Adapter，移除 `providerKind` 特殊 apply 分支。
6. 更新后台连接向导和状态展示；手动 PAT 作为高级备用入口。
7. 运行 SQLite/MySQL migration、Unit/Conformance、真实 Supabase OAuth/Probe 和 Auth0 M2M 验收。

## Open Questions

无。Supabase OAuth App 的正式 Client ID/Secret 属于部署环境配置，不写入仓库。
