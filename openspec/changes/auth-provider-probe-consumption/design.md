# Design

## Context

当前基线为 main `e195946`，工作区无业务代码修改。动机见 [proposal](proposal.md)。当前事实与验收记录不由本规划改写。

| 当前实现 | 现状与复用方式 |
| --- | --- |
| `packages/auth-provider-contract/src/extension.ts`、`settings.ts` | 已有 Config/Management/Probe/Runtime 契约与部署期 Extension Registry；API 实际使用多处注册，统一插件入口尚未接通 |
| `onboarding/supabase-runtime-settings.probe.ts` | 已有无管理 Token 的 `/auth/v1/settings` Probe，固定映射六类方法；需要补齐公共 Key 类型、观察范围及动态未知方法 |
| `onboarding/auth-managed-discovery.service.ts` | 目录为空才以 Supabase 特殊分支 Probe；`rediscover` 必须有管理凭据；方法 Runtime 配置由平台按 kind 推导 |
| `auth-provider-source.service.ts` | 混有 OIDC/Supabase/Google 的配置检查；嵌套 Probe 结果未统一成为方法检查依据；身份源约束、指纹和试登录记录可以复用 |
| `providers/generic-oidc.provider.ts`、`supabase-google.provider.ts` | 已有成熟协议库支撑的 Code/PKCE/JWKS 验证；Supabase Google 核验本次 Google UserInfo 与 Supabase 身份相关性，不能弱化为历史 identities 推导 |
| `optimus-ui/.../providers/panel-registry.js` | 已有部署期可信 React 注册与安全外链检查，可直接复用 |
| `SourceManager.jsx`、`ProviderSettingsPanel.jsx` | 主页面含 Supabase OAuth、项目选择、Key 创建权限与 Google 配置文案；面板契约要求设置读写全套，缺纯检查/引导用法 |
| 身份目录、Credential Store、Session、Realm Binding、SDK/UI | 模型和平台协议已存在；本轮只验证回归与多路径消费 |

历史记录：管理/错误路径最近有 API 55、后台 17 项检查，但这些不能证明目标 Probe 流程已实现。当前 Supabase 测试项目上次记录仅有 legacy 公共/服务端 Key，Publishable Key 创建被拒绝且重新授权回调失败；不把该记录当作新的探测或真实 Google 登录证据。

## Goals / Non-Goals

**Goals:**

- 平台通过插件获得供应商范围、状态、方法和安全引导动作。
- 当前已有 Supabase/Auth0 项目无需管理 API 即可进入连接、探测、验证和平台发布流程。
- 供应商字段、缺项文案、认证检查与方法构造归插件；平台负责通用安全设施和业务策略。
- 同一类型多方法/多供应商保留独立标识，精确选择不静默转移凭据。
- 每阶段有独立可观察验收，先完成 Supabase 现有 Google 路径和 Auth0 托管路径的小闭环。

**Non-Goals:**

- 本轮不增强管理 OAuth、PAT/M2M 发现、上游配置写入或 API Key 自动创建。
- 不添加 Microsoft/Apple/短信登录 Runtime、Better Auth Google 或新的 Google 直连；已部署认证能力按各自证据使用。
- 不修改 RCAM 关联策略，不新增账号导入或 Supabase 数据/RLS 会话桥接。
- 不实现远程 JS 加载、独立微前端部署、插件市场、通用表单引擎或新的私有认证协议。
- 不创建 CI、隔离环境、auth-next/auth-native，不重置整个 dev 数据库。

## Decisions

### 1. 以现有扩展入口收敛插件

将实际 Onboarding/Config 注册整合到现有 Provider Extension 的部署期登记，扩展现有入口提供 `inspect(context)` 与 `describeMethod(context, methodKey)`。它们分别返回安全检查结果、服务端 Runtime 方法描述；`validate`/`normalize` 负责连接配置。现有 Probe 和 Runtime Driver 留在插件内部并复用。多个供应商可以复用 `generic-oidc`，一个供应商也可以登记多个内部 Driver；契约校验需明确支持这两种实际情况。

不再新增一层通用 adapter-facade 或新的 Registry。平台从一个 Provider 登记取得配置、检查和方法构造能力；现有 Runtime Registry 继续执行协议、allowlist 与契约校验。供应商模块保留在当前 API 包，服务端/后台入口按目录区分；后续确需独立发布才迁移包。

建议契约骨架（类型在任务 1.1 中与当前公共类型统一，非新增 API 兼容层）：

