# Better Auth 配置与默认供应商闭环

日期：2026-10-04。变更：`openspec/changes/archive/2026-10-04-better-auth-management-loop`、`openspec/changes/archive/2026-10-04-better-auth-common-methods`。

## 当前能力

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

## 常用方式目录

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

## 安全与账号生命周期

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

行为验证覆盖邮箱 OTP → 建立用户名/密码 → 再登录的同账号，以及错误 Origin、过期认证与保密状态读取权限；实际结果在历史记录。

### 事务一致性

Session Hook 使用 `getCurrentAdapter` 取得当前事务上下文，避免在创建会话时用另一连接等待同一事务。新增认证方式需要验证注册和会话，而不只验证 OTP。
