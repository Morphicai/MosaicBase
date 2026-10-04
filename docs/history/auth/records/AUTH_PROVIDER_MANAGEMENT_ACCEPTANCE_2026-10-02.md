# 供应商管理设置：当前闭环验收

日期：2026-10-02。用户要求先完成当前小闭环，然后停止并重新讨论方案。本文只记录本次已验证结果，不代表整个 `auth-provider-management-panels` 变更完成。

## 已完成的真实闭环

```text
已有 Supabase OAuth 授权
→ Optimus CLI 读取配置
→ 预览固定业务回调差异
→ 保存上游配置
→ API 再读验证
→ 后台同步并显示实际状态
```

本次目标为已有来源 `supabase-iqptcfjbxcbtitnocubq-236bcf65`，使用当前授权、当前 dev 数据和实际 Supabase Management API，没有新建重复来源或重置 Setup。

| 检查 | 实际结果 |
| --- | --- |
| CLI 读取 settings | HTTP 200 / businessCode 200，status=ready |
| 匿名读取 | HTTP 401 |
| 跨项目输入预览 | HTTP 400，无上游写入 |
| 使用过期 revision 保存 | HTTP 409，无上游写入 |
| 正常预览 | HTTP 200，预览前后配置 revision 相同，证明预览不写入 |
| 实际保存 | HTTP 200，status=verified，写入后读回匹配 |
| 写入差异 | `redirects: [] → ["http://localhost:8084/api/auth/callback"]` |
| 方法目录 | HTTP 200，Google 保持 disabled，未自动导入或发布 |
| 后台同步 | 「上游设置」中的回调状态显示「已在 Supabase 允许列表中」，补齐按钮已禁用 |
| 外部配置入口 | 指向当前项目的 Supabase Providers 页面，使用新窗口与 `noopener noreferrer`，没有 Token/Secret |

操作标识：`0d85f54c-0f9b-4462-9a56-a605a25ad927`。操作模块为 `auth-settings`，仅保存固定来源、白名单差异、actor、结果和时间。

## 实现范围

- 环境无关的 Provider Contract 增加可选设置操作/面板描述与安全状态，不引入 React。
- Management Adapter 实现设置读取、修改校验、仅 PATCH 允许字段和读回验证。管理 Token 复用现有加密 Store/刷新路径。
- 认证来源详情增加「上游设置」，通过部署期注册表加载可信 React 组件，与后台一起构建；尚无远程加载机制。
- Supabase 面板已提供 Google 开关、Client ID、Secret 替换及固定回调补齐。Google 配置读写目前有 fixture 验证，未进行真实凭据写入或真实 Google 登录。
- 已有 Secret 只返回配置存在性；新的 Secret 不回显到预览、结果或审计。CLI 允许保留 `googleSecretConfigured` 等布尔元数据，字符串仍脱敏。
- 上游 Google 配置的 HMAC revision 纳入对应路径的 readiness；直接管理写入前使受影响路径旧试登录证据失效，读取失败不抹除既有 revision。
- 父应用通过调用结果重新读取来源和目录，使用普通回调和 props；单独的 Provider fixture 组件已经通过同一容器测试。

## 自动检查

- Contract：15 项测试通过。
- API：8 suite / 44 项测试通过，含实际 SQLite 加密存储、HTTP 权限、跨项目/未知输入拒绝、预览无写入、配置冲突、Google Secret 变更后的试登录失效、写入响应丢失后结果待确认，以及既有认证 HTTP 回归。
- 后台：3 suite / 10 项测试通过，含自定义组件登记、固定来源请求、预览确认、父应用刷新、外部安全导航、权限不足/重授权与来源切换后的迟到响应隔离。
- Optimus CLI：16 项测试通过。
- API 使用 build 配置的 TypeScript 检查和 dev watch 编译通过。直接运行包括全部测试源码的 `tsc --noEmit` 会遇到既有 TS4/fast-check 类型语法不匹配；本次使用 `tsconfig.build.json` 验证实现，测试源码由上述 Jest 验证。
- 后台 production build 与两个相关 OpenSpec 变更的 strict 校验通过；真实供应商写入结果单独记录，不由单元测试推断。