```ts
interface ProviderInspection {
  scope: { key: string; displayName?: string }; // 项目/应用摘要，不包含管理凭据
  connectionStatus: 'ready' | 'needs_setup' | 'unknown';
  observedAt: string;
  validUntil: string;
  configRevision: string;
  coverage: { complete: boolean; description: string };
  methods: Array<{
    methodKey: string; kind: string; displayName: string;
    interaction: 'redirect' | 'credential-request' | 'challenge';
    upstreamState: 'enabled' | 'disabled' | 'unknown';
    configuration: 'passed' | 'needs_setup' | 'unknown';
    capabilities: { signIn: boolean; signUp: boolean; recovery: boolean };
  }>;
  issues: Array<{ code: string; message: string; methodKey?: string }>;
  actions: Array<{ key: string; kind: 'edit_connection' | 'open_dashboard' | 'retry_check'; label: string; url?: string }>;
}
```

`ready` 仅表示检查范围内的连接条件满足，不证明 Client Secret 或所有上游方法可用。`coverage` 描述可确认范围；适配器不能凭自身 Manifest 开启状态或提升身份信任。平台按部署登记/实际 Driver 增加 `supported`，按原试登录记录增加 `signIn`，按数据库增加本地开关/Realm 发布。插件不能写入这三类平台结果。

### 2. 平台只保留通用安全与策略

插件负责字段白名单、规范化、供应商公开元数据、Key/应用检查、方法标识与 Runtime 配置、诊断文案和官方控制台链接。主页面不包含 providerKind 分支或 Secrets Scope 解释。

平台保留授权管理员检查、Credential Store 注入、响应秘密拦截、固定实例与身份范围不可替换、认证事务/重放防护、注册能力校验、指纹/试登录记录、账号归属和 Session。平台提供凭据保存设施，插件只拿当前实例的必要凭据，不获得其它实例或任意凭据查询权限。

`AuthProviderSourceService.check` 将供应商条件检查交给插件/已注册 Runtime 检查能力，保留通用来源可用性、策略与指纹判定。校验字段归插件不意味着允许变更 issuer/client 命名空间或接受任意浏览器 URL。

### 3. 接口复用与按需检查

| 目标 API | 行为 |
| --- | --- |
| GET `/api/auth/onboarding/integrations/:key/inspection` | 返回安全快照；首次/过期时执行有界检查，暴露观察时间/范围 |
| POST `/api/auth/onboarding/integrations/:key/inspect` | 显式重新探测并记录结果；不写上游配置 |
| 现有来源创建/configuration | 调插件校验与规范化，保存本地配置/凭据，首次检查使用同一入口 |
| 现有 GET `.../:key/methods` | 使用同一检查快照，添加路径/验证/发布状态，不另做供应商发现 |
| 现有 POST `.../:key/methods/:method/import` | 匹配服务端方法，调插件构造固定 Runtime 描述，复用同一来源同一方法路径 |
| 现有 trial、Realm public-config、begin/complete | 保持平台业务协议，按统一状态执行准入 |

同步修改 UI/CLI/测试；旧 `rediscover` 不留别名委托。检查不依赖旧 `provisioningCredentialRef`，原管理快照不自动变成当前 Probe 证据。首期使用显式调用与短期缓存，不新增周期任务；目录读取与发布避免重复网络调用。同一实例并发请求可共享进行中的检查，来源已删除时拒绝迟到结果重新建记录。

C 端 `getConfig()` 只读取平台已发布且满足准入的方式，不调用供应商管理 API，也不每次要求 Probe 成功。读回失败保留旧事实并显示 unknown/stale；明确、匹配范围的禁用证据阻止对应新登录，不自动修改本地选择。管理员显式的严格新鲜检查策略使用 `requireFreshInspection`，要求当前配置的成功检查并由通用观察时间处理，移除旧管理命名字段与旧上游设置指纹分支，不要求管理凭据存在。

### 4. Supabase 复用公开运行能力

插件表单只填写项目地址和公共客户端 Key，固定平台回调由服务端上下文提供；由插件推导 issuer/JWKS/项目范围。Key 字段收敛为 `clientKey`，明确支持现代 Publishable Key 和供应商当前仍有效的 anon 公共 Key；拒绝 `sb_secret_`、service_role 和 signing secret，不把 Key 的未验签 JWT 解码作为用户身份证明。上游对公共 Key 的接受通过固定 `/auth/v1/settings` 检查；认证结果仍经过严格 JWT/Google 验证。RS256/ES256 以固定项目 JWKS 验签；当前真实项目的 JWKS 为空，HS256 没有公开签名公钥，因此按 Supabase `getClaims`/`getUser` 的官方安全边界，使用服务端 PKCE 交换取得的 Token 和同项目公共 Key 调 `/auth/v1/user`，由 Auth 服务验签。适配器继续检查 issuer/audience/exp/nbf、三方用户 ID 一致及本次 Google UserInfo 关联；不请求签名 Secret，不接受浏览器 Token。非对称验签失败不进入该分支。原 `supabase-jwks` JWT 交换 Driver 的非对称限制保持原有契约。

