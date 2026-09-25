# Proposal

## Why

当前 `@optimus/client-sdk` 是固定 `/api`、模块级单例和本地 refresh-cookie 的遗留封装，第三方开发者无法安全、可配置地同步 Supabase/微信登录态或决定未认证时的产品路由。

## What Changes

- **BREAKING**：重构 `@optimus/client-sdk` 为显式 `createOptimusClient(options)` 实例 API，不在 import 时访问浏览器全局状态或强制跳转 `/auth`。
- 新增 Provider 无关的 auth API：认证开始/完成、当前用户、登出、会话状态事件与业务 API 调用。
- 新增可选 Supabase 与微信 bridge；核心 SDK 不捆绑 React、Next 或厂商 SDK，不保存平台/外部 token。
- 将 optimus-next 迁移为第一个真实消费者，并发布框架无关样例与类型化 API 参考。

## Capabilities

### New Capabilities

- None.

### Modified Capabilities

- `client-sdk`: 明确实例隔离、Provider bridge、会话事件与第三方可消费的 Auth 行为。

## Impact

- `packages/client-sdk`、optimus-next SDK 薄壳、现有 C 端登录/刷新行为、SDK 测试与开发者文档。
