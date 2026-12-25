## Why

在后台开放 Commerce 买家店铺时，管理员需要分两处维护 Page Zone 与 App 绑定，还需要手填 Gateway 目标。平台已具备目录审批和身份校验，Commerce 可以在同一个流程中复用。

## What Changes

- 在 Commerce 的 ESMApp 应用设置提供店铺开通流程，预填 `/shop`，供管理员确认路径和买家身份绑定。
- 管理员明确批准后生成 Page Zone 并保存 Commerce App 设置。
- 复用服务目录记录、Gateway 转发、现有权限和审计。

## Capabilities

### Modified Capabilities

- `commerce-app-management`: 增加买家店铺开通流程。

## Impact

涉及 Mosaic Admin、Commerce 管理页和 App 设置校验。现有服务声明及支付、履约接口继续使用原通路。
