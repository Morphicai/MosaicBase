## Why

首次访问受保护的同站子域需要经中心认证往返。平台可为已有中心会话的浏览器后台建立独立的站点会话，减少页面跳转和接入代码。

## What Changes

- Core 为已批准的同站 HTTPS Origin 提供一次性站点会话交接。
- Auth SDK 支持显式恢复、统一登录入口和 Site Kit 自动接入。Shop 作为首个实际使用者。
- 保留异站顶层 OIDC、本站退出、全局撤销和资源授权语义。

## Capabilities

### Modified Capabilities

- `c-end-page-namespace`

## Impact

Core Gateway、Auth SDK 的浏览器能力、Site Kit 和 Commerce Storefront。
