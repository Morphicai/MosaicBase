# Better Auth 配置与默认供应商闭环

日期：2026-10-04。变更：`openspec/changes/better-auth-management-loop`、`openspec/changes/better-auth-common-methods`。

## 本次交付

Better Auth 继续运行在独立的 8106 微服务中，平台保留业务用户、RCAM、Realm 和业务 Session。现有后台通过供应商 React 面板管理其登录设置，不需要官方云 Dashboard 或第三方 Studio。

当前目录提供 24 种方式：邮箱密码、用户名密码、邮箱验证码、Magic Link、手机验证码、Passkey，以及 18 种第三方登录。供应商 `method-catalog.mjs` 是元数据、字段及默认配置的统一来源；Adapter 声明固定 `better-auth-oidc / redirect` 执行范围，消费动态目录，无需同步品牌名单。管理表单消费供应商字段描述。新增方式均为 redirect，交互由供应商托管页完成。现有 Supabase form 和原生用户名路径继续使用自身模式。

配置完成表示运行实例已加载相应设置，不表示第三方应用凭据和真实用户授权已经验收；后台发布无需试登录。当前 dev 邮箱已完成真实完整闭环；Google 用真实库及受控上游 HTTP fixture 验证；真实 Google/GitHub/Microsoft 云授权尚未执行。

## 职责和页面

| 模块 | 职责 |
| --- | --- |
| Better Auth 微服务 | 加密保存登录配置、实例生效、供应商账号/会话、托管页、OIDC 签名 |
| Better Auth Adapter | 连接与管理表单、固定来源管理请求、当前运行方式目录、方式展示元数据 |
| 平台控制面 | 管理员权限、来源/路径/项目发布、本地启停、默认选择与审计 |
| OIDC Driver / RCAM | 标准 Code/PKCE/nonce/JWKS、本次方式/版本验证、平台 UUID 和业务 Cookie |
| SDK / UI | 读取描述，按 connectionKey 精确选择；未指定时遵循 Realm 默认路径 |

后台路径：认证来源 → Better Auth → 接入与检查。上半部分配置 Broker 连接，下半部分配置供应商登录方式。方式下拉可搜索；同一面板可选择登录方式及邮件/短信发送通道。Microsoft 可设置 Tenant ID，TikTok 使用 Client Key，Apple 使用 Services ID、Team ID、Key ID 和只写私钥；其余按官方字段配置。第三方回调由供应商 baseURL 推导并可复制。保存成功后回到登录方式列表导入、发布到项目。

当前 dev 复用 `better-auth-653b0acc`，原显示名 `Better Auth · Probe` 保留；默认托管路径为 `better-auth-653b0acc-federated-a97afc96`，精确邮箱路径为 `better-auth-653b0acc-email-9d7ea94e`。其它供应商和现有用户没有重建。

## 管理接口与数据

平台管理员接口：

| 接口 | 作用 |
| --- | --- |
| GET /api/auth/onboarding/integrations/:key/settings | 调部署 Adapter 读取安全设置摘要 |
| POST /api/auth/onboarding/integrations/:key/settings | operationKey=configure、input={key,values}、expectedRevision，按固定来源更新 |
| POST /api/auth/onboarding/default-better-auth | 用显式服务端部署值配对；makeDefault=true 才显式选择默认 |

微服务接口：

