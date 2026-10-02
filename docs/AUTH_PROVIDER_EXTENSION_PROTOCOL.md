# Optimus Auth Provider Extension Protocol

状态：插件接入、低权限探测和现有认证消费已经实现；真实外部授权验收按独立记录完成。管理 OAuth/上游读写暂缓。[旧管理方案](history/auth-provider-extension-management-v1.md) 供追溯，[开发方案](AUTH_PROVIDER_CONSUMPTION_PLAN.md) 说明范围，[验收记录](AUTH_PROVIDER_CONSUMPTION_ACCEPTANCE_2026-10-02.md) 说明实际结果。

## 职责

插件负责供应商项目/应用范围、连接字段与规范化、公开检查、诊断/官方后台动作、交互类型和内部 Runtime 方法生成、供应商身份核验。平台负责通用权限、凭据隔离、安全输出、身份源不可替换、认证事务、真实试登录记录、本地启停/排序、Realm 发布、RCAM 与业务 Session。

核心通过现有 Provider Extension Registry 的部署登记取得插件配置与检查能力；现有 Runtime Registry 验证实际部署/allowlist，插件自声明不能提升 Runtime 支持或身份信任。共享 OIDC 可供多个供应商使用，一个插件也可以登记多种内部 Runtime。

## 对外结果

`ProviderInspection` 至少包含 providerKind、scope、connectionStatus、observedAt/validUntil、configRevision、coverage、methods、issues/actions。每条方法有独立 methodKey、kind、交互、开关与配置状态；供应商整体 ready 不证明所有方法可用。

插件通过 `describePublicMethod(connection, context)` 提供安全的 displayName、interaction、可选的 opaque kind 和必要输入 Policy；平台只填唯一 `connectionKey` 和项目顺序/名称，校验形状与发布准入，不按 Google 等名称生成公开清单。kind 是展示标签，不是平台供应商枚举。

平台叠加 adapterRuntimeSupported、真实试登录、本地开关及项目发布。能力目录和项目公开清单不能合并。配置/探测结果只能表达证据范围；无法确认时返回 unknown，不猜测第三方目录，不凭历史 linked identities 构造本次 Google 证明。

React 组件通过 `admin.panelKey` 登记，负责接入和外部配置引导，普通回调触发服务端重读。服务端类型和 SDK 无 React/DOM 依赖。具体接入见 [组件说明](AUTH_PROVIDER_ADMIN_COMPONENTS.md)。

## 按需探测

GET `.../integrations/:key/inspection` 使用有效快照，首次/过期执行有界检查；POST `.../:key/inspect` 显式刷新。GET methods 使用同一快照，导入由插件生成固定 Runtime 配置，重复操作复用原路径。

Supabase 使用 Project URL 与公共客户端 Key 调用 `/auth/v1/settings`；支持现代 Publishable 和上游当前有效的 anon，拒绝 service_role/secret/signing secret。公共 Key 标识访问应用，不是用户身份或管理授权。认证 Code 交换仍需要该运行 Key。Supabase Google 对 RS256/ES256 使用固定 JWKS 验签；HS256 由固定项目 Auth `/user` 验证服务端 PKCE 交换所得 Token，不能把解码或浏览器传入资料当作证明。独立 Google UserInfo 与当前 Supabase 身份必须相关，非对称验签失败不回退。

Auth0/Better Auth/OIDC 使用固定 issuer 的 Discovery/JWKS 检查协议能力。Auth0 默认托管入口，内部目录 partial/unknown；已有准确 `google-oauth2` 配置按现有 Google 证明规则独立验证。Google 应用及上游开关在供应商后台维护。

Supabase 接入组件给出固定回调及带 `?state=*` 的 Redirect URLs 规则，避免无参数白名单未匹配导致返回原 Site URL。此规则在上游配置，不保存到平台 redirectUri。

