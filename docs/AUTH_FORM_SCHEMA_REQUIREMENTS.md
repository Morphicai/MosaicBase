# Auth FormSchema 需求文档

日期：2026-10-03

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

### 3.1 credential-request

用于用户名密码、邮箱密码、租户账号等输入型认证。

```json
{
  "interaction": "credential-request",
  "form": {
    "version": 1,
    "fields": [
      { "id": "email", "type": "text", "semantic": "identifier", "required": true },
      { "id": "password", "type": "password", "secret": true, "required": true }
    ]
  }
}
```

### 3.2 challenge

用于验证码、OTP、二维码、设备确认。

```text
begin → challenge pending → 输入/扫码/确认 → complete 或 status=confirmed → 平台 Session
```

Challenge 必须有短期 ID、过期时间、状态和一次性消费规则。

### 3.3 redirect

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
auth.subscribeChallenge(transactionId, listener);
```

`signInWithPassword()` 和 `register()` 可以作为便利封装，但不能成为平台核心协议。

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

### 完全自定义

不使用 Auth UI，直接使用 SDK 的 schema、事务和 Challenge 状态。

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