当前 `publishableKey` 字段、Driver、Probe、测试和文档同步调整，不保留旧字段 alias。运行 Key 继续由 Credential Store 保存，管理响应只显示是否已配置；不读取上游 Secret、用户列表或自动创建 Key。支持外部产品有效的公共 Key 类型不属于保留本地历史测试数据的兼容逻辑。

Probe 读取 `external`、注册开关等公开事实，未知 provider 键也可展示为未部署/未知。不能把单一 `email=true` 宣称为所有邮箱密码/OTP/Magic Link 均就绪。首期可执行新增社交仍只有 Google；其它上游开关可见但不能发布未实现路径。

平台回调是否完全匹配、Google Secret 是否有效等无法从公开 settings 得知的内容由插件明确说明，并提供当前项目官方后台入口与固定回调复制；最终用试登录验证。Supabase 已配置的 Google 应用无需在平台重复录入。自托管/custom-domain 的项目地址与 `/auth/v1` 路径规范化由插件完成，遵循当前上游规则。

### 5. Auth0、Better Auth 与标准 OIDC

增加有界、固定 issuer 的 Discovery/JWKS 检查；复用当前成熟协议代码与运输限制，校验返回 issuer、端点、允许算法，配置完整性不冒充实际 Client Secret 已通过。Auth0 默认方法为 `hosted-login` / `federated`，内部 Google/Microsoft/Database 目录覆盖为部分/未知。

不调用 Auth0 Management API、不抓取 Universal Login HTML、不枚举猜测 Connection。若已有明确 Google Connection，插件可以在自己的表单声明具体方法，标明来自配置而非自动发现，随后使用现有 Google subject/路径约束完成试登录。无法提供方法证明时只能标为托管登录；历史 linked identities 或请求 hint 不能获得 Google canonical identity。

Better Auth/标准 OIDC 复用同一协议检查；Better Auth 地址规范化归其插件。当前 Better Auth 只有邮箱密码/OIDC 试点，Google 接入单独后续实施。本轮不删供应商已有用户或平台身份。

### 6. React 插件容器

保留 `providerKind + panelKey` 的部署期注册方式，管理读写 capability 不再是显示组件的前提。配置 UI 由插件提供，自定义组件可使用独立复杂交互；简单 Provider 可复用现有字段渲染设施，不建设通用表单引擎。

容器 props 包含当前实例安全摘要、inspection、固定实例的配置保存/检查 API、主题、busy 与普通 `onChanged`/`onDirtyChange` 回调。新建来源时 API 固定所选部署插件，已有来源固定 Integration ID；插件不能提供任意另一个来源 ID 来越权。

组件 `onChanged` 只触发服务端重读，不能直接标记 ready/试登录成功/发布。源码切换的迟到响应、未保存输入、Secret 清理与错误边界沿用已有设施，并补齐验收。URL 由插件按当前实例生成、受平台安全策略检查，不携带 Token、Secret 或控制台自动登录材料。

最终来源详情为「登录方式 / 接入与检查 / 检查记录」，技术键和必要元数据放高级信息；项目发布继续独立。供应商无法被探测的字段在其插件说明，不出现在平台统一教程。

### 7. 数据与旧管理工作的处理

复用 Integration.publicConfig/credentialRef/discoverySnapshot、Connection.upstreamMethodKey/readinessSnapshot 与 Realm Binding。预计没有新表。统一检查快照可存现有 JSON 字段；schema 校验要求版本和安全输出，不把旧管理目录做运行时回填。

旧管理 OAuth 回调/设置 routes、周期 rediscover 和默认 Provider 装配退出本次运行路径；明确列出保留为后续扩展的模块，使其不再被主容器、CLI 默认流程或状态判断调用。仅服务旧页面的委托与别名删除。可独立复用的管理 Adapter 和纯设置校验保留；旧 OAuth/设置协调器、无调用路由及专用委托删除，历史代码可从版本记录追溯，不能只隐藏按钮而继续隐式管理请求。已实施的代码及真实失败验收仍是历史事实，剩余管理任务在原变更注明暂缓，不勾选/归档为完成。

