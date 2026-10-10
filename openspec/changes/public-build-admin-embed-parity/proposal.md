# Proposal

## Why

服务登记后新后台没有动态菜单和真实嵌入宿主，不能使用已有微服务管理页。

## What Changes

- 复用服务目录树，按统一 permission matches 过滤菜单；直达路由独立门控。
- 浏览器加载同源 /admin/{scope}/，不暴露子服务内部地址。

## Capabilities

### Modified Capabilities

- `admin-embed-protocol`: 上述业务闭环。

## Impact

mosaic-admin 宿主、Gateway Admin Plane、admin-embed 和子应用。
