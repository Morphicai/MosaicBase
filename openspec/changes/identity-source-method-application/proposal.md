# Proposal

## Why

身份体系在租户 SSO 与管理端 SSO 两次交付中暴露出同一个结构性错位：供应商的「注册配置」与「消费策略」混在一处（loginDomains/ssoEnforced 写在来源上、消费策略要靠多处分层合并才能生效，联调中连续产生路由不生效、唯一性绕过、护栏绕行三类真实缺陷）；「应用」不是一等公民（entryDomain 只是行级枚举，加第三个应用要散落改码）；管理端 SSO 走平行子系统而非统一链。同一个 Keycloak 目前要注册两次（C 端一个来源、管理端一个直连连接，凭据重复），这是错位最直观的代价。管理端 SSO 的事务完成虽已挂在统一链上，但入口是独立的 HTTP 子系统（独立 begin/exchange 控制器），且应用归属靠 entryDomain 行级枚举散落判定。现在重构的窗口正好：两条线都已实测打通、行为有完整测试与规范基线，模型语义可在不破坏对外行为的前提下归位。

## What Changes

**零负担重构前提（已与实施方确认）**：产品未上线，本变更不做向后兼容——不留过渡字段、不做新旧合并读取、不留旧端点别名；存量数据一次性迁移或重建。

- **统一三层模型**：供应商注册（IdentitySource，只持有协议适配、端点、凭据、健康度，不承载任何消费策略）→ 登录方式（LoginMethod，由来源派生或原生创建，承载全部应用面相策略：展示名、loginDomains、ssoEnforced、会话与绑定策略）→ 应用（Application 一等公民，内置 `client-app` 与 `admin-app`，各自入口、回跳、会话签发与完成策略）。
- **消费策略归位（P1）**：loginDomains/ssoEnforced 的唯一权威存放点改为 LoginMethod；来源层同名字段直接移除（存量一次性迁移到派生方式）。同一来源可派生多个方式供不同应用消费（一个 Keycloak 注册一次，C 端与管理端各持一个方式，凭据零重复）。
- **应用一等公民 + 统一链（P2）**：新增 Application 注册表，`entryDomain` 枚举迁移为 `applicationKey` 引用后删列；管理端 SSO 的 begin/callback 并入统一认证链，事务携带应用标识，票据/BFF 交换与预绑定成为 admin-app 的完成策略；管理域 UI 白名单随之消除。
- **能力萃取（P3，分两级）**：P3a 抽出组合式能力包 `@mosaic-base/auth`（实体+迁移+统一链+控制面+providers，TypeORM 与宿主共享单库）+ `@mosaic-base/auth-providers`（供应商实现），对外暴露组合 API（`createAuthCapability({dataSource, auditSink, userDirectory, sessionStore})`），Core/Admin 作为消费者组装使用；P3b 存储适配 SPI 与开源分发为延期期权，触发条件=出现真实第二个消费者且需独立数据库。
- **BREAKING（仅内部）**：管理域 SSO 独立 begin 端点直接删除（仓库外无消费者），内部调用方随变更更新；站点/Admin 前端与 SDK 可见的对外形状保持不变。

## 角色视角（新模型下四类人的体验）

- **后台管理员（运营/超管）**：认证管理变三段式——登记供应商来源（只填协议与凭据、看健康度）→ 从来源派生登录方式并选发布到哪个应用 → 在方式上配策略（C 端：域名路由/强制 SSO；管理端：预绑定名单）。员工入职登记 SSO 身份（被拒的登录尝试会在审计中留下 issuer+subject，超管复制登记即可）、离职吊销，都在管理端完成。
- **后台开发者（平台开发者，对接第三方认证）**：新供应商 = 实现一个 adapter 契约（`auth-provider-contract`：manifest + inspect/checkRuntime/describeMethod/normalize + driver），注册即出现在来源目录；不碰应用、会话、路由代码。平台开发者现状走 monorepo 内置路径（编译进 Core 随其发版）；**Mosaic 使用者（外部开发者）扩展底层走部署期 MF 加载（`MOSAIC_AUTH_PROVIDER_MF`，现有逃生门）或 P3a 后的独立包路径**——P3a 把契约与参考实现抽成独立包后，内外部收敛为同一条扩展路径。外部底层扩展属 P3 范围，P1/P2 只承诺消费面形状稳定。
- **普通员工**：打开站点输企业邮箱 → 自动跳公司 IdP（enforced 时无密码框）→ 回来即登录态，首次自动开户；被预授权的员工同理登录管理后台。员工不需要知道平台内部任何概念。
- **业务开发者（Mosaic 使用者及内部应用方，扩展业务）**：只消费、不发布。普通业务应用零身份配置——直接用 auth-sdk/auth-ui 挂登录面板、拿会话态，业务服务经服务身份/introspect 消费登录态，要账号隔离建 Identity Domain（既有能力）。需要新一等入口（如合作伙伴控制台）时向平台提需求：注册 Application 与发布登录方式是**受授权管理员的动作**（带审计），业务开发者拿到 appKey 后仍只经 SDK 消费。

## Capabilities

### New Capabilities
- `identity-application-model`: Application 作为一等公民的身份消费模型——内置 client/admin 两个应用、方式向应用的发布与解绑、事务的应用归属、按应用的会话签发与完成策略（含管理端预绑定与票据交接的应用化表达）。

### Modified Capabilities
- `auth-control-plane`: 登录域名与 enforced 的管理对象从「Connection/来源」归位为「登录方式（LoginMethod）」；来源写入路径不再承载消费策略；唯一性、格式校验与防锁死护栏的要求不变、作用对象改名。
- `tenant-sso-domain-routing`: 域名声明与 enforced 的载体从 Connection/来源归位到 LoginMethod；路由、采信与拦截语义不变。
- `unified-auth-chain`: 统一链接收管理端 SSO 事务（按事务的应用归属分流会话签发与完成策略）；原「统一链只做 C 端」的边界表述更新。
- `admin-sso-authentication`: 管理端 SSO 从平行子系统改为统一链上 admin-app 的消费方式；预绑定、不自动注册、一次性票据、绑定令牌的要求保留，实现归属改变。

## Impact

- **代码**：`packages/optimus-api/src/system/client-auth/`（控制面、onboarding、运行时链、admin-sso 并入）、`packages/mosaic-admin` 认证管理界面（来源/方式/应用三段式重排）、`packages/auth-sdk`/`auth-ui`（消费面不变，仅内部字段名演进）；P3 新增 `packages/auth-providers`。
- **数据**：一次性迁移——`entryDomain` 存量行改写为内置应用引用后删列；integration 上的 loginDomains/ssoEnforced 由幂等迁移脚本搬到派生方式后从来源层移除（无合并读取过渡）。
- **API**：站点/Admin 前端与 SDK 可见的端点形状不变；内部控制面端点随对象改名调整并同步仓库内调用方。
- **文档**：`AUTH_ARCHITECTURE.md`（架构图重写）、`AUTH_ADMIN_CONFIGURATION_DESIGN.md`（三段式重写）、`AUTH_ADMIN_SSO.md`、`AUTH_REALM_DOMAIN_EXAMPLES.md` 按文档治理结论加指针或重写。
- **排期关系**：`auth-service-extraction` 延期让位于本变更；`auth-local-identity-providers` 的微信 Driver spec 缺口随 P3 盘点补齐。
