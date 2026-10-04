# Auth 整体架构 Review：需求、覆盖和交付缺口

> 2026-09-30；只读审查与设计整理，没有实现新能力或执行真实供应商验收。
> 基准提交 `e6e7991f40584d3f5fa22c9cee97ff4179d56c95`；[当前事实图](../../../../.birdview/auth-current-20260928.html)与[目标架构图](../../../../.birdview/auth-multi-provider-target.html)分别阅读。
> 本文保留实施前评审基点；之后的协议/Better Auth 路线修订与基础代码状态见 [采纳记录](AUTH_BROKER_REVIEW_RESPONSE_2026-09-30.md)。旧私有 flow/scoped Adapter 建议已被替代。
> 当前有效方案：[Auth Broker 最终架构](../designs/AUTH_BROKER_FINAL_DESIGN.md)。

## 1. 我们真正要解决的问题

项目需要一套供应商中立的 C 端认证入口：管理员按实际配置开放路径，项目通过统一 SDK 或默认 UI 接入；多个来源认证后仍归属稳定的平台业务账号。平台拥有底层模型和安全策略，外部／自定义供应商只负责提供可核验认证结果。

Better Auth 是随项目提供的独立 Provider 微服务，用来验证未来自定义 Auth 服务能否在不接管平台用户模型的情况下接入；它不是 SDK 的新依赖，也不替换平台 RCAM 和 Session。

## 2. 需求覆盖矩阵

“设计支持”表示职责与数据关系能表达该需求，不能读成代码已交付；“待验证”是具体依赖或证明尚未成立。

| ID | 需求 | 最终架构如何满足 | 当前实现／验收状态 |
|---|---|---|---|
| R01 | 底层模型归我们所有 | ClientUser、Domain、Realm、身份映射、别名和 Session 都在平台；Provider 私有模型不出边界 | 已有平台实体和链路；Better Auth 尚未接入 |
| R02 | SDK、UI 分包且可以自定义 | `auth-ui → auth-sdk → 平台 API`；项目可直接使用 SDK | 已实现，现有页面与弹窗共享面板 |
| R03 | SSR、状态订阅、未来多平台 | 注入 transport、请求级只读服务端实例、平台状态订阅；Native Token 交付单独设计 | SSR 与订阅已有；Native 尚未实现，本轮不创建 auth-next/auth-native |
| R04 | 同时支持多个供应商实例 | Integration 表示实际实例；Connection 绑定具体方法；统一 Runtime/Management Contract | 基础 Registry/Connection 已有；Integration 关联与完整实例管理待补 |
| R05 | 一个供应商承载多种认证 | 方法目录独立于已导入 Connection；方式和交互解耦 | 设计支持；当前公开种类主要 Google/password |
| R06 | 无需重复配置上游第三方 OAuth | 共用实例运行配置及凭据引用；Connection 保存上游方法键和本地 Policy | 当前配置主要放在 Connection；共享层未完整接通 |
| R07 | 管理台知道上游支持／开启／有效 | 分开显示 Catalog 能力、上游开关、检查结果、本地发布；有效期与指纹绑定 | 当前 Google 只有本地 readiness；Supabase 未查询认证开关；通用检查待补 |
| R08 | 感知供应商配置修改 | 手动和定时 reconciliation，支持时接可信事件；范围不完整或失败记 unknown | 后端仅有部分手动 rediscover；自动同步未实现 |
| R09 | 多个 Google 并存和独立管理 | 每条路径独立 Connection/Binding，SDK 返回全部；明确选择，不自动重试到其它供应商 | 多路径 SDK/UI 与后台启停已有；Supabase Google 执行与真实 Google 验收缺口仍存在 |
| R10 | 多供应商同账号与邮箱变化 | 准确外部键、受审核稳定锚点、可信别名候选及旧账号补证；userId 不变 | RCAM 核心已有；当前锚点和证明来源主要受限 Google，新 Provider 账号锚点待扩展 |
| R11 | email/phone/username 可独立开放 | Domain 级当前别名唯一；Method Policy 控制标识；用户不需同时具备三项 | 模型和绑定已有；当前公开密码只发布 username；短信未接通 |
| R12 | 同邮箱／手机可按 Domain 唯一归属 | 数据库唯一键、验证证明和 Policy；两个候选指向不同 userId 时停止 | 当前 Domain 别名唯一已实现；真实外部可信证明和 phone 登录未闭环 |
| R13 | 第三方自定义认证微服务可接入 | 复用服务目录与服务身份，统一 Provider 协议，平台核验能力与证明 | 现有 Remote `/assert` 可证明基础身份；发现、OAuth flow/ticket、通用可信锚点未完成 |
| R14 | Better Auth 是独立供应商试点 | Provider 自己运行 ESM/库与认证存储；平台通过 HTTP 接入 | 文档／固定版本源码已研究；服务、DB Adapter 和实际回调尚未实现 |
| R15 | SQLite/MySQL 一套迁移逻辑 | 各数据所有者用相同 TypeORM 机制；库不自行建表；不共享认证实现 SQL 分支 | 平台统一迁移已有；Better Auth Provider 适配与迁移需验证 |
| R16 | Agent 能从配置到登录完成验收 | Optimus CLI 组合实际 API、命名 actor 会话与必要浏览器授权，不固化成 CI 工作流 | CLI 已有；新供应商协议和控制面命令待扩展 |

