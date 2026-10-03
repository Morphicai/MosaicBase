# Supabase 手机号 OTP

日期：2026-10-03。变更：`openspec/changes/supabase-phone-otp`。

## 职责与运行条件

Supabase 适配器声明 `slug/name/icon`、唯一 `connectionKey` 和 `mode: form`，拥有发送、验证码输入、重发和验证步骤。平台负责事务安全、身份证明准入、RCAM 归属与业务会话。SDK 透传通用动作，Auth UI 根据当前 schema 渲染，不增加供应商专用 API。

只使用原来源的项目 URL 与 Publishable／有效 anon 公共 Key。短信厂商、地区限制、验证码有效期和供应商限流由 Supabase 管理；无需 Admin Secret Key、管理 OAuth 或平台内配置短信厂商。[Supabase 手机号登录](https://supabase.com/docs/guides/auth/phone-login)

上游 `external.phone` 开启意味着适配器可以提供这个方法，不保证短信实际送达。若供应商启用了 Captcha，当前表单还需扩展 Captcha 输入后才可发送；不得以关闭安全校验作为运行时回退。

## 后台与前台接入

1. 在 Supabase 后台配置 Phone/SMS，返回平台原来源执行检查。检查只读取公开 settings，不发送验证码。
2. 导入手机号方式，再发布到目标项目。可以同时保留邮箱、Google 等其他路径，无需重新配置供应商公共 Key。
3. C 端读取该 Realm 的 `public-config` 后显示手机号方式。SDK 用精确 `connectionKey` 选择该路径；slug 只用于展示和分类。
4. 用户输入带国际区号的手机号并发送。普通登录不自动创建供应商账号；只有来源允许注册且用户显式选择注册才允许创建。

Domain 的 `trustedPhoneSources` 默认不自动改变。管理员可在高级设置选择 `supabase-phone-otp` 作为可信证明来源，才按 Domain 建立手机号唯一别名；不开启也可以通过稳定供应商身份登录。这与发布登录按钮是独立配置。

## 调用流程

```mermaid
sequenceDiagram
    participant UI as Auth UI
    participant SDK as SDK
    participant Core as Auth Runtime
    participant Adapter as Supabase OTP Driver
    participant Supplier as Supabase Auth
    participant Directory as RCAM / Session
    UI->>SDK: begin(connectionKey, operation)
    SDK->>Core: 开始固定上下文事务
    Core-->>SDK: transactionId + 私有 owner token + phone form
    UI->>SDK: invoke(send, phone)
    SDK->>Core: owner + send + values
    Core->>Adapter: 固定来源与操作
    Adapter->>Supplier: POST /otp (phone, channel=sms, create_user)
    Adapter-->>UI: OTP form + 安全提示 + resend.availableAt
    UI->>SDK: invoke(verify, code)
    Core->>Adapter: 原事务及私有手机号
    Adapter->>Supplier: POST /verify (原 phone, token=code, type=sms)
    Supplier-->>Adapter: JWT + user
    Adapter->>Adapter: 核验 JWT、subject、phone 确认与一致性
    Adapter-->>Core: 服务端 identity + verifiedPhone
    Core-->>SDK: 一次性 completionTicket
    SDK->>Core: finish(owner, completionTicket)
    Core->>Directory: 身份准入与用户归属
    Directory-->>SDK: 平台 HttpOnly Cookie Session
    SDK-->>UI: 读取 Session，通知 SIGNED_IN
```

发送请求的 `create_user`：signIn 为 false；显式 signUp 且上游允许注册才为 true。发送成功不创建平台用户、票据或会话。`/verify` 使用私有 adapterState 中的号码，不能由后续 values 替换。[发送 OTP](https://supabase.com/docs/reference/javascript/auth-signinwithotp)、[验证 OTP](https://supabase.com/docs/reference/javascript/auth-verifyotp)

重发至少冷却 60 秒，UI 显示倒计时，Runtime 与 Driver 均检查冷却。本次验证码最多五次失败，耗尽后重新开始。供应商错误只转换成固定提示，不回显原错误、号码、验证码或 token。重新发送同一号码会开始新的验证码尝试周期，仍受事务期限、请求预算及供应商限流约束。

## 身份与数据

- 验证 JWT 的 issuer、audience、期限以及 `user.id = sub`；HS256 由供应商 `/user` 核验，RS256/ES256 通过 JWKS 验签。
- 返回号码必须与事务固定号码一致，且包含有效 `phone_confirmed_at`。生成当前 `supabase-phone-otp` / `sms-otp` 证明，前端 phoneVerified 不是归属证明。
- Integration + Domain + Supabase subject 的 provider-account 锚点保持不变，同一用户通过邮箱密码／Google／手机返回同一 subject 时复用平台 UUID。
- Domain 信任该手机号证明时写入 `AuthAccountIdentifier`，唯一键仍是 Domain + kind + 号码摘要。新 subject 撞到旧手机号要求旧账号独立重新认证，不能仅凭新 OTP 接管或静默合并。
- 待关联票据保留手机号证明和时间。补证后关联原账号，手机号别名不重复、不转移；票据一次消费。
- Session/Profile 共用安全资料投影，返回纯 `phone`、独立 `phoneSource` 和 `phoneVerified`。外部快照不写入 ClientUser 的全局唯一 phone 列，不存密码或供应商 token。

本轮没有数据库迁移、数据清理、凭据重置或旧接口兼容分支。

## 自动验收与手工体验

仓库根目录运行：

```sh
pnpm --filter @optimus/auth-provider-contract test
pnpm --filter @optimus/auth-sdk test
pnpm --filter @optimus/auth-ui build
pnpm --filter nest-service exec jest --config jest.unit.config.js --runInBand --runTestsByPath \
  src/system/client-auth/providers/__tests__/supabase-phone-otp.provider.spec.ts \
  src/system/client-auth/__tests__/auth-form.http.sqlite.spec.ts \
  src/system/client-auth/onboarding/__tests__/provider-inspection.http.sqlite.spec.ts
node scripts/auth-phone-otp-ui-e2e.mjs
node scripts/auth-form-ssr-check.mjs
```

Driver 测试用受控 Supabase HTTP fixture 覆盖发送／重发／注册开关、错误脱敏、有限重试及身份不一致拒绝。HTTP/SQLite 测试使用实际 Nest Controller、Cache、RCAM、加密别名和 Cookie Session，覆盖同 subject 复用、刷新、退出、重放、冲突及旧账号补证。

`auth-form.http.sqlite.spec.ts` 启动真实本地 API，再以子进程运行 `scripts/auth-phone-otp-cli-e2e.mjs`。脚本复用 CLI 的 ApiClient/ActorSession 和 SDK，完成发送／重试／冷却／票据／Cookie，随后通过独立 CLI 命令检查持久化、刷新与退出。它只对该 fixture 使用，不发送真实短信，不新增固定场景引擎或 CI。

浏览器脚本运行真实 Portal 与 Auth UI，但 API/SMS 为明确标记的 fixture，覆盖输入、倒计时、重发、错误重试、显式注册、会话恢复、退出和归属冲突提示。报告保存在 `.dev/auth-acceptance/phone-ui/report.json`，日志在 `.dev/auth-acceptance/phone-*.log`。

本轮结果：后端 106、Contract 31、SDK 23、后台 24、CLI 18 项通过；Auth UI 构建、API/Next TypeScript、SSR 和手机号浏览器 5 组检查通过，原邮箱表单与自定义 UI 浏览器回归也通过。后端结果已包含 CLI 子进程和后台导入／发布 fixture。修正了已删除 Google 直连目录对应的旧测试，用当前 Auth0 路径验证凭据脱敏，未恢复旧适配器入口。

验收期间 Next dev 曾保持监听但 `/auth` 不响应，日志出现 `module factory is not available`。重启本地 Auth dev 服务后页面恢复；浏览器检查以实际表单和 Session 可见为准。开发者运行 `pnpm dev:auth` 可启动四个服务，已有进程应先停止后再启动，避免重复占用端口。

真实 dev 已读取供应商公开 settings，确认 Phone 开启、注册允许。初次工程交付时手机号尚未发布；后续用户已发布到默认项目，格式修复验收时已确认公开清单返回手机号路径。未借助管理员会话改配置或直接改数据库，已有配置与用户保留。

本轮未向真实号码发短信，自动测试不能证明供应商投递成功。手工体验：发布后在前台选择手机号 → 发送 → 输入收到的验证码 → 查看登录和个人资料 → 刷新、退出。无需额外 Secret Key，也不把试登录作为发布门槛。

## 手工反馈修复：国际区号提示

用户首次输入本地号码时，Driver 的 E.164 归一化校验抛出了旧标识工具的通用异常，被 Runtime 脱敏成 `Authentication adapter rejected the action`；供应商短信接口尚未被调用。适配器虽然提供字段 help，但默认 UI 未显示。

现由 Driver 将无效号码转换为安全 form.notice，明确要求国际区号；默认 UI 展示所有适配器的字段 help，并通过 aria-describedby 关联输入框。输入校验错误保留当前表单的非敏感值，密码和 OTP 仍清除，用户可以在原事务修正。平台不猜测国家区号，也不透传供应商的原始异常。

修复验收：35 项 Driver/HTTP 测试通过，包含缺少区号不发送短信、同事务修正及现有会话链路；浏览器验证说明、可访问描述、保留输入及修正，SSR 和 UI 构建通过。实际 dev 已使用无区号的 fixture 号码确认返回明确提示并取消验收事务，未创建会话或发真实短信。日志为 `.dev/auth-acceptance/phone-format-*.log`。
