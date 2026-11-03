# Design

## Context

现状（动机见 proposal.md）：

- `generic-oidc` Driver 已完整实现 Authorization Code + PKCE、discovery、JWKS 校验与 userinfo，onboarding 目录已有手工 OIDC manifest（issuer/clientId/redirectUri 公开字段 + clientSecret 运行时密钥），企业 IdP 的协议接入不需要新 Driver。
- Realm/Connection 模型带 `entry_domain`（client/admin），两域配置物理分开；Realm 经 binding 绑定 Connection，binding 有 `is_default` 与 `session_version`。
- 统一认证链唯一汇聚点是 `AuthProviderRuntimeService.complete()`：所有 Driver 校验完成后经 `ClientIdentityDirectoryService.resolveOrCreate` 映射/自动开户，再签发 HttpOnly Cookie 会话。C 端联邦登录现状为 JIT 自动开户。
- 本地密码 Driver 当前只启用 username 登录标识；email-otp/magic-link 经托管供应商。登录面板在 `@mosaic-base/auth-ui` 的 AuthPanel，经 `@mosaic-base/auth-sdk` 调 `realms/:realmKey/public-config` 与 `realms/:realmKey/begin`。
- 已有匿名端点限流与业务错误码机制（如 200006 loginRateLimited）；账号标识集中在 `auth-account-identifier`（含已验证邮箱）。

## Goals / Non-Goals

**Goals:**

- 企业 IdP Connection 声明登录域名，登录入口按邮箱域名路由（identifier-first），不新增 Driver、不动协议实现。
- enforced Connection 的域名在入口层与服务端双层强制 SSO，服务端判定 fail-closed 于"配置即真相"。
- 默认零配置时行为与现状完全一致；admin 入口域行为不变。

**Non-Goals:**

- SAML 2.0、SCIM 2.0、DNS TXT 域名所有权验证、域名通配/子域名匹配。
- admin 入口域的 identifier-first（管理端保持现有按钮入口）。
- per-Connection 受邀制（关闭 JIT）——本变更沿用 C 端 JIT 自动开户，受邀制后续按需立项。
- 登录面板视觉重设计；identifier-first 只是增加前置步骤。

## Decisions

### D1：域名存 Connection `publicConfig`，不建新表

字段：`publicConfig.loginDomains: string[]` + `publicConfig.ssoEnforced: boolean`（Connection 级开关，作用于其全部登录域名；语义即"该租户强制 SSO"）。保存时控制面规范化小写、校验格式（合法主机名、无通配/端口/路径）与同入口域唯一性。

备选：独立 `op_auth_connection_domain` 表（规范索引、SQL 级唯一）。拒绝理由：自托管 CMS 的 Connection 量级为数十，发现查询走内存目录即可；新表要同时在 SQLite/MySQL 迁移，代价与收益不成比例。若未来 Connection 规模或域名规则复杂化（所有权验证记录、逐域名策略），再迁移到独立表，`public_config` 数据可一次性搬运。

### D2：发现端点 `POST /auth/discover`，只答路由不答账号

匿名（`@AnonymousAuth("external")`）、no-store、按 IP 限流（复用登录限流，超限返回 200006）。请求体仅 `{ identifier: string }`——不接受 realmKey、issuer、回调地址等任何路由参数。处理：提取合法邮箱域名 → 在"启用中、未归档、client 域"的 Connection 目录里精确匹配 `loginDomains` → 命中则取该 Connection 已启用 binding 的 Realm（默认 binding 优先，多个非默认按绑定顺序取首个，结果确定）→ 应答 `{ mode: "sso", realmKey, connectionKey, displayName, enforced }`；未命中、非法输入或目录不可用一律应答 `{ mode: "default" }`。应答不含凭据、不含账号存在性信号。

缓存：域名目录走默认 memory 缓存（短 TTL ≤30s），控制面写域名后主动失效；缓存失败回落为 `default` 应答（读路径 fail-open 保可用），不影响服务端强制判定（见 D4）。

### D3：精确域名匹配，不含子域名

`corp.com` 只匹配 `*@corp.com`，不匹配 `a.corp.com`。企业有多个域名/子域名就在 `loginDomains` 逐个声明。通配与子域名推导是常见的路由混淆来源，显式声明更安全也更易审计。

### D4：强制 SSO 的服务端拦截点在统一链汇聚处，直查库不走缓存

- **登录**：`complete()` 在 `resolveOrCreate` 之后、签发会话/Cookie 之前，读取该账号已验证邮箱标识集合，若任一域名命中启用中 enforced Connection 且当前事务 Connection 不是该 Connection → 抛 `ssoRequired`（新业务错误码 200007），不写 Cookie、不返回用户。
- **注册/标识绑定**：凡将邮箱写成账号已验证标识的路径（本地注册、OTP 注册、账号安全换绑、pending-link 完成），写入前执行同一判定：邮箱域名命中 enforced 且当前流程不属于该 Connection → 同样拒绝。
- 判定直查数据库（登录/注册路径本就有多次库往返），不依赖 D2 的发现缓存——缓存失效或陈旧不会削弱强制语义。
- admin 域事务走独立完成处理器，不经此拦截；`ssoEnforced` 也根本不允许配置在 admin 域 Connection 上（控制面拒绝，与 admin+local-password 拒绝同模式）。