普通探测失败保留上次安全事实，不单独阻断独立有效的 Runtime。准确范围的明确禁用证据阻止对应新登录。严格检查新鲜度使用显式 `bindingConfig.requireFreshInspection`，要求当前配置的成功检查；默认不启用。原管理命名字段/错误码及旧上游设置指纹分支已删除，没有兼容 alias。指纹排除展示名称/检查时间，影响执行或信任的变化需重新试登录；公开接口无法观察的上游 Secret 变化不宣称已被检测。

## 认证与平台账号

SDK 调平台 Realm-scoped begin；平台固定 Connection、Domain、nonce/state、PKCE、指纹和一次性事务。插件内部 Runtime 验证供应商协议、签名、issuer/audience、时间与当前方法证据。结果仅包含白名单身份与证据，不含 Token/密码；平台 RCAM 决定账号归属并签业务 Session。

试登录只记录当前指纹证据，不创建业务账号/Session。正式业务登录使用已发布且通过配置/Runtime 准入的路径；试登录是可选的开发验收，平台不再强制要求先完成试登录。精确 Connection 不可用则失败，不把用户凭据转给另一个供应商。

## 默认运行范围

当前默认没有管理 OAuth、上游配置编辑、Key 创建、周期管理发现及旧兼容路由。独立 Management Adapter/纯设置校验保留为后续可选能力；未调用的默认 Probe Registry 已退出装配，独立 Probe 仍供插件/未来扩展复用；旧编排和页面已删除，历史证据不改写。未来增强按独立 spec 开展，不改变平台账号/Session 所有权。

现有 Integration、Connection、Credential Store、Realm Binding、身份目录和 Session 复用；本轮无新结构迁移，无历史配置回填或旧字段转换，当前调用方统一使用 `clientKey`。

`methodKey` 只在同一供应商实例内唯一；导入后的 `connectionKey` 是平台稳定唯一方法 ID。后台复制该 ID 后，目标 SDK 可以调用 `begin({ connectionKey })`。发布设置 Realm Binding 的暴露/准入；未发布不会进入该项目公开 API/SDK 清单。管理后台能力目录消费适配器的 `listed`，Supabase 列出其已配置开启的方式；适配器执行支持、平台路径、试登录和 Realm 发布分别显示。已开启但未实现的方式仍显示在能力目录中。平台不按名称/开关猜测显示，其它配置通过插件官方链接引导。上游开启但无执行实现保留在能力目录中，但不能接入、验证或发布；当前代码中 Supabase Google 使用专用证明，其它已开启跳转方式使用通用 Supabase OAuth/PKCE Runtime；邮箱、手机号/OTP 和匿名方式仍等待各自 Runtime。

## 通用认证交互协议

适配器向平台提供的方式描述至少包含：`methodKey`、`displayName`、`interaction`、上游状态、配置状态和能力摘要。`interaction` 是平台唯一需要理解的认证流程分类：

```ts
type AuthInteraction = 'redirect' | 'credential-request' | 'challenge';

interface ProviderPublicMethod {
  connectionKey: string;
  displayName: string;
  interaction: AuthInteraction;
  kind?: string; // 仅展示标签，不参与平台分支
  credentialRequest?: SafeCredentialPolicy;
}
```

平台内部可以通过部署期 Registry 调用供应商 Runtime，但 Driver 名称只存在于适配器装配和服务端事务中。SDK 的通用入口是 `begin({ connectionKey })`；返回的交互类型决定 Auth UI 如何渲染。跳转方式返回授权地址，输入方式返回字段/Policy，挑战方式返回 challenge 描述。

## Supabase 目标接入

Supabase 适配器应把已开启的第三方跳转方式映射到通用 `redirect` 交互，并复用一套供应商 OAuth/PKCE 消费 Runtime。Google 可以在该 Runtime 之上增加 Google UserInfo、规范 subject 和可信邮箱证明；Apple、Microsoft、GitHub 等先消费 Supabase 已验证的用户身份，不自动生成 Google canonicalIdentity。邮箱、手机号和匿名登录分别属于 `credential-request`、`challenge` 或专用交互，等对应 Runtime 完成后再发布。
