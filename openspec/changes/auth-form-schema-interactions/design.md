# Design

## Context

见 proposal.md。当前 SDK 的密码入口和 Provider Contract 仍有本地用户名密码假设；当前公开交互已经区分 redirect、credential-request、challenge，但输入描述和 Challenge 状态还没有统一协议。

## Goals / Non-Goals

**Goals:**

- 用同一份安全 JSON schema 描述邮箱密码、用户名密码、租户字段、验证码、OTP、二维码和设备确认。
- 保持 SDK headless；Auth UI 提供默认渲染和可替换 renderer；自定义 UI 直接调用 SDK。
- 保持 SSR 和 React Native 不依赖 DOM、React 或供应商 SDK。
- 让 Supabase email/password 成为第一个真实 credential Runtime 闭环。
- 让平台控制事务、重放、身份归属和 Session，而适配器控制供应商字段、规则和证明。

**Non-Goals:**

- 本轮不实现所有供应商的 OTP/QR 真实 Runtime。
- 不允许 FormSchema 执行远程代码或动态加载供应商组件。
- 不把客户端 validation 当作安全边界。
- 不改变 RCAM、canonicalIdentity、verifiedEmail 的信任规则。
- 不增加数据库表；Challenge 状态沿用现有短期事务/状态存储。

## Decisions

### 1. Schema 分为静态公开描述和事务动态描述

`public-config` 可以返回不含 Secret 的基础 FormSchema，用于 SSR 和首屏渲染。`begin` 可以返回本次事务的最终 schema 和 Challenge 数据，后者优先级更高。这样支持 OTP 长度、二维码 payload、租户选项等动态信息，而不把一次性数据放进长期公开配置。

### 2. 字段类型是渲染提示，不是平台认证分支

Schema 提供 `text`、`password`、`otp`、`qrcode`、`captcha`、`select`、`device-approval` 等通用字段 hint，以及可扩展 renderer key。平台核心只验证 JSON 形状、大小、secret 脱敏和 transaction 绑定；适配器负责字段语义和供应商最终校验。

### 3. values 采用不透明字段映射

SDK 提交 `values: Record<string, unknown>`，字段 ID 来自适配器。核心不再根据字段名判断邮箱、密码或手机号。现有 `signInWithPassword` 保留为便捷封装，内部转为 `begin + complete(values)`；新的核心接口是通用提交方法。

### 4. Challenge 是事务状态机

OTP 是“输入字段 + 一次性提交”；QR/设备确认是“展示 payload + 订阅状态”。统一使用 transaction/challenge ID、过期时间、状态、一次性消费和平台 Session。二维码只放短期不透明 payload，默认 UI 本地生成图像。

### 5. Auth UI 采用本地 renderer 注册

默认 renderer 位于 `@optimus/auth-ui`，应用可以通过 `fieldRenderers`、`renderField`、slots 和主题覆盖。未知 renderer 不执行远程内容；没有本地 renderer 时显示不可用状态。SDK 不依赖这些 renderer。

### 6. Supabase Password Adapter 的边界

Supabase 适配器读取安全的公开能力和策略提示；运行时将 values 映射到 Supabase Auth 密码接口，验证返回的 issuer、subject、audience、过期时间和用户一致性，再交给平台 RCAM。平台不存 Supabase 密码，不向浏览器返回 Supabase token。邮箱确认、SMTP、手机号回收风险仍是 Supabase 项目配置和后续能力范围。

### 7. 错误和验证

客户端只展示 schema 提示；API 统一处理结构错误、过期和重放；适配器映射供应商错误并避免账号枚举。所有 secret 字段值进入脱敏链路，禁止进入日志、审计描述、公开配置和 SDK 状态。

## Risks / Trade-offs

- **字段过于自由导致 UI 不一致** → 提供有限的核心 renderer 和可访问性约束，扩展类型必须本地注册。
- **供应商规则无法完整发现** → schema 只声明已知提示，最终校验由适配器/供应商执行。
- **二维码确认被劫持** → transaction 绑定设备/浏览器、短期过期、一次性消费、确认后立即失效，不把长期 token 放入二维码。
- **动态 schema 与 SSR 不一致** → SSR 使用公开基础 schema，begin 返回的事务 schema 覆盖客户端渲染。
- **旧便捷 API 继续扩大固定假设** → 将其实现为通用 values 的薄封装，并在新文档中把通用 API 作为主路径。

## Migration Plan

先扩展 Contract、SDK 类型和 Auth UI renderer，不改变现有 redirect 行为；再增加 credential transaction 的通用 values；然后接入 Supabase email/password fixture；最后接入 OTP、二维码和设备确认。没有数据库迁移。每阶段保留 API/SDK/SSR/默认 UI 的定向测试和当前 dev 验收。



## 实施细化（2026-10-03）

- `operation` 进入 begin 的服务端事务。非 signIn 必须同时满足适配器 form.operations 和部署 Driver 的 register 能力；本轮尚未实现 resetPassword。动态 FormSchema 固定于事务，complete 验证字段映射、大小、必填和未知字段，再交给 Driver 最终判断供应商规则。
- Supabase 密码 form 由适配器与 Driver 共用 schema 工厂。只有已观测 `disable_signup=false` 才声明 signUp；未知能力保持关闭。注册无 access_token 且返回有效 User 时只返回待验证，不创建平台用户或 Cookie；带 token 时验证本次注册结果，不重复密码登录。
- Driver `getChallengeStatus(connection, transaction)` 是可选进度读取能力。状态 API 不接受新的 provider/issuer，检查原 Connection、Realm/Domain、配置指纹和绑定版本；供应商只能返回同一个 challengeId/kind/expiresAt。transactionId 是发起端私有随机能力标识，不能放进公开二维码 payload；扫码端只持有独立的短期 payload。
- QR/设备 `confirmed` 表示可以提交完成；状态 GET 不设置 Cookie、不返回身份，发起端随后 complete 获取自己的平台 Session。Driver.complete 必须再次核验供应商最终证明；仅凭状态不能建立身份。OTP 则提交其 form 字段。事务只消费一次，拒绝过期／rejected、重放；SDK 订阅可取消，dispose 会清理轮询。
- Auth UI 输入选择器包含 credential-request 和 challenge。静态 form 可以 SSR；begin 的动态 form 优先；切换方式清理值和事务。二维码本地生成 SVG，device approval 显示等待状态；captcha/custom 需要部署时提供 renderer，缺失时阻止提交。slots/style 提供本地布局和主题定制。
- 测试适配器已经验证 OTP/QR 的通用闭环；真实 Supabase phone、短信供应商、扫码／设备审批 Driver 不属于已接通能力。真实 Supabase 邮箱密码的外部凭据验收单独记录在任务 6.3，当前尚未通过。
