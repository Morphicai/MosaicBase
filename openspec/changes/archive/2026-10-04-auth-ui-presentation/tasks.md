# Tasks

## 1. Metadata

- [x] 1.1 Add safe logo metadata to provider and SDK contracts, verify contract tests and API public-config passthrough.

## 2. Presentation

- [x] 2.1 Implement static brand icons and image/override fallback, verify SSR and browser logo cases.
- [x] 2.2 Add card/embedded appearance and theme tokens, verify builds and browser light/dark and responsive rendering.
- [x] 2.3 Replace method dropdown with visible selection and integrate same-panel content, verify form switching and independent same-slug paths.
- [x] 2.4 Add custom component loading/error/retry/return and normal cancellation, verify stale completion and failure recovery.

## 3. Closure

- [x] 3.1 Update Next callers, examples and documentation, verify documented public exports and package build.
- [x] 3.2 Run relevant contract/API/SDK/SSR/browser checks, record actual evidence and validate OpenSpec.

## Evidence

2026-10-04：Contract 33、SDK 24、API 41；SSR 9 个检查、login-modes 浏览器 10 项、form 浏览器 5 项通过。Auth UI build、Next tsc、OpenSpec strict 与 diff 检查通过。真实 dev 验证目录和表单切换；其它供应商场景使用明确 API fixture。截图及报告：`.dev/auth-acceptance/login-modes-ui`、`.dev/auth-acceptance/form-ui`。

全库 API tsc 仍受现存 Sentry/TypeORM 和旧 OSS 测试等错误影响，不计为通过；生产 Portal fixture 仅同步并进行语法检查，本轮使用 dev 浏览器验收。完整边界见 `docs/AUTH_UI_PRESENTATION.md`。

## 4. Form-first layout refinement

- [x] 4.1 Place form/custom content under top tabs and redirects in an icon-only footer, verify real dev page and 320px layout.
- [x] 4.2 Preserve explicit custom activation, cancellation and independent paths; verify keyboard tabs and the existing component/form browser acceptance.
- [x] 4.3 Update design/spec/docs and test selectors, verify SSR, UI build, Next types and OpenSpec validation.

布局修正验收：SSR 11 项、自定义展示浏览器 11 项、表单浏览器 5 项通过；Auth UI build、Next tsc 和 strict spec 校验通过。真实 dev 桌面及 320px 手机号 Tab 已截图核对，无水平溢出，见 `.dev/auth-acceptance/tab-layout`。
