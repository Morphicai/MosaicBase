# 管理端 SSO

管理后台除账号密码外，可通过飞书、标准 OIDC（如自托管 Keycloak）等企业身份源登录。平台只做 RP（依赖方），不对外提供 IdP。

管理端登录与 C 端**共用同一条统一认证链**（begin → callback → complete → 出口），协议栈、事务存储、密钥库完全同一份；隔离全部由数据表达：

- **应用是数据行**：`op_auth_application` 内置 `client-app` / `admin-app` 两行，各自的 `sessionIssuerRef` / `completionPolicyRef` 决定出口形态（C 端会话 vs 管理端一次性票据）。没有按应用 key 的代码分支。
- **Realm 持标量 `applicationKey`**：Realm 是应用的入口，创建时归属某个应用（缺省 `client-app`），创建后不可更改。
- **方式不持应用标量**：方式（Connection）对应用的关联只经发布记录（`op_auth_realm_connection` binding = 方式 × 应用入口 Realm）。一个方式可以被多个应用的 Realm 发布；统一链关卡③判定「事务 applicationKey ∈ 方式已发布应用集合」且 `realm.applicationKey === 事务 applicationKey`，fail-closed。

> 旧版指针：2026-11-02 之前本文描述的是 `entryDomain` 定域模型（Realm 与 Connection 各持 entryDomain 标量、独立 admin-sso begin 端点）；该版本见 `identity-source-method-application` 变更合入前的 git 历史。

> 供应商范围：管理域支持任意标准 OIDC 身份源与飞书。2026-11-02 已用自托管 Keycloak 在新模型下实测全链路（统一链 begin → 跳转 → 预绑定命中 → 票据换会话），probe 留档见 `scripts/auth-admin-sso-probe.sh`。

## 登录流程

1. 登录页 SSR 读取管理域公开配置（Core `auth/admin/public-config`，匿名，只返回发布到 `admin-app`  Realm 且启用的方式）。无管理域方式时只显示密码登录，Core 不可用同样退回密码登录。
2. 点击 SSO 按钮 → Admin BFF `POST /api/auth/admin/sso/begin`（同源校验）→ BFF 代理到统一链 `POST auth/realms/{realmKey}/begin`，body 携带 `{ connectionKey, applicationKey: "admin-app" }`，Core 按对端地址限流。BFF 只向浏览器返回 `authorizationUrl`，事务 ID、过期时间不出 BFF。
3. 身份源回跳 Core callback，Core 完成统一链事务（原子消费 → 时效 → 来源可用性 → 关卡③应用归属 → 指纹基线双比对 → driver 协议验证）。事务应用为 `admin-app`，完成出口按其 `completionPolicyRef = admin-prebind` 车道分发：
   - 命中已预绑定身份（issuer + subject）→ 生成一次性票据，302 至 `completionRedirectUri?admin_sso_ticket=…`。
   - 未命中且 Realm 开启首次登录绑定 → 302 至 `…?admin_sso_link=…`（绑定令牌）。
   - 未命中且未开启、或来源/账号被停用 → 拒绝，**不自动注册管理员账号**。
4. Admin `/sso/callback` 用票据调 Core `auth/admin/sso/exchange` 换管理会话（票据 60 秒一次性；exchange 保留为 BFF 边界），校验管理员身份后写入 HttpOnly 会话 Cookie，303 回工作区。任何失败回登录页并带 `?sso=failed|expired|invalid`。
5. 绑定令牌落到 `/sso/link`：要求当前已用账号密码登录，确认后经 BFF `POST /api/sso/link/complete` 调 Core 完成绑定（令牌 10 分钟一次性）。未登录时引导先登录，重新发起 SSO 会拿到新令牌。

管理员身份预绑定策略（`admin-prebind` 车道）：超级管理员在「用户管理 → SSO 身份」登记 `issuer + subject`，首次 SSO 登录命中即绑定（状态 `pending → linked`）；`revoked` 不再参与。SSO 自动注册管理员账号被明确拒绝。预绑定的前置校验是「方式已发布到 `admin-app` 应用」（按发布记录判定，含停用中的绑定），不再是方式行上的域标量。

## 管理域配置

入口 `/auth-providers` →「应用」分区的管理端应用（仅超级管理员）。后台为三段式：供应商来源 / 登录方式 / 应用；管理端 SSO 配置 = 从任一就绪来源派生方式（OIDC 类供应商全域可选，无白名单），再发布到归属 `admin-app` 的 Realm：

| 对象 | 操作 | 说明 |
| --- | --- | --- |
| 管理端 Realm | 新建、设置回跳 | Realm 归属 `admin-app` 应用；`completionRedirectUri` 必须指向管理端控制台的 `/sso/callback` |
| 登录方式 | 新建/派生、启停、检查 | 消费策略（loginDomains/ssoEnforced）只承载在方式层；凭据写入 `runtimeSecret`，不进 `publicConfig`；沿用 onboarding 检查管线。同一来源可分别派生 C 端与管理端方式，凭据回落共享、策略互不污染 |
| 发布 | 发布设置、下线 | 发布记录 = 方式 × 管理端 Realm；管理域无「默认方式」概念，只按 `displayOrder` 排序；启停/下线沿用会话处置（暂停新登录 / 吊销已有会话）与修订冲突 409 语义 |

配置契约（只列 key，真实凭据经管理界面写入、由 Core 加密存储，不进仓库或示例）：

- Realm `applicationKey`: `"admin-app"`；Realm `publicConfig.completionRedirectUri`：管理端回跳地址，指向 Admin 服务的 `/sso/callback`（相对路径需为安全相对路径；绝对地址须 HTTPS，本地开发除外）。
- Realm `publicConfig.firstLoginLink.enabled`：首次登录绑定开关，缺省关闭；形态不对一律视为关闭。
- 方式 `runtimeSecret`：供应商密钥字段集合（如飞书 `app_id` / `app_secret`，标准 OIDC 的 `clientSecret`，以 catalog 字段定义为准）。

## 与 C 端的边界

同一协议运行时、同一事务与密钥库；隔离点全部在数据与入口：

- 统一链关卡③ fail-closed：不属于本应用事务的方式，物理上无法为它完成认证（发布集合判定 + realm 漂移检查）。
- 完成出口由应用行的完成策略车道决定：`admin-app` 事务只会进入 `admin-prebind` 车道出一次性票据，C 端事务只会进入 `client-jit` 车道出 C 端会话；车道由注册表解析，未知引用 fail-closed 到 C 端语义。
- 会话签发走各自会话颁发器（SSO 会话的来源信息只存服务端会话记录，不进 JWT）。
- C 端认证流程不受管理域配置影响；管理域登录页按钮、票据、绑定令牌均为一次性短时效，限流按对端地址计。
