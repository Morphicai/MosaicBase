# Auth FormSchema 需求文档

日期：2026-10-03

> 当前接入方式统一为 form、redirect、custom-ui，见 [三种方式技术方案](AUTH_LOGIN_MODES_DESIGN.md)。本文描述其中默认表单工具，FormSchema 不要求用于自定义 UI。

## 1. 目标

认证平台不能假设每个供应商都使用 email/password。供应商可能需要用户名、租户、验证码、OTP、二维码、设备确认或多步输入。平台需要把“认证需要哪些交互”交给适配器描述，让 SDK 保持无界面，让默认 Auth UI 和自定义 UI 都能复用同一协议。

目标模型：

```text
Adapter → InteractionSchema/FormSchema → Auth SDK → Auth UI 或自定义 UI
```

## 2. 职责边界

| 模块 | 负责内容 |
| --- | --- |
| 适配器 | 返回 FormSchema、ChallengeSchema；映射字段；调用供应商；最终校验身份 |
| API | 固定 Realm/Connection/Domain；管理事务、过期、重放、脱敏、身份归属和平台 Session |
| SDK | 获取 schema、提交 values、管理认证状态、刷新、退出、Challenge 订阅 |
| Auth UI | 按 schema 渲染默认字段、错误、加载和挑战状态；提供 renderer/slot 定制 |
| 自定义 UI | 直接使用 SDK 完成完全自定义交互 |

平台核心不解析字段名，不假设字段叫 email、password 或 phone，也不根据供应商名称分支。

## 3. 交互类型

### 3.1 form

用于用户名密码、邮箱密码、租户账号等输入型认证。

```json
{
  "mode": "form",
  "form": {
    "version": 1,
    "fields": [
      { "id": "email", "type": "text", "semantic": "identifier", "required": true },
      { "id": "password", "type": "password", "secret": true, "required": true }
    ]
  }
}
```

### 3.2 表单中的 Challenge 描述

这是 form 的可选展示／状态描述，可用于验证码、OTP、二维码和设备确认；不是额外的顶层接入方式。

```text
begin → challenge pending → 输入/扫码/确认 → status 进度 → complete(values) 核验身份 → 平台 Session
```

Challenge 必须有短期 ID、过期时间、状态和一次性消费规则。状态查询只报告供应商进度，`confirmed` 本身不创建 Session。二维码／设备确认的发起端仍需 `complete({ values: {} })`，由 Driver 独立验证最终证明，再在当前响应写入平台 Cookie。输入型挑战则提交适配器声明的字段。

### 3.3 redirect 与 custom-ui

用于 OAuth/OIDC/PKCE 跳转。若跳转前需要租户或账号选择，可以先返回 FormSchema，再生成授权地址。

## 4. FormSchema 要求

字段可以包含：

- `id`
- `type`
- `label`
- `required`
- `secret`
- `placeholder`
- `inputMode`
- `options`
- `validation`
- `semantic`
- `renderer`

`renderer` 只是本地注册表 key，不允许远程组件、脚本或函数。

客户端校验用于提示；供应商规则和身份验证由适配器/供应商最终决定。密码、验证码、二维码 payload 等敏感值不能进入日志、公开配置或 SDK 状态。

## 5. SDK API

通用主路径：

```ts
const started = await auth.begin({
  connectionKey,
  operation: "signIn"
});

const result = await auth.complete({
  transactionId: started.data.transactionId,
  values
});
```

二维码和设备确认还需要：

```ts
const unsubscribe = await auth.subscribeChallenge(transactionId, listener, {
  onError: error => showError(error.message)
});
// 切换方式／卸载时 unsubscribe()；服务端 getChallengeStatus 只读取状态。
```

`signInWithPassword()` 和 `register()` 按 schema 的 `semantic: identifier/password` 映射字段，而不是固定字段名；字段不足时使用 `complete(values)` 或 `registerWithValues()`。原生密码注册由本地 enrollment 服务维护密码策略。注册可能返回 `{ user: null, verificationRequired: true }`，此时不读取 Session，也不触发 SIGNED_IN。非 signIn 操作必须先由适配器声明并由服务端确认支持，不能悄悄降级为登录。

## 6. Supabase email/password 首个闭环

1. Supabase 适配器读取项目公开能力配置。
2. 适配器返回 email/password FormSchema。
3. Auth UI 渲染邮箱和密码字段。
4. SDK 调用 `begin(connectionKey)`。
5. SDK 提交不透明 `values`。
6. Supabase 适配器调用 Supabase Auth 密码接口。
7. 适配器验证 Supabase 返回的 issuer、subject、audience、过期时间和用户一致性。
8. 平台通过 RCAM 归属 `ClientUser`。
9. 平台签发自己的 Session。
10. SDK 读取平台 Session 并触发认证状态事件。

