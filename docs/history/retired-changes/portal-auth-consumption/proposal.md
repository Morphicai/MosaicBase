# Proposal: portal-auth-consumption

## Why

平台已有 Realm、Connection、Provider Runtime 和可撤销的 C 端平台 session，但 Portal 与现有
`auth-ui` 仍调用已删除的 `/client-user/login|register`，登录方式还受环境变量开关影响。
`@optimus/client-sdk` 同时承载业务 SDK 和 Auth 能力，无法让只需要认证的项目轻量接入。
本变更以服务端实际启用的 Realm/Connection 为唯一登录方式来源，提供独立 Auth SDK 和快速接入 UI。

## What Changes

- 新建无框架依赖的 `@optimus/auth-sdk`。公开配置查询、按 Connection 登录、注册、平台用户查询、
  会话刷新、退出和用户状态订阅由该包负责；仓库内调用方直接迁至新包，删除 client-sdk 的旧 Auth 面。
- 新建基于 SDK 的 React `@optimus/auth-ui`。它按公开配置显示 Google 和内置密码入口；
  C 端项目可以只依赖 `auth-ui` 快速接入，或直接依赖 `auth-sdk` 自定义界面。
- 为 Realm 提供白名单化的公开配置和经过平台核实的 session 查询。登录方式显式区分
  `methodKind`（面向 UI）与 `driverKey`（后台协议实现），仅公布当前已绑定、启用且配置就绪的方式。
- 首批第三方直接接入 Google，使用平台控制的 OIDC 授权码流程和后台回调；Auth0/Supabase
  不参与新登录链路。保留并接通已实现的用户名／邮箱加密码及按 Policy 开放的注册。
- SDK 兼容浏览器与服务端运行：导入时不读取浏览器全局变量，服务端客户端按请求创建并使用
  当前请求的 Cookie 查询可信用户。Portal 使用服务端初始快照渲染认证态，再由浏览器订阅和核实。
- **BREAKING（消费端）**：移除 Portal、`auth-ui`、示例和文档中对已删除登录／注册端点及
  Auth0/Supabase 环境变量可用性判断的依赖。

## Capabilities

### New Capabilities

- `auth-sdk`: 独立、无框架、可在浏览器与服务端安全构造的 Auth 客户端与状态订阅。
- `auth-ui`: 依赖 Auth SDK 的 React 登录组件和状态消费接口。
- `direct-google-login`: Google Connection 的直接配置、公开发现和平台登录闭环。
- `portal-auth-consumption`: Portal 使用公开配置、Auth SDK 和 Auth UI 的行为。

### Modified Capabilities

- `client-sdk`: 删除旧 Auth 调用面，业务能力仍由该包提供；调用方直接使用 Auth SDK。
- `unified-auth-chain`: Google 与内置密码最终建立同一可撤销平台 session，网页端只消费
  HttpOnly Cookie。

## Impact

- 影响 `packages/optimus-api` 的 Auth 控制面、Provider Catalog、公开 API 和 Google Driver 配置，
  以及 `packages/auth-sdk`（新增）、`packages/auth-ui`、`packages/client-sdk`、`packages/optimus-next`。
- 新增 Auth Connection 的方式类型／就绪语义需要迁移与回归；已有外部身份不得按 email 自动合并。
- 验收覆盖真实 Google 登录、密码登录／注册、禁用 Connection、Cookie 会话、认证态首屏、
  浏览器订阅与跨标签失效、无凭据泄漏和未登录／网络错误状态。

## Scope Boundary

- 本次不创建 `auth-next` 或 `auth-native` 包，不实现 React Native 登录、原生 token 交付或
  移动端深链回跳。跨平台只是 `auth-sdk` 当前必须遵守的设计约束。
- Apple、Microsoft 与邮箱验证码免密登录留待对应 Provider／真实邮件发送链路完成后接入；
  仅有邮箱加密码时不得展示为“邮箱验证码登录”。
- 现有 Auth0/Supabase Connection 的停用、删除和存量账号迁移另行设计；本变更不通过
  更换 issuer/subject 或按 email 自动合并用户。