| 接口 | 作用 |
| --- | --- |
| GET /auth/methods | 当前运行实例的安全方式描述及版本；没有密钥 |
| GET /internal/auth/settings | 专用管理凭据授权后的安全摘要及字段描述 |
| POST /internal/auth/settings | 校验输入及预期版本、加密持久化、替换实例 |
| /api/auth/* | Better Auth 的标准认证与 OIDC 接口 |
| /login、/continue | 托管登录与标准授权继续页面 |

管理 Key 与 Broker Client Secret 分离。Agent/进程通过 mx-env 注入部署值；前端只写入，回读只有 Configured 标记，更新留空保留。平台管理 API 调用固定 issuer origin 的固定路径，不接收客户端选择的管理 URL。日志不记录 input，供应商原始错误不回显。

`op_ba_auth_settings` 存单例版本及 AES-GCM 密文，专用加密 key 从供应商 BETTER_AUTH_SECRET 按用途派生。方式有独立 revision，保存冲突返回 409。候选实例初始化和数据库版本提交成功后才切换当前实例，失败保留原实例。重启读取已保存设置。

`op_ba_user` 增加用户名与已验证手机号字段，`op_ba_passkey` 保存通行密钥；`common-methods-1.7.6.json` 固定新增插件结构。`op_ba_session` 增加服务端拥有的 authMethod/authMethodRevision；客户端不能写入，不在用户响应中返回。由同一 TypeORM migration 对 SQLite/MySQL 管理结构，本次实际执行并验证的是 SQLite；未宣称 MySQL 本轮真实运行验收。未更改平台身份表或回填旧数据。

首版运行时切换适用于单个供应商进程，多实例部署的同步通知还未实现。BETTER_AUTH_SECRET 也是设置加密根，轮换必须提供有计划的解密/重新加密过程，不能仅修改环境变量后重启。

## 精确方式与会话

```mermaid
sequenceDiagram
    participant Admin as 平台后台
    participant Adapter as Better Auth Adapter
    participant Service as Better Auth 微服务
    participant SDK as Auth SDK / UI
    participant Core as OIDC Driver / RCAM
    Admin->>Adapter: 保存方式、配置和预期版本
    Adapter->>Service: 管理授权 + 固定设置请求
    Service->>Service: 加密保存与候选实例切换
    Service-->>Adapter: 安全摘要 / 当前就绪方式
    Adapter-->>Admin: 方式可导入并发布
    SDK->>Core: begin(connectionKey)
    Core->>Service: Code/PKCE/nonce + 精确方法 + prompt=login
    Service->>Service: 本次实际认证，记录 Session 方法/版本
    Service-->>Core: 标准授权码 → 签名 ID Token
    Core->>Core: 校验标准声明、本次方法和当前版本
    Core-->>SDK: RCAM 归属 + 平台 Cookie Session
```

`optimus_method` 是托管页选择提示，不能证明认证方法。实际邮箱或社交回调创建供应商 Session 后，服务端 Hook 记录方法及版本；官方 OAuth Provider claims extension 根据 sessionId 读取该记录并签入命名空间声明。

平台 Driver 复用标准 OIDC，核验签名、issuer/audience/nonce/期限，再核对方法声明、事务版本和当前运行目录。历史已关联 Google 账号、浏览器 success 通知、请求中的 authMethod 都不替代证明。选 Google 后实际用邮箱，或者认证中途更改配置，均不得签平台会话。

当前固定版本的本地联调中，普通社交请求虽然提交 oauth_query，回调仍返回供应商页面，没有自动完成 Broker 授权；邮箱请求可以直接继续。Google 回调因此返回固定供应商 continue 页面，再通过官方 `/oauth2/consent` 接口提交原签名授权参数；库校验参数签名、会话和新近认证，平台仍只消费标准 Code/PKCE。这里没有新的身份票据协议，也没有据此断言库存在已确认的缺陷。

方式证明不会自动授予 Google 原始 canonicalIdentity 或可信邮箱。平台以相同 Integration/Domain/供应商 subject 的 provider-account 锚点复用 UUID，邮箱显示属性不参与静默账号合并。供应商隐式邮箱关联保持关闭。

关闭方式停止该方式的新认证。已有平台 Session 的结束仍由平台暂停/撤销策略控制，不能把关闭供应商开关当作已撤销全部平台会话。

默认托管入口也要求 `prompt=login`，防止停用方式后仍用旧供应商 SSO Cookie 创建新的平台登录；已经存在的平台 Session 不会因此被冒称已撤销。

## 默认供应商

部署值：

- `AUTH_DEFAULT_BETTER_AUTH_URL`
- `AUTH_DEFAULT_BETTER_AUTH_CLIENT_ID`
- `AUTH_DEFAULT_BETTER_AUTH_CLIENT_SECRET`
- `AUTH_DEFAULT_BETTER_AUTH_MANAGEMENT_KEY`

可明确指定 `AUTH_DEFAULT_BETTER_AUTH_SOURCE_KEY` 复用原来源，新安装默认 key 为 better-auth-default。生产还必须设置 AUTH_PUBLIC_ORIGIN。

初始化幂等地创建/配对来源、检查、导入和发布托管入口。没有部署配置则不自动创建来源；不可连接或被管理员暂停则不发布。已有管理员默认路径不自动覆盖，需要显式 makeDefault。旧来源只有被明确配置的 sourceKey 才会复用，不按相似名称或 URL 自动迁移。

公开 API 增加 defaultConnectionKey，并纳入配置 version。SDK 未指定方式时优先选择已发布默认路径；显式 connectionKey 必须精确匹配，kind/mode 过滤时默认必须在该候选集内，否则使用候选顺序。默认选择与按钮展示顺序是独立设置。

本地 `.env.better-auth-managed.local` 是忽略的服务端配对文件，`pnpm dev:auth` 自动加载；未输出、提交或复制密钥到前端。

## 验收与实际影响

- 微服务测试：管理权限、缺项、版本冲突、停用、密文存储、重启恢复、标准 OIDC、可信 Session 方法声明、真实库 Google JWT/JWKS/PKCE 的受控上游 fixture。
- HTTP/SQLite：实际平台 Controller、Credential Store、Adapter、目录、导入、发布、RCAM 与 Cookie；错误方式拒绝，托管/精确方式复用 UUID，CLI 持久化刷新/退出。
- SDK：默认选择、显式路径和 kind 选择一致；不静默换到别的供应商。
- 后台：组件测试和实际 dev 页面确认方式选择、回调、只写密钥和保存入口。没有嵌入第三方后台。
- 当前 dev：CLI 配置→运行目录→导入/发布→精确邮箱 OIDC→Session→刷新/退出→相同账号托管登录；真实浏览器 Portal→供应商表单→回调→资料页→退出通过。
- 本轮没有删除已有用户、修改管理员密码或迁移其它供应商。自动验收创建了若干本地 testing.invalid 账号及其身份记录，报告明确 testAccountRetained=true；这些记录不是外部真实用户。

证据在忽略目录 `.dev/auth-acceptance/better-management-*.log`、`better-managed-dev-report.json` 与 `better-managed-portal.png`。真实第三方应用凭据还需由管理员在面板填写，不能把 Google fixture 结果称为真实云授权成功。

可复用命令：

```sh
pnpm --filter @optimus/auth-provider-contract test
pnpm --filter @optimus/auth-sdk test
pnpm --filter @optimus/auth-provider-better-auth-service test
pnpm --filter optimus-ui run test --runTestsByPath src/pages/auth-console/providers/BetterAuthConnect.test.jsx
node scripts/better-auth-management-e2e.mjs
```

微服务的跨平台 Broker 测试加载 API 当前构建产物，先执行 `pnpm --filter nest-service exec tsc -p tsconfig.build.json`。真实 dev 脚本需要 `.dev/auth-acceptance/better-managed-cli-state` 中经实际 Gateway 核验的管理员 actor；使用自己的现有登录会话或 CLI 正常管理员登录，不重置密码、不伪造权限。脚本创建本地测试账号，保留记录，关闭它自己的会话。

## 联调中修复的共享问题

| 现象 | 初始假设及依据 | 实际原因与修复 | 证据 |
| --- | --- | --- | --- |
| 默认供应商已保存，但 SDK 无参 begin 选择别的入口 | Realm 默认 Binding 已生效，因此预期 SDK 自动遵循 | SDK 自行按排序选第一项；公开 defaultConnectionKey 纳入 version，SDK 在候选集内遵循默认，精确路径仍优先 | SDK 默认/精确/kind 测试和真实 dev begin |
| 邮箱已关闭仍出现在公开清单 | 设置缓存失效后会读取完整新目录，因此先清空旧 snapshot | 清空会丢失缺项关闭判定的旧事实；保留目录、失效有效期并切换私有 inspectionGeneration，过期检查不能覆盖新事实 | 关闭后公开清单移除、旧 SDK 缓存请求拒绝 |
| Google 回调成功但没有返回 Broker | 邮箱 OIDC 已成功，预期同样的额外参数即可衔接社交回调 | 真实库 fixture 观察到回到供应商页面；采用受签名参数和新近 Session 约束的官方 consent 继续接口，未改写认证协议 | 真实 Google Driver/JWT/JWKS/PKCE fixture 的 OIDC 兑换成功 |

没有向外部仓库提交 issue 或工具反馈。浏览器验收按 API 返回的唯一 Connection test ID 选择，避免按钮的图标可访问名称影响文本匹配。


## 常用方式扩展（2026-10-04）

### 当前目录与配置依赖

| 类别 | 方式 | 接入条件 |
| --- | --- | --- |
| 密码 | 邮箱密码、用户名密码 | 分别启停与控制注册。用户名注册填写邮箱，用户名登录无须启用邮箱登录 |
| 邮件 | 邮箱验证码、Magic Link | 先配置并开启 SMTP；邮箱验证及找回密码在邮箱密码设置中开启 |
| 手机 | 手机验证码 | 配置 Twilio Account SID、Auth Token 和发送号码；输入 E.164 格式 |
| 通行密钥 | Passkey | HTTPS 域名或本地 localhost；先用其它方式登录，在 `/account` 登记 |
| 第三方 | Google、GitHub、Microsoft、Apple、Facebook、Discord、GitLab、LinkedIn、X、微信网站、Slack、TikTok、LINE、Twitch、Spotify、Reddit、Notion、Zoom | 各自 OAuth 应用与官方要求的回调配置 |

新增方式默认关闭。配置目录用于管理员配置；公开 `/auth/methods` 只返回已开启且具备依赖的方式。相同 slug 可以有不同 methodKey，例如 email/email-otp/magic-link 共用 email 图标身份，但 Connection 与精确选择各自独立。

SMTP 使用 TLS；Twilio 通过固定官方 HTTPS API 发送。通道设置和第三方秘密一起加密存储，回读只有 Configured 标记。关闭通道会使依赖方法从公开目录消失；改变通道会递增依赖方法版本，使未完成的旧事务重新开始。普通邮箱密码在仅关闭恢复邮件通道时仍可登录；要求验证邮箱的方式需要邮件通道。

Apple Client Secret 由服务端私钥签署，期限 24 小时；运行请求每小时检查并更新实例，不需要管理员定期手填 JWT。TikTok 的 clientKey 在供应商适配成库的实际参数。微信只覆盖官方网站应用跳转，不包含小程序、原生 App 或平台自建二维码协议。

### 托管交互

`/login` 支持方式选择，切换时清理上一个表单；发送、校验、注册和错误提示由供应商页面负责。`/account` 允许当前供应商账号设置用户名、登记/删除 Passkey 和退出供应商会话。`/recover`、`/reset-password`、`/verify-email` 提供邮件生命周期入口。浏览器脚本使用官方 Passkey client 插件，在构建时打包为本地资源，不依赖 CDN。

邮箱验证码发送接口遵循 Better Auth 的统一受理响应：即使账号不可用或邮件发送失败，HTTP 200 也只代表请求已受理，不代表已投递或已登录。投递失败写入脱敏的服务端错误；UI 显示“请求已提交”。只有正确且未过期的验证码或链接才能创建 Session。测试明确验证投递失败时没有用户会话。

实际认证端点决定 Session 的方法：邮箱/用户名密码、邮箱 OTP、手机 OTP、Magic Link、Passkey 验证及社交回调各自对应独立 key。供应商页面提示和客户端字段不能决定该证明。标准回调和 RCAM 仍负责最终业务 Session。

### 本次验收证据与限制

- 18 种社交方式：真实 Better Auth 实现生成授权地址，校验各自回调、state 和特殊参数；Google 的完整回调继续由真实库 + 受控上游 fixture 验证。
- 邮箱 OTP、Magic Link、手机 OTP、用户名注册、邮箱验证、密码重置：真实 HTTP/SQLite/Better Auth 执行，验证已签名方法、错误凭据及重放拒绝。邮件和短信使用受控投递 fixture，没有宣称真实收件或短信送达。
- 管理 → 动态目录 → 导入/发布 → SDK 精确邮箱 OTP → 平台 Cookie：完整服务集成测试通过，与先前密码登录复用同一平台 userId。
- Chrome + 虚拟 WebAuthn 认证器：方式切换、邮箱 OTP 登录、Passkey 登记/登录/删除及已签名 passkey 方法通过。截图：忽略目录 `.dev/auth-acceptance/better-common-passkey.png`。
- 原后台配置改为通用 configure 操作；组件验证秘密不回填、Apple 多行私钥、SMTP 数字字段及切换时丢弃未保存私钥。
- 当前 dev 保留已保存的来源、账号、密码与登录配置。新方式没有填入假凭据或自动发布。当前服务 origin 为 127.0.0.1，因此不能开启 Passkey；部署成 HTTPS 域名或重新配对 localhost 后才可使用。不能仅在浏览器地址栏改 hostname。
- SQLite 已验证增量迁移重跑；MySQL 共用迁移但本轮未连接真实 MySQL 验收。官方云授权、真实邮件/SMS 投递仍需部署者配置后验收。

### 已固化的边界

| 观察 | 原因 | 落点 |
| --- | --- | --- |
| Passkey 生成登记参数成功，浏览器仍拒绝 | WebAuthn RP ID 不接受 IP 地址 | 统一 origin 检查、后台提示、localhost 浏览器测试 |
| 短时间内批量社交测试返回 429 | 官方库对登录接口有更严格的内置限流 | 仅进程内测试关闭限流；真实服务保留限流，Node 用 socket 对端地址覆写专用 IP header |
| 邮件 sender 抛错但 OTP 接口返回 200 | 官方 runInBackgroundOrAwait 记录发送错误，接口仍统一受理 | 区分受理、投递与认证，修正文案并验证无会话 |
| 旧回归仍期待创建 Google 直连来源 | 测试落后于已确认的移除决策 | 更新测试验证原生来源与拒绝 Google 直连，未恢复兼容入口 |

生产反向代理需规划可信客户端地址转发；当前内置 HTTP server 按 socket peer 限流，代理后的多个用户可能共用限流桶。单实例边界不变。

### 本轮运行结果

- 契约 32 项、供应商 11 项、API 相关 64 项、后台组件 3 项通过；API TypeScript 构建、供应商浏览器资源构建和 OpenSpec strict 校验通过。
- 当前 dev 统一 TypeORM 迁移成功；管理接口确认 24 种方式、2 个发送通道。仅邮箱密码已开启；邮件和短信尚未配置，其它新方式未自动启用。
- `node scripts/better-auth-common-dev-e2e.mjs` 两次完成真实供应商页面注册/退出、Portal 精确邮箱路径登录、平台 UUID 会话、Profile 与退出；第二次用于确认登录错误参数处理修改后的 OIDC 回跳。
- 本轮在当前 dev 新增并保留两个 `common-…@testing.invalid` 本地验收账号；保留原账号、密码、来源配置及发布关系。测试没有修改供应商设置。
- 报告和截图：`.dev/auth-acceptance/better-common-dev-report.json`、`better-common-dev-portal.png`。测试 fixture 数据库已清理；dev 验收账号按现有策略保留。

可复用的新验收命令（从仓库根目录）：

```sh
pnpm --filter @optimus/auth-provider-better-auth-service build
pnpm --filter nest-service exec tsc -p tsconfig.build.json
pnpm --filter @optimus/auth-provider-better-auth-service test
node scripts/better-auth-common-dev-e2e.mjs
```

最后一条命令使用已发布的 dev 邮箱路径，不要求管理员凭据；每次创建一个新的本地验收账号并保留记录。它不配置外部应用或验证云端社交授权。更完整的配置/发布/邮件 OTP 闭环位于供应商 `management-broker.test.mjs`。

## 交付 Review 与后续事项（2026-10-04）

代码交付提交为 `1faaa90`，分支为 `main`。后台配置、方法发现、导入/发布、SDK/UI 登录、平台身份归属与 Session、刷新/退出已具备闭环证据。24 种方式表示配置和运行接入范围；18 种社交方式尚未全部取得真实外部授权回调证据。整个 Auth 的跨供应商账号归属与安全生命周期仍需完成以下工作。

| 优先级 | 待完成事项 | 当前证据 | 完成条件 |
| --- | --- | --- | --- |
| P1 | 供应商密码重置与平台 Session 的安全策略及联动 | Better Auth 配置 `revokeSessionsOnPasswordReset`；平台 Session 独立检查本地状态、来源版本和租约，当前没有密码重置事件联动。此结论来自代码检查，未重置真实 dev 用户密码 | 明确受影响的会话范围，实现受信安全事件或平台统一操作，并验证重置后平台会话按策略失效 |
| P1 | 扩展可信联系方式证明及跨供应商账号归属 | 当前可信邮箱准入主要覆盖 Google，可信手机号准入覆盖 Supabase OTP；Better Auth OTP 的证明尚未进入平台联系方式归属链路，普通 profile 不作为唯一性证明 | 在保持来源、subject、验证方式及时间约束的前提下接入证明；验证相同已验证联系方式的归属、冲突、未验证及换号场景 |
| P2 | 无密码账号设置用户名后的密码建立流程 | 临时库复现邮箱 OTP 登录 200、保存用户名 200、密码凭据数 0、用户名密码登录 401、找回密码默认关闭 | 根据账号能力提供密码建立/恢复引导或限制当前用户名入口，验证 OTP/社交用户到用户名密码登录的完整流程 |

本次 Review 复跑供应商 11 项、SDK 24 项、Auth API 集成 20 项，共 55 项通过。另有上述用户名流程的行为复现。临时测试库已清理；未修改当前 dev 来源配置、用户或管理员密码。四个 dev 服务 HTTP 检查均为 200。

真实云社交授权、真实邮件/SMS 投递及真实 MySQL 验收继续独立记录；本地 fixture 或授权地址生成成功不替代这些结果。上述三个后续事项未声明修复完成。


## Review 缺口修复（2026-10-04）

本节更新上一节待办的当前状态。通用联系方式准入、密码生命周期与业务会话联动、无密码账号密码建立三个代码闭环均已实现；真实云授权和投递范围继续按前文单独记录。

### 通用证明边界

Driver 提供 `identityEvidenceSources(connection)`、`validateIdentityEvidence(connection, transaction, identity)`；平台验证 Connection/issuer/subject、当前认证时间及已部署来源声明，然后调用适配器核验。运行时不再按 Google/Supabase 等品牌决定联系方式准入或登录方式的可执行性。原始身份锚点只做通用结构检查，具体 issuer/proof 的信任由受审核 Driver 负责；未提供核验能力的 Driver 无权追加证明。

Better Auth 的部署期 Adapter 声明 `optimus-oidc-evidence/v1` 及 `better-auth-email`、`better-auth-phone`。该声明由服务端注入 Source，不接受浏览器或供应商目录自声明授权。OIDC 仍使用标准 Code/PKCE/nonce/JWKS；命名空间扩展声明包括本次联系证明、安全版本及安全自动关联资格。

邮箱 OTP、Magic Link 和 SMS OTP 只从已完成的认证端点输出当前证明。社交方式从官方 `validateUserInfo` 收到的当前结果提取证明；Google 需要 Gmail/Workspace 域权威，GitHub/Apple/Discord/LinkedIn 复用已审核的当前验证信号。Microsoft/Facebook 等不足够可信的结果保持普通资料，不静默授予邮箱归属。历史 emailVerified 标记和请求参数均不能代替本次证明。供应商内部处理差异，平台不需要为 Google/GitHub 各新增接入流程。

后台“高级设置”从已部署 Adapter catalog 展示证明来源。管理员在 Domain 的可信来源和自动关联来源中显式选择后才生效。默认不自动扩大信任；手机号冲突仍要求旧账号补证，避免号码换主后静默接管。

自动关联资格保存在身份内部快照，普通显示字段不参与判断。有本地或供应商密码、未证明路径时要求主动绑定；使用账号安全状态的目标还必须在关联时版本相同且确认为可安全关联。两个独立 issuer/适配器的纯邮箱 OTP 已在真实平台 HTTP/SQLite 集成中复用同一 userId；密码账号的另一来源认证进入补证且不创建重复用户。

### 账号安全版本与平台会话

通用 Driver 可提供 `supportsAccountSecurity`、`readAccountSecurityState`。支持该能力的来源在认证完成及平台会话签发时核验状态，Session 保存 subject/version；访问、刷新及待关联确认均重新检查。版本失配拒绝访问与刷新，重新认证仍归属原 UUID。缺少必要安全状态的旧 Session 不兼容或回填。

Better Auth 账号状态通过固定 `/internal/auth/account-state` 读取，以已有保密 Broker Client ID/Secret 认证，独立于管理授权。响应只含 subject、不透明版本和关联资格。版本是用途隔离 HMAC，绑定账号、安全 epoch 及当前密码凭据；密码建立、修改、重置立即产生不同版本，删除密码凭据前推进 epoch 防止恢复旧无密码版本。没有异步 webhook 漏送窗口。

状态读取使用固定 origin、短超时、禁重定向与大小限制。上游不可用时拒绝认证检查，并保留基础设施错误语义；不把短暂不可用冒充注销或永久撤销。实时读取增加一次供应商依赖，这是当前即时安全保证的取舍。平台暂停策略继续保留旧会话，平台撤销仍优先检查本地版本与状态。

### 无密码用户的闭环

供应商 `/auth/account` 按真实账号能力返回是否有密码、是否具备近期证明；无密码账号不显示虚假的“保存用户名”入口。具有五分钟内当前邮箱/手机控制或受信社交证明的用户可以通过 `/auth/account/password` 建立密码及可选用户名。服务端验证 Cookie、Origin、时效、账号状态和供应商格式；用户随后退出并重新登录。普通资料、历史标记、过期会话或错误 Origin 无法执行该操作。

浏览器已验证：邮箱 OTP → 账号页建立用户名/密码 → 重新登录 → 相同供应商用户。HTTP 测试另验证错误 Origin、过期认证和保密状态读取权限。

### 数据与验收

统一 TypeORM 增量迁移增加供应商用户安全 epoch 与服务端 Session 证明/版本字段。平台使用现有 Session metadata 和身份内部快照，不增加旧名称转换、旧端点别名或数据回填分支。

- Contract：32 项通过。
- Supplier：13 项通过，包含完整配置/发布/SDK/平台会话、两个独立 issuer 的邮箱归属、密码重置后访问/刷新拒绝，以及浏览器密码建立流程。
- API：身份目录/会话/HTTP/目录 42 项，表单/来源/探测 36 项通过。
- Admin：21 项通过；API 编译、供应商浏览器构建、frozen 安装与 OpenSpec strict 校验通过。

所有供应商 HTTP fixture、SMTP/SMS 传输 fixture 及临时测试库均明确区别于真实云账号验收。当前 dev 的来源、用户和管理员密码保留；安全状态要求变化后旧登录可能需要重新认证。

### 事务 Hook 边界

首次平台集成复验暴露注册事务中的等待：Session Hook 用全局 adapter 读取账号，而创建会话仍持有事务。修复使用官方 `getCurrentAdapter` 取得事务上下文并完成一致读取；没有在 Hook 中打开第二套连接。注册、OTP、密码、社交与平台集成均已复验，避免仅 OTP 通过而注册挂起。


本轮当前 dev 验收：统一迁移成功；新运行版本完成真实供应商注册/退出、Portal 精确邮箱登录、平台 UUID 会话、Profile 与退出。四个服务均 HTTP 200。此轮创建并保留一个 `common-…@testing.invalid` 本地验收账号，其他用户、管理员密码和来源配置保留。报告沿用 `.dev/auth-acceptance/better-common-dev-report.json`。真实跨 issuer 归属、重置撤销和密码建立的新增场景运行在可清理的临时 HTTP/SQLite fixture 中，没有修改真实供应商账号。