平台不保存 Supabase 密码，不把 Supabase access token 或 refresh token 返回给浏览器。Supabase 的邮箱确认、SMTP、手机号验证等保持供应商配置边界。[Supabase Password-based Auth](https://supabase.com/docs/guides/auth/passwords)

## 7. Auth UI 定制层级

### 默认接入

```tsx
<AuthPanel connectionKey="supabase-email" />
```

### 字段级定制

```tsx
<AuthPanel
  fieldRenderers={{
    otp: OtpField,
    qrcode: QrCodeField,
    captcha: CaptchaField
  }}
  renderField={renderField}
  slots={slots}
/>
```

字段 renderer 接收 `(field, value, onChange, context)`；context 包含本次 form、challenge、operation 和 busy，二维码组件可以读取短期 `context.challenge.payload`。

### 完全自定义

可以注册完整的供应商登录组件，组件自行管理任意交互；也可以不使用 Auth UI，直接使用 SDK 通用接口。custom-ui 不要求 FormSchema。

## 8. SSR 和 React Native

- SSR 读取公开 schema 和初始 Session，不接触密码和供应商 token。
- 浏览器负责交互提交和 Challenge 状态订阅。
- React Native 使用同一 SDK 和 schema，替换字段 renderer、二维码 renderer 和存储/网络 transport。
- FormSchema 不得依赖 DOM、React、Next 或供应商 SDK。

## 9. 验收标准

- 同一套 SDK/UI 可以渲染 Supabase email/password、租户密码、OTP 和二维码挑战。
- 新增供应商字段不需要修改平台核心。
- 自定义 UI 可以完全绕过默认 Auth UI。
- 服务端始终验证 values，客户端绕过校验不能建立 Session。
- 供应商 token、密码和 Challenge secret 不出现在公开响应、日志和 SDK 状态。
- SSR、浏览器和未来 React Native 使用同一 FormSchema。



## 10. 已实现与验收边界（2026-10-03）

| 能力 | 当前状态与证据 |
| --- | --- |
| Supabase 邮箱表单 | 真实 dev Portal 切换、首屏字段、清空输入、无重复按钮已通过浏览器验收 |
| Supabase 密码 Runtime | HTTP supplier fixture → 真实 Nest API／SQLite 目录／平台 Cookie Session，覆盖登录、注册待确认／立即登录、刷新、退出、重放与错误脱敏 |
| 通用 OTP | Contract、SDK、HTTP API 和默认 UI 支持字段输入／动作／票据／Session；Supabase SMS OTP Driver 已实现 `/otp` 和 `/verify`，短信厂商由供应商配置，真实投递待手工验收 |
| 通用二维码／设备确认 | Driver 可报告进度；默认 UI 本地生成 QR 并订阅；confirmed 后 complete 独立核验。二维码 fixture 已完成浏览器和 HTTP Session 验收 |
| Captcha／自定义字段 | 默认无 renderer 时明确不可用并禁止提交；本地注册 renderer 已通过 SSR 验证。没有内置验证码服务 |
| UI 定制／多平台 | fieldRenderers、renderField、slots、style、SSR schema 渲染已实现；SDK 不依赖 React/DOM。React Native 尚无平台封装 |
| 真实 Supabase 密码登录 | **已有手工证据**：用户使用已有 test1 账号登录并访问个人资料，数据库确认 active 平台 Session。Secret Key 不构成登录或手工验收条件；真实刷新／退出未单独手工验收 |

本轮结果：后端 68 项（含 9 项 Form HTTP/SQLite）、Contract 25 项、SDK 20 项、CLI 17 项通过；浏览器 5 组检查、SSR renderer/slots/theme 检查通过，Auth UI 构建和 API 的 tsconfig.build 编译检查通过。记录在忽略目录 `.dev/auth-acceptance/form-*.log` 与 `form-ui/report.json`。

验收命令（仓库根目录）：

```sh
pnpm --filter @optimus/auth-provider-contract test
pnpm --filter @optimus/auth-sdk test
pnpm --filter @optimus/auth-ui build
pnpm --filter nest-service run test --testPathPattern='auth-form.http.sqlite|supabase-password.provider|auth-provider-runtime.service|provider-inspection.adapters'
node --test packages/optimus-cli/test/cli.test.mjs
node scripts/auth-form-ui-e2e.mjs
node scripts/auth-form-ssr-check.mjs
mx-env run --no-global -f .env.auth-e2e.local -- node scripts/auth-form-schema-e2e.mjs
```

浏览器脚本的 `actual-dev-email-selection` 直接调用当前 dev；其注册、OTP、QR 分支明确使用网络 fixture，不会增加真实上游账号或发送验证码。CLI 脚本先检查真实配置和 begin；若已配置专用测试账号，则验证真实密码／Session；否则可用有效 Secret Key 创建临时确认账号并在 finally 删除，仅操作自己创建的上游用户。平台可能保留该测试身份记录，脚本会明确报告。Admin API 凭据失败会使命令失败，不会冒称密码验收成功。无需管理 OAuth 或管理员试登录。

公共方法与 begin 使用 `mode: form | redirect | custom-ui`，`form`／`challenge` 是可选描述工具；原生凭据策略使用 `credentialRequest`。不再用任意 `challenge` 对象描述密码、远程服务名或 token 类型。平台 `complete` 凭据统一放在 `values`，OIDC 回调及受约束的 token 交换保留各自真实协议字段。


## 11. 默认表单动作

FormSchema.actions 可声明 `{ key, label, fieldIds?, availableAt? }`，schema 可声明 `notice: { kind: 'info' | 'error', message }`。默认 UI 根据动作提交相应 values，显示安全提示和冷却倒计时，通过 SDK.invoke 得到下一份表单／挑战或完成票据。服务端验证当前动作、字段与冷却，不把发送动作当作认证完成。SDK 不识别供应商步骤，custom-ui 可以完全自行管理步骤。

默认 UI 显示适配器字段 `help` 并关联输入框的可访问描述；适配器的可纠正校验错误用安全 form.notice 返回。错误表单只保留仍存在的非敏感输入，密码和 OTP 清除。字段格式和国家区号要求由适配器决定，平台不自动推断。

Supabase SMS OTP 的发送／重发／错误重试、真实平台 Cookie 会话、CLI 持久化与手机号归属冲突验收见 [手机号技术文档](AUTH_SUPABASE_PHONE_OTP.md)。检查来源只读取公开 settings，不发送短信；真实短信接收无需 Admin Secret Key。
