# Auth 三种接入方式与适配器登录组件

日期：2026-10-03。当前接口以本文及 `openspec/changes/auth-login-modes` 为准。

## 1. 目标与职责

只支持 `mode: form | redirect | custom-ui`。验证码、Magic Link、二维码是供应商认证能力，不是新增顶层模式。没有统一 useAuthFlow；各适配器拥有登录步骤和字段语义。

| 层 | 负责 |
| --- | --- |
| 服务端适配器 | 返回模式／表单／本地组件 key；执行供应商动作；验证身份证明 |
| 登录组件 | 自主管理输入、步骤、重试、等待、取消及自身布局 |
| Auth UI | 方法选择、默认表单、加载已注册组件、当前事务生命周期与可信完成通知 |
| SDK | 配置、开始、invoke、finish、cancel、可信用户查询及状态订阅；无 React/DOM/供应商 SDK |
| 平台 Runtime | 固定 Realm/Domain/Connection、准入和并发保护、验证完成凭据、RCAM 与平台 Session |

FormSchema 是默认渲染器的工具，不要求 custom-ui 提供它。供应商可使用自己的组件、Hook 或内部状态机；原生密码的 CredentialRequest Policy 继续负责其真实策略，不作为其他供应商的表单模型。

## 2. 三种方式

```ts
type AuthLoginMode = 'form' | 'redirect' | 'custom-ui';
```

- form：静态 form 用于 SSR；begin 的动态 form 优先。普通凭据可直接 complete(values)。需要多步时 form.actions 声明 key/label/fieldIds/availableAt，UI 调 invoke 并显示适配器返回的下一份 form／challenge 和安全 notice。动作列表、冷却与供应商步骤由适配器控制，SDK 不识别动作名称；服务器执行 availableAt 限制。
- redirect：使用实际供应商 authorization URL 和 OIDC code/state + PKCE；平台回调验证后设置 Cookie。标准 IdP 不实现私有证明协议。
- custom-ui：使用 ui.componentKey 加载部署代码中注册的组件。组件调用限定事务的 bridge，返回完成票据给 onReady；不依赖统一字段或步骤。

FormSchema 中的 OTP、二维码展示、Challenge 和 polling 仍是可选描述工具，不表示已有真实供应商的扫码认证。

## 3. 自定义 UI 注册与接口

```tsx
import { AuthProvider, AuthPanel, createLoginUiRegistry } from '@optimus/auth-ui';
import { SupplierLogin } from './supplier/react';

const loginUi = createLoginUiRegistry();
loginUi.register('supplier.login', SupplierLogin);

<AuthProvider realmKey="default-client" loginUi={loginUi}>
  <AuthPanel />
</AuthProvider>
```

组件 props：

```ts
interface ProviderLoginProps {
  method: AuthMethod;
  context: { transactionId: string; mode: 'custom-ui' };
  bridge: {
    invoke(action: string, values?: Record<string, unknown>): Promise<AuthResult<AuthAdapterResponse>>;
  };
  onReady(completionTicket: string): Promise<AuthResult<{ user: AuthUser }>>;
  onCancel(): Promise<AuthResult<{ cancelled: true }>>;
}
```

注册表支持本地组件与 React.lazy；同 key 重复注册、URL key 被拒绝。SSR 显示可见入口；用户选择 custom-ui 后，客户端取得事务再加载组件。组件未安装会明确不可用，不静默换 Connection。Web 与未来 Native 分别注册组件；本轮不增加 auth-next/auth-native。Logo、外观、自定义内容区域与正常取消体验见 [Auth UI 展示与定制](AUTH_UI_PRESENTATION.md)。

`CustomLogin` 只管理事务生命期，不编排供应商步骤。切换方式或卸载后失效的回调被忽略；等待中的动作返回后会再次取消旧事务。进入最终完成时选择器禁用。取消被并发锁拒绝时，不会宣称服务器已取消。

## 4. 服务端动作与完成交接

```text
begin → 适配器组件／默认表单
  → invoke(action, values) → 适配器自己的任意步骤
  → Driver 返回已验证 identity
  → Core 返回短期 completionTicket
  → finish → 来源重验与身份准入 → RCAM → 平台 Cookie Session
  → SDK 查询可信 Session → SIGNED_IN
```

运行接口：

| 接口 | 输入／结果 |
| --- | --- |
| POST /api/auth/realms/:realm/begin | 固定 connectionKey；返回三种 mode、公开描述和发起端 transactionToken |
| POST /api/auth/transactions/:id/actions/:action | transactionToken + opaque values；返回安全 data、可选 form/challenge 或完成票据 |
| POST /api/auth/transactions/:id/complete | form 的 values，或 transactionToken + completionTicket；只返回平台用户／待验证，不返回 token |
| POST /api/auth/transactions/:id/cancel | transactionToken；原子失效事务与待完成票据 |
| GET /api/auth/transactions/:id/status | 原有可选 Challenge 进度，不能凭 confirmed 创建 Session |

