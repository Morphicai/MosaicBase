> 历史验收记录；当前展示以 Auth UI 指南和主规范为准。

本轮不修改用户、供应商凭据或数据库；截图与报告保存在 `.dev/auth-acceptance/login-modes-ui`。

2026-10-04 验收：Provider Contract 33、SDK 24、相关 API 41 项通过；SSR 9 项检查、自定义展示浏览器 10 项和表单浏览器 5 项通过；Auth UI 构建、Next 类型检查与 OpenSpec 校验通过。浏览器图片与自定义组件分支使用明确的 fixture，真实 dev 部分验证目录和邮箱/用户名切换，不代表重新完成所有真实第三方授权。

同日按反馈调整为顶部输入 Tab、下方图标区后：SSR 11 项、自定义展示浏览器 11 项和表单浏览器 5 项通过；Auth UI build、Next tsc 与 OpenSpec strict 通过。真实 dev 桌面与 320px 手机号 Tab 截图已核对，无水平溢出；截图存于 `.dev/auth-acceptance/tab-layout`。

全库 API 类型检查仍有现存 Sentry/TypeORM 类型冲突、过期 OSS 测试引用等错误，未作为本轮通过的检查。`auth-portal-fixture-e2e.mjs` 已同步当前字段与按钮选择器并通过语法检查；它要求最新 Next 生产构建，本轮使用 dev 验收脚本完成相同展示范围的验证，没有运行这份生产 fixture。
