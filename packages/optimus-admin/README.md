# Morphix Admin

Next App Router 管理后台，使用 `@optimus/design-system` 和 `@optimus/permission`。登录、账号与最终授权由现有 Core 承担，管理员会话与 C 端 Auth Broker 分开。

```sh
pnpm --filter optimus-admin... run build
pnpm --filter optimus-admin dev
```

默认 8082；部署时提供 `OPTIMUS_GATEWAY_URL` 和 `ADMIN_PUBLIC_URL`。浏览器 API 经固定同源代理，管理员 token 不进入 localStorage 或 JSON 响应。

当前功能与限制、配置及验收见 [后台指南](../../docs/public-build/ADMIN_WORKSPACE.md)。本包不下载或执行供应商提供的远端 React 代码；后续配置面板使用部署拥有的本地组件。