SDK.begin 不把 transactionToken 传给组件；它仅保存在实例私有 Map。invoke/finish/cancel 自动携带 owner token；另一个 SDK 实例不能兑换。SDK 的用户状态、SSR 初始数据和订阅事件不包含 owner、票据或输入值。

Driver 可提供 `invoke(connection, transaction, action, values)`，返回安全 data、可选 form/challenge、私有 state 或已验证 identity。Core 将私有 state 存为 adapterState，把 identity 存在私有 Cache；只有完成票据返回客户端。纯 custom-ui/action-form Driver 不必提供一个虚假的 complete；传统 form/redirect 的 complete 继续完成实际证明验证。

## 5. 安全与生命周期

- 固定 来源／Realm／Domain／绑定版本／配置指纹；输入不能指定 Driver、issuer、JWKS 或替换登录路径。
- 动作只允许部署 Driver 的用户认证能力。form 模式的当前 actions 和 fieldIds 有服务器校验；custom-ui 的动作语义由适配器决定。
- begin owner 使用随机 32 字节；完成票据绑定原事务，仅保存摘要，最长 60 秒且不超过事务有效期。
- 动作、完成、取消共用原子锁；每事务至多 60 次动作；JSON 有大小、深度和结构限制。过期、错误 owner、跨事务、重放、停用或配置变化均不签 Session。
- data 不允许密码、供应商 token、Cookie、用户证明等材料；日志与 CLI 将不透明 values/input、owner、票据脱敏。凭据保留在组件局部输入与服务端验证调用中。
- 前端通知／用户 ID／success 标志不能建立平台会话；SDK 成功事件以 Session 查询为准。
- 原始规范身份、可信邮箱和手机号的准入规则仍由平台控制。自定义 UI 不获得扩大信任来源的权限。

## 6. 数据与现有项目影响

无新增数据库表或身份数据迁移，无测试数据清理。原有来源、绑定、用户与 Session 保留。登录观察缓存升级至当前版本，旧结构通过正常重新检查替换，不提供旧 interaction 字段转换或并行接口。

用户已使用已有 Supabase 账号手工完成真实邮箱密码登录，并访问受保护个人资料；数据库确认 register_source=supabase-password、对应 ExternalIdentity/provider-account 和 active 平台 Session。真实刷新／退出尚未单独手工验收，已由 HTTP fixture 覆盖。Admin Secret Key 不构成普通登录或手工验收条件。

本轮没有实现真实扫码、邮箱 OTP 或 Magic Link；后续供应商可使用 form 或 custom-ui 完成这些能力。

Supabase 手机号短信 OTP 已作为 action form 实现：发送后返回验证码表单、错误后有限重试、重发冷却、验证后完成票据。手机号证明不依赖前端成功通知；同 Integration/Domain/subject 复用既有平台账号，别名冲突要求独立旧账号补证。实现与真实短信验收边界见 [手机号 OTP](AUTH_SUPABASE_PHONE_OTP.md)。

## 7. 示例与验收

示例：`examples/auth-provider-custom-ui`，分别提供 server verifier 工厂和 React UI。示例验证器必须由部署代码注入，不能把前端用户声明当作验证结果。Portal `/examples/auth-custom-ui` 本地注册这个 UI，仍读取真实 Realm 方法目录；测试中才注入 custom-ui fixture 方法，不创建生产登录路径。

验收脚本：

```sh
pnpm --filter @optimus/auth-provider-contract test
pnpm --filter @optimus/auth-sdk test
pnpm --filter @optimus/auth-ui build
pnpm --filter nest-service run test --testPathPattern='auth-provider|auth-form.http|provider-runtime.fixture|provider-inspection|provider-onboarding|provider-management|supabase-password|local-password.provider|log-sanitize'
node --test packages/optimus-cli/test/cli.test.mjs
node scripts/auth-form-ui-e2e.mjs
node scripts/auth-login-modes-ui-e2e.mjs
node scripts/auth-form-ssr-check.mjs
```

浏览器自定义 UI 验收使用明确标记的 API fixture；HTTP/SQLite 验收使用真实 Controller、原子 Cache、RCAM、Cookie Session 和测试供应商；实际 dev 邮箱表单检查直接读取真实公开 API。各类证据不能互相冒充真实外部供应商联调。

本轮结果：Contract 30、SDK 23、后端 117、管理台 26、CLI 18、业务 SDK 2 项通过；API/Next TypeScript 与 Auth UI 构建通过。浏览器分别验证真实 dev 邮箱表单以及明确标记的自定义 UI／动态 form fixture，SSR 通过安全占位及本地注册测试。日志位于 `.dev/auth-acceptance/login-modes-*`。
