# Tasks

## 1. Contract and Schema

- [x] 1.1 定义 FormSchema、FieldSchema、ChallengeSchema 和安全 renderer key，并验证未知字段、远程 URL、过大 payload、secret 元数据和非法 schema 会被拒绝。
- [x] 1.2 将 ProviderPublicMethod 的 credential 描述从本地密码专用 Policy 扩展为通用 FormSchema，同时保留 password policy 的安全边界。

## 2. Runtime API

- [x] 2.1 让 begin 返回静态/动态 FormSchema 和 Challenge 描述，完成 credential-request/challenge 的协议透传和类型校验；OTP、QR 的真实 Runtime 状态仍由 2.3 验证。
- [x] 2.2 让 complete 接收不透明 values，适配器负责最终校验；SDK 和 API 测试验证 values 只进入事务完成调用，不进入公开响应或平台 Session。
- [x] 2.3 增加 transaction-scoped Challenge 状态读取/订阅及可选 Driver.getChallengeStatus；验证固定上下文、状态不等于身份、OTP/QR 测试适配器的 complete/Session 与一次性消费。真实供应商 Driver 另行接入。

## 3. SDK and SSR

- [x] 3.1 增加通用 begin/complete(values) API 和 challenge subscription，验证不依赖 React、DOM、Next 或供应商 SDK。
- [x] 3.2 将 signInWithPassword/register 改为通用 values 的薄封装，增加 `registerWithValues` 并保留本地便捷方法；验证多 Connection、SSR Cookie 和 onAuthStateChange 行为。

## 4. Auth UI

- [x] 4.1 实现默认 FormSchema renderer，覆盖 text、password、select、otp、qrcode、captcha 和 device-approval 的安全 fallback；Auth UI 构建通过。
- [x] 4.2 增加字段 renderer、renderField、slots 和主题覆盖，验证未知 renderer 不执行远程代码，完整自定义 UI 可以绕过默认面板直接使用 SDK；Renderer 仅接受部署时传入的本地函数。

## 5. Supabase Password Pilot

- [x] 5.1 让 Supabase 适配器返回 email/password FormSchema，读取能力和已知规则，未知道规则时不伪造完整约束；已用能力和 Provider fixture 验证。
- [x] 5.2 实现 Supabase email/password server-side Runtime，通过 HTTP fixture 验证 signIn、注册待验证／直接建立身份、subject、错误脱敏、平台 Session、刷新退出和不返回 Supabase token。

## 6. Verification and Documentation

- [x] 6.1 增加 Contract、API、SDK、SSR、Auth UI 和 Supabase fixture 测试，覆盖密码、OTP、二维码和自定义字段；报告区分真实 dev 页面与测试供应商，不能将 fixture 算作真实外部登录。
- [x] 6.2 运行当前 dev 的 CLI FormSchema 闭环，更新需求、架构和示例文档；确认无数据库迁移和无供应商专用 UI 分支。

- [ ] 6.3 使用当前 dev 的已发布邮箱路径完成真实 Supabase 密码登录 → 平台 Session → 刷新 → 退出。现有测试账号密码未填写；当前 Secret Key 的 Admin API 返回 HTTP 401。现有 anon Key 可读取真实 settings（email=true、disable_signup=false）；提供的 Publishable Key 返回 invalid_api_key。等待有效测试账号或 provisioner key，不能以 fixture 代替该项。

## 本轮验收状态（2026-10-03）

- 已复现并修复 Portal 从用户名切到 Supabase 邮箱时不渲染表单：真实页面截图 `.dev/auth-acceptance/form-ui/email-switch-fixed.png`。
- 后端定向测试、Contract、SDK、CLI、浏览器 fixture 和 SSR renderer 验收通过；详见 `docs/AUTH_FORM_SCHEMA_REQUIREMENTS.md` 的验收记录。
- 当前仍没有真实 Supabase phone OTP、短信厂商、扫码或设备审批 Driver。本变更完成通用协议、状态读取、UI 本地二维码与扩展点，并以测试适配器验证；不表示这些外部产品已经接通。
- 无数据库迁移或旧测试数据回填；没有修改供应商凭据、管理员密码或清理已有账号。