### D5：UI 与 SDK 各加一个点，不动既有链路

- `auth-sdk` Client 增加 `discover(identifier)`（POST `/auth/discover`，noStore）。
- `auth-ui` AuthPanel 增加 identifier-first 前置步骤：输入邮箱 → discover → `enforced && sso` 直接发起该 Connection 的 redirect begin；`sso && !enforced` 把企业 IdP 呈现为主按钮并保留本地方式；`default` 渲染现有面板。SDK 与 React 解耦、三种登录 mode 语义均不变（发现只是选择层）。Portal 经 auth-ui 自动获得此能力。
- mosaic-admin auth-workspace 的 Connection 对话框对 client 域 OIDC 类 Connection 显示 `loginDomains`（每行一个）与 `ssoEnforced` 开关；冲突/非法错误映射为中英文提示；admin 域对话框不显示。

### D4a（实施细化）：企业 OIDC 的声明域名邮箱采信

实施中发现：generic-oidc 此前只为 Google 预设签发 verifiedEmail 证明，企业 IdP（Entra ID 等）登录后企业邮箱无法绑定，域名强制失去落点。补充协议语义：Connection 声明 `loginDomains` 时，来自该 IdP 的邮箱断言（email 域命中声明域）采信为已验证标识，证明源 `oidc-domain-email`。信任锚是管理员的域名声明 + D6 试登录护栏（等价 SAML JIT 信任自配置 IdP）；Entra ID 不签发 `email_verified`，故不以它为门槛。未声明域名的 Connection 不发该证明——不声明即不信任，其登录可完成但不会绑定企业邮箱。

### D4b（实施细化）：强制判定优先于账号关联

已绑定企业邮箱的账号经非强制 Connection 再次登录时，若先走 linkRequired（挂起关联）再在绑定阶段拒绝，首次应答会是 302 而非 403。调整为：候选邮箱命中 enforced 域名时，在自动关联策略判定**之前**直接 `ssoRequired`——强制语义优先于关联体验；经强制 Connection 本身的关联不受影响。

### D4c（联调细化）：来源(integration)声明的域名对派生 Connection 生效

联调发现：「标准 OIDC」来源走 integration 形态，域名声明存在 integration 的 `publicConfig`，而派生 Connection 的 `publicConfig` 为空——发现目录、强制判定、唯一性校验若只读 Connection 行，来源声明白声明。按 `AuthProviderSourceService.resolve()` 的运行时合并语义统一：域名路由/强制/唯一性一律按「来源声明 ∪ Connection 本地声明（本地覆盖同名键）」的有效配置判定，来源停用即不参与；来源写入路径同样执行唯一性校验、创建时禁开 enforced、enforced 过渡护栏（要求派生 Connection 有成功登录记录 + 即时检查通过）与 enforced 期间锁定 issuer/clientId/redirectUri；来源的写/启停/删除同样即刻失效发现缓存。

### D6：enforced 的防锁死护栏

`ssoEnforced` 默认关；保存 `ssoEnforced: true` 时要求该 Connection 先通过现有 onboarding check（最近一次 check 成功），否则拒绝开启。文档要求租户保留一个 enforced 域名之外的 break-glass 管理员账号。

## Risks / Trade-offs

- 域名抢注/错配 → Connection 只能由平台侧受授权管理员创建，域名声明不经 DNS 验证（见 Open Questions）；控制面审计覆盖全部变更。
- enforced 误配导致租户锁死 → D6 护栏 + 默认关 + 文档 break-glass 要求。
- `publicConfig` 存域名在超大规模下查询效率低 → D1 已权衡；发现目录有缓存与变更失效。
- 发现端点被用于探测"哪些企业是平台客户" → 该信号在 B2B 产品里属公开设计（同 Slack/Notion）；限流防批量爬取，且应答绝不含账号存在性。
- JIT 下任何持有企业邮箱的员工首次登录即进租户目录 → 符合 B2B 主流预期；需要受邀制的客户等后续 per-Connection provisioning 开关。

## Migration Plan

无数据库迁移（`public_config` 复用）。发布顺序：Core（端点+拦截+控制面校验）→ auth-sdk/auth-ui → mosaic-admin → 文档。存量无 `loginDomains` 配置，行为与现状一致；回滚只需回退代码，已写入的 `loginDomains` 成为不被读取的死配置，无副作用。

## Open Questions

- DNS TXT 域名所有权验证：未来增强，不改变本变更的数据形状（可在 `loginDomains` 元素上扩展验证状态）。
- admin 域是否需要 identifier-first：等管理端多连接变多时再评估。