## 3. Review 结论

**最终架构在结构上能够覆盖目标；当前代码尚不能完整交付这些目标。**

有充分依据保留的部分：

- 稳定业务账号与外部身份分离，避免业务数据绑定供应商用户 ID。
- Realm 负责登录发布，Domain 负责身份归属，允许多个 Realm 按需求共享或隔离。
- Connection 对应具体路径，支持同一种 Google 来自多个实例和供应商。
- 供应商只返回证明，RCAM 和平台 Session 的权威明确。
- SDK/UI 不依赖供应商，Provider 微服务可以采用不同语言与数据库模型。

最值得先验证的边界是 **Remote Provider → Better Auth 独立服务 → 本次证明 → RCAM → 平台 Session**。它同时检验可扩展性、底层模型所有权和是否存在旁路。仅让 Better Auth 页面能登录不算这一试点完成。

## 4. 按价值排序的具体改进

### A. 把配置发现从核心分支移到通用管理 Adapter

- 模块：`provider-integration`、`provider-contract`、`auth-console`。
- 证据：`AuthManagedDiscoveryService.discover` 分支调用 Auth0/Supabase；`apply` 只允许 Supabase，`resources[0]` 只取一项；`OnboardingAdapter` 没有发现执行函数。`createConnection` 未写入 Integration 关联。
- 影响：新增供应商需改核心服务，无法可靠形成一个实例下的完整方法目录。
- 方案：复用 Registry，接通实例外键，共用配置，规范化发现与选择导入；Remote Provider 管理能力走相同安全描述符。
- 保留原因：现有 Contract、Credential Store、接入 Plan 和审计仍可复用，不再建第二套机制。
- 成本／风险：需要迁移关系、回填可证明的实例归属、同步后台表单；不能按 URL 或名字把旧配置自动并成一实例。
- 验证：多个资源、重复导入、部分发现、缺权限和上游撤回，均通过公开 API/CLI 查看结果。
- 置信度：**强证据**。

### B. 明确 Provider 证明准入与稳定账号锚点

- 模块：`provider-runtime`、`identity-resolution-policy`、`provider-contract`、`remote-provider-bridge`（目标）。
- 证据：`AuthProviderRuntimeService.complete` 的 canonical/email 校验写死受约束 Google；Remote normalizeIdentity 仅保留基本身份和 profile。新服务返回一个可信布尔值不会被当前代码接受。
- 影响：简单扩展 Driver 仍不能支持新的原始身份或供应商账号锚点；盲目去掉检查又会让任意服务声称 Google 身份。
- 方案：部署期审核的证明类型、实例命名空间、受众与事务绑定；扩展现有 CanonicalIdentity 作稳定锚点，保持 Domain Policy。
- 保留原因：现有 fail-closed 检查和 RCAM 顺序正确，不能为“通用”而降低证明门槛。
- 成本／风险：合约与运行准入需要同时改；存量锚点冲突必须拒绝，不合并业务数据。
- 验证：伪造 Google issuer、错 Domain/Integration、旧 proof 重放、锚点冲突，以及同实例不同方法命中相同 userId。
- 置信度：**强证据**。

### C. Better Auth 微服务必须完成业务边界闭环