## 尚未验收与停止范围

- 当前上游 Google 未开启，Client ID/Secret 均未配置；真实 Google 配置写入、试登录和项目 SDK/UI 使用尚未验收。
- 未验证真实供应商主动撤销；原 `auth-provider-extension-protocol` 生命周期剩余任务保持未完成。
- React 面板完整的故障、未保存输入和缺组件场景仍应在继续实施时按任务清单补充验收，不能由当前自定义组件测试推定全部通过。
- 本次没有 MySQL 实际数据库验收；没有新增结构/迁移或旧数据兼容分支。
- 供应商不提供条件更新时，保存前 revision 检查和写后读回不构成跨系统强原子更新保证。

当前闭环完成后提交并停止；不归档整个 OpenSpec 变更，也不继续扩大供应商或认证方式范围。

## 后续入口

后台：`http://localhost:8082/#/auth-console` → 当前 Supabase 来源 →「上游设置」。

管理接口均在 `/api/auth/onboarding/integrations/:key/management` 下：GET `settings`、POST `preview`、POST `update`。

CLI 使用已有通用调用：

```sh
pnpm --silent optimus api call GET /api/auth/onboarding/integrations/<key>/management/settings --as <admin-actor> --json
pnpm --silent optimus api call POST /api/auth/onboarding/integrations/<key>/management/preview --as <admin-actor> --body-file preview.json --json
pnpm --silent optimus api call POST /api/auth/onboarding/integrations/<key>/management/update --as <admin-actor> --body-file update.json --json
```

调用者应检查 HTTP、businessCode 和 `data.status`。写操作不自动重试；包含 Secret 的输入使用环境模板或受保护界面，不写入公开样例。

## 2026-10-02：Google 接入路径与运行就绪分离

用户在当前来源 `supabase-qdvtbohwmenyevootyhc-6cf22925` 点击 Google「接入此方式」返回 400。实际 Driver 已部署，但来源尚无 Publishable Key，旧创建逻辑把已有 Integration 下的路径导入也要求为完整运行凭据，返回了不准确的“需要 OIDC Driver 和 Credential Store 引用”。

现允许已有固定 Integration 的 Google 路径先作为待配置记录接入。独立 Google 路径仍要求其凭据；Driver/固定 issuer/callback 校验与 Runtime/发布门槛保留。缺共享运行凭据时返回 `next=configure_runtime_then_trial`，同一来源同一方法重复导入复用原路径，不建立用户、会话或 Realm 发布。

当前 dev 实际接入返回 HTTP 201 / businessCode 200，生成路径 `supabase-qdvtbohwmenyevootyhc-6cf22925-google-903f66c9`。方法目录重新读取 HTTP 200，configuration=failed、signIn=unavailable、reasonCode=runtime_publishable_key_missing，published=false。

实际后台重读后 Google 行显示「配置未完成」「请补充 Supabase Publishable Key。」与「补充连接配置」入口，试登录与发布按钮禁用。补齐共享凭据后沿用同一路径，仍需真实试登录才可发布；本次未创建上游 Key 或执行真实 Google 登录。

API 4 suite / 45 项测试、后台 7 项 workflow 测试通过，覆盖导入/重复复用、共享凭据补齐、缺凭据不能发布、配置完整但未试登录仍不能发布，以及界面缺项引导。API build 配置类型检查与后台构建通过。

## 2026-10-02：Publishable Key 自动准备

按后续要求，新增可选 Management Adapter 的 `prepareRuntimeCredential`，OAuth 项目选择与现有来源的 `runtime.prepare` 共用：先读取 Publishable Key，缺失时仅创建 publishable 类型，返回值直接送入加密 Credential Store。后台提供自动准备入口、空输入预览/确认、精确 Scope 拒绝和原来源重新授权；不要求默认手动复制 Key。

### 当前项目真实结果

目标：`supabase-qdvtbohwmenyevootyhc-6cf22925` / Project Ref `qdvtbohwmenyevootyhc`。使用当前 `management-admin`、原来源与原 Google 草稿，没有重置数据库。

