> 历史交付记录：从当前指南分离。按各段记录日期解释，不作为当前配置步骤；当前入口见认证架构。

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