- 模块：`better-auth-service`（目标）、`remote-provider-bridge`（目标）、`identity-session`。
- 证据：库 1.7.6 自有 User/Account/Session；标准用户名注册需邮箱；关闭隐式关联后，同邮箱新 OAuth 可先被拒绝。当前项目尚无该服务。
- 方案：独立服务和 DB Adapter；库内部数据不替代平台实体；关闭邮箱隐式关联；服务身份绑定的 begin/complete 与一次性 ticket。
- 成本／风险：自定义 TypeORM scope Adapter、回调与链接编排有真实工作量，尚不能保证一个薄 wrapper 就足够；不使用库私有接口作长期依赖。
- 验证：标准 API 允许的密码／注册／Google flow、同邮箱未关联、旧账号补证、供应商成功而平台拒绝、错 ticket 与服务停用。
- 置信度：边界问题为**强证据**；具体 Hook/API 桥接可行性为**需要技术试点**。

### D. 发布检查与 Session 生命周期分别闭环

- 模块：`readiness-publisher`（目标）、`auth-control-plane`、`identity-session`。
- 证据：Google readiness 只查本地配置/Secret；Connection 与 Binding 停用均撤销或使 Session 校验失败。`rotateRefreshToken` 签发新 Session 时将供应商过期值传为 undefined。
- 影响：无法把“配置完整”作为真实登录成功；只有改 UI 不能实现“暂停新登录但保留旧会话”；当前续期是否保留上游时间约束需要按明确的租约模型验证。
- 方案：版本化逐能力检查、共用可用性函数；新登录发布开关与安全撤销分开；短期证明与持久上游租约分开，需租约的 Session 持久化并在刷新时核验。
- 成本／风险：调整 Guard/Session 的准入语义；错误实现会放宽来源已撤销的会话，或把一个微服务网络故障误判成用户已退出。
- 验证：配置变更失效、检查过期、供应商关闭、新旧会话区别、租约临界点前后刷新和撤销。
- 置信度：代码行为为**强证据**；完整业务策略和真实供应商租约为**需要验证**。本 review 不把未复现的上游后果称作已确认漏洞。

## 5. 对“我们自己的底层模型”的验收标准

1. 客户端看不到 Better Auth User/Account/Session 类型；身份与状态使用平台契约。
2. 业务表仍引用 ClientUser，替换／停用 Provider 不改变业务主键。
3. Provider 无平台用户写权限、Session 签名权限或平台标识查找密钥。
4. 平台不读取 Provider 密码表；只接受经过服务身份及事务校验的结果。
5. 增加一个第三方认证微服务时，不要求它复制平台数据库；只实现协议及受审核证明能力。
6. Provider 与平台的账号数不要求相等；多个来源账号归属同一平台用户由 RCAM 决定。

## 6. 本次审查的局限

- 只核对了 Auth 范围及其 SDK/UI/CLI/服务身份接入；没有做全库安全或许可证审核。
- 没有实现新服务、执行 Better Auth Adapter 测试或真实 Google/Auth0/Supabase 回调；当前状态按已有验收记录标注。
- Supabase JWT 验证不能自动证明本次 Google/Microsoft 原始身份；邮箱同值的自动关联也不是自然人唯一性的保证。
- 手机号别名结构可以表达唯一归属，真实 SMS、OTP 和换主恢复仍待业务与供应商验收。
- 外部 OAuth 供应商、Provider RPC 和平台 Session 不是一个数据库事务；方案按分阶段状态和幂等处理，不宣称分布式原子回滚。

## 7. 文档与图的本次验证

- Better Auth 1.7.6 的 npm 版本和源码 tag 已核对；只读取官方资料及固定源码，未执行其代码。
- Birdview 当前图继续作为实现基点；目标图 `optimus-auth-multi-provider-target` 修订 17：23 个职责模块、46 条关系。新增服务、数据与协议均标为待实施，没有活动事件。
- `validate.mjs --authoring` 通过，0 错误、0 警告；所有证据路径存在。
- 约束页含来自已提交来源的 15 条已整理规则；另外 4 条本次用户要求绑定在目标图中。来源历史与工作树设计明确分开，不代表全部规则或实现已通过审核。
- 可见 Chrome 预览使用 1600×1000；检查概览、全部关系、`provider-runtime` 悬浮与节点证据、约束切换和来源索引，0 页面脚本错误。悬浮退出位置不变，视图切换保留关系选择。
- 390×844 检查约束页；全部关系较密集，宜用概览和节点悬浮逐条阅读。
- `git diff --check` 通过。本轮没有产品代码、依赖、服务启动配置或数据库变更；没有将此前的供应商验收当成本次新功能验收。