| 检查 | 实际结果 |
| --- | --- |
| settings 读取 | HTTP 200 / businessCode 200，`runtimeCredentialConfigured=false`，操作 `runtime.prepare` 已登记 |
| 自动准备预览 | HTTP 200，差异为凭据未配置 → 配置，不写 API Keys |
| Key 读取 | `reveal=false/true` 均 HTTP 200，仅 legacy anon/service_role 两条；没有 Publishable Key |
| 创建执行 | 平台 update HTTP 200 / businessCode 200，但 `data.status=rejected`，实际创建被上游 HTTP 403 拒绝；`reasonCode=scope_insufficient`，`requiredScope=secrets:write` |
| 再读诊断 | Token 未过期，原来源保留，仍没有 Publishable Key，未保存运行凭据 |

操作标识：`7f341d00-49f3-4c01-992b-fcc0cc792bcf`；requestId：`8a498281-009d-44d2-b291-4102daf17fec`。没有创建、轮换或删除上游 Key；没有业务用户、会话或自动发布。真实创建成功仍待为原 OAuth App 增加 Secrets Write，并对原来源重新授权。

### 可观察行为验证

- API 6 suite / 55 tests 通过：已有 publishable 复用（无需 Write）、legacy-only 自动创建 publishable、条件权限和实际 403、同授权并发合并且不借用其他授权权限、成功未回显后再读取、丢失响应不盲目再创建、HTTP 固定项目/空输入/预览无写入、加密存储及响应/审计无 Key、原 Google 草稿复用且仍需试登录。
- 后台 3 suite 共 17 tests 通过（面板 6、提示 2、workflow 9）：预览不执行保存、确认后提交空对象、不提供浏览器 Key、保存后刷新父应用、403 明确显示 Secrets Write 和重新授权。
- Contract 构建、API build 配置 TypeScript 检查、后台 production build、两个相关 OpenSpec strict 校验通过。
- 本轮浏览器 Harness 读取两次超时，随后确认 dev 服务已退出；已通过 `pnpm dev:auth` 在 Terminal 恢复服务。服务恢复后已通过当前后台页检查自动准备入口，登录方式中的缺 Key 动作已指向自动准备；已为原来源发起重新授权。真实创建成功仍待新的上游授权。

实现不承诺跨实例的恰好一次创建；同授权进行中的重复点击合并，后续重试先读取 Key。创建 API 没有公开的强幂等约束时保留此限制。

参考：[Supabase 创建 API Key 与 secrets:write](https://supabase.com/docs/reference/api/v1-create-project-api-key)、[Supabase OAuth Scopes 与重新授权](https://supabase.com/docs/guides/integrations/build-a-supabase-oauth-integration/oauth-scopes)。

用户更新 OAuth App 权限后，使用原已存 grant 复测仍被创建 API 拒绝（`secrets:write`，operationId `03029107-b138-4a9a-b5ec-8a8d9831f0f4`），因此通过原来源“重新授权 Supabase”发起新的浏览器授权；仅更改 App Scope 不能代表原 grant 已获得该 Scope。

## 2026-10-02：本轮停止点

用户反馈已更新权限并完成授权后，实际复测仍返回 `secrets:write`；核对发现上次 callback 返回 `supabase_oauth_error=oauth_failed`，新管理 grant 未保存，当前仍为此前版本 2。因此没有把“浏览器已操作”当作授权写入成功。已补充回调失败阶段的白名单原因：凭据交换、项目列表、原项目未授权、流程失效；页面和日志不携带原始错误或授权材料。新增 callback HTTP 与后台错误提示测试通过，API 共 55、后台共 17 项相关测试通过；API 类型检查、后台构建通过。

用户要求完成当前小闭环后暂停实施，并重新讨论既有 Supabase/Auth0 接入、Better Auth 承担自建社交认证和后续云供应商。代码与失败路径验证闭环完成；真实 Publishable Key 创建/加密保存、Google 登录仍未通过，后续授权请求已由用户跳过，不再继续请求授权或尝试上游写入。当前原来源、Google 草稿和用户数据保留，未创建上游 Key；自动准备实现检查点为 main `18f0154`。不归档整个变更，不推进其它管理功能。