项目未上线，不为旧 `publishableKey`、管理目录形状或来源名称增加兼容分支。实施时若当前 dev 需要重建认证测试基线，先盘点明确来源、路径、凭据引用及用户关系，按既有删除规则/统一数据库机制执行；优先给现有来源保存当前公共 Key，不删除 Setup、业务数据或已使用的身份。任何实际清理记录范围与数量。

## Risks / Trade-offs

- [公开探测只能确认开关/协议] → 方法覆盖明确、无法确认返回 unknown；真实试登录是可选验收，不再是首次发布门槛，不承诺无管理权限获得所有配置变化。
- [公开元数据看不到上游 Secret 轮换] → 不伪造可检测性；实际认证验证继续有效，运行配置本地变化使旧证据失效，供应商内部隐蔽变化由试登录/运行错误发现。
- [稳定配置每次 Probe 被时间戳改变] → 指纹仅包含规范化执行/信任配置及必要版本，排除 observedAt、名称和目录刷新时间。
- [开源插件绕过平台安全] → 只装配可信 allowlist 代码，身份输出保持来源准入，公共响应/日志拦截秘密，UI 不拥有平台发布权。
- [阶段变更与旧 spec 冲突] → 新变更说明覆盖关系并冻结旧管理待办；实施完成后才同步主规范和实际架构，不篡改验收历史。

## Migration Plan

1. 落实契约与部署注册 fixture，确认新接口和来源配置白名单。
2. 接通统一 inspect/导入/检查编排，复用安全存储与发布准入，移除平台供应商判断。
3. 完成 Supabase 公共 Key Probe、Auth0/Better Auth OIDC Probe，再接入 React 插件界面。
4. 切换活动路由、UI 与 CLI，退出默认管理 OAuth/上游编辑。原认证和会话通过必要回归验证。
5. 当前 dev 用 CLI 做连接保存→探测→导入→试登录→发布→SDK/UI→退出/停用的真实证据；没有真实授权时记录阻塞，不把 fixture 标为外部成功。
6. 按完成任务更新文档/架构。回退代码不会改写供应商配置；本轮不自动写上游。开发期若做过限定数据清理，按记录重建测试基线，不提供运行时旧字段兼容。

## Reference

- [Supabase settings 官方实现](https://github.com/supabase/auth/blob/master/internal/api/settings.go)：返回公开开关；不是完整认证验收。
- [Supabase API Keys](https://supabase.com/docs/guides/getting-started/api-keys)：公共 Publishable/anon 与服务端 secret/service_role 的区别；以实施时有效范围为准。
- [Auth0 OIDC Discovery](https://auth0.com/docs/get-started/applications/configure-applications-with-oidc-discovery)：协议元数据，不是内部 Connection 目录。
- [Auth0 Universal Login](https://auth0.com/docs/authenticate/login/auth0-universal-login)：托管入口及选定 Connection。
- 已读取 `https://supabase.com/changelog.md`；自托管 `/auth/v1` 外部路径变化由插件端点规范化处理，本轮不引入 SAML。

## 实施调整记录

实际默认来源编排已重命名为 `AuthProviderIntegrationService`。保留管理 Adapter/纯设置校验与独立测试，删除无调用的管理 OAuth/Settings 协调器、旧默认路由与旧页面；仍有效的来源配置/删除/身份安全断言迁到新 Probe 流程。这避免保留第二套不可运行的管理编排，不引入兼容委托。实际进度见 tasks 与当前验收记录。

真实项目 HS256 验证依据：[Supabase getClaims](https://supabase.com/docs/reference/javascript/auth-getclaims)、[getUser](https://supabase.com/docs/reference/javascript/auth-getuser)。该分支是供应商仍支持的认证配置，不是旧测试数据回填或兼容层。

真实回调观察：Chrome 的 Supabase Google 认证返回原 Site URL。接入组件新增精确平台路径的 `?state=*` 重定向白名单说明和 URL Configuration 引导；平台 redirectUri 保持固定无参数。用户修正上游规则后，真实试登录和业务会话均通过。真实回调是运行时的实际验证，不作为管理员发布前的强制步骤；不能以公开开关或手工搬移其它站点 Code 替代。


## 2026-10-02 目标方案 review

供应商能力目录不能直接等同平台执行清单。适配器返回所有已配置方式和统一交互类型；平台只把拥有执行描述、配置通过、真实试登录通过并发布的 Connection 暴露给 API/SDK。公开协议使用 `redirect`、`credential-request`、`challenge`，内部 Driver 名称不出现在平台公开模型。Supabase 跳转型第三方应复用通用 OAuth/PKCE Runtime，Google 的额外证明保留在适配器内部。
