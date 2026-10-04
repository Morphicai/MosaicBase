# Better Auth 配置与默认供应商闭环

日期：2026-10-04。变更：`openspec/changes/better-auth-management-loop`。

## 本次交付

Better Auth 继续运行在独立的 8106 微服务中，平台保留业务用户、RCAM、Realm 和业务 Session。现有后台通过供应商 React 面板管理其登录设置，不需要官方云 Dashboard 或第三方 Studio。

第一批提供邮箱密码、Google、GitHub、Microsoft 的配置。扩展时在供应商 `method-catalog.mjs` 声明方式，并同步 Adapter 的部署运行目录；管理表单消费供应商字段描述。现阶段均为 redirect：邮箱密码表单和第三方跳转由供应商托管页完成。现有 Supabase form 和原生用户名路径继续使用自身模式。

配置完成表示运行实例已加载相应设置，不表示第三方应用凭据和真实用户授权已经验收；后台发布无需试登录。当前 dev 邮箱已完成真实完整闭环；Google 用真实库及受控上游 HTTP fixture 验证；真实 Google/GitHub/Microsoft 云授权尚未执行。

## 职责和页面

| 模块 | 职责 |
| --- | --- |
| Better Auth 微服务 | 加密保存登录配置、实例生效、供应商账号/会话、托管页、OIDC 签名 |
| Better Auth Adapter | 连接与管理表单、固定来源管理请求、当前运行方式目录、方式展示元数据 |
| 平台控制面 | 管理员权限、来源/路径/项目发布、本地启停、默认选择与审计 |
| OIDC Driver / RCAM | 标准 Code/PKCE/nonce/JWKS、本次方式/版本验证、平台 UUID 和业务 Cookie |
| SDK / UI | 读取描述，按 connectionKey 精确选择；未指定时遵循 Realm 默认路径 |

后台路径：认证来源 → Better Auth → 接入与检查。上半部分配置 Broker 连接，下半部分配置供应商登录方式。方式下拉选择后配置启停、应用 Client ID、只写 Client Secret；Microsoft 还可设置 Tenant ID。第三方回调由供应商 baseURL 推导并可复制。保存成功后回到登录方式列表导入、发布到项目。

当前 dev 复用 `better-auth-653b0acc`，原显示名 `Better Auth · Probe` 保留；默认托管路径为 `better-auth-653b0acc-federated-a97afc96`，精确邮箱路径为 `better-auth-653b0acc-email-9d7ea94e`。其它供应商和现有用户没有重建。

## 管理接口与数据

平台管理员接口：

| 接口 | 作用 |
| --- | --- |
| GET /api/auth/onboarding/integrations/:key/settings | 调部署 Adapter 读取安全设置摘要 |
| POST /api/auth/onboarding/integrations/:key/settings | operationKey/input/expectedRevision，按固定来源更新 |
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

`op_ba_session` 增加服务端拥有的 authMethod/authMethodRevision；客户端不能写入，不在用户响应中返回。由同一 TypeORM migration 对 SQLite/MySQL 管理结构，本次实际执行并验证的是 SQLite；未宣称 MySQL 本轮真实运行验收。未更改平台身份表或回填旧数据。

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
