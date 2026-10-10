# Proposal

## Why

服务登记后，新后台缺少按入口权限生成的应用菜单和实际嵌入宿主，已有微服务管理页无法在新基座内使用。需要补齐真实页面及后端访问、短期身份交接和第三方隔离，才能让服务治理形成可操作的业务闭环。

## What Changes

- 复用服务目录树，按统一 permission matches 过滤菜单；直达路由独立门控。
- 浏览器加载同源 /admin/{scope}/，不暴露子服务内部地址。

## Capabilities

### Modified Capabilities

- `admin-embed-protocol`: 上述业务闭环。

## Impact

mosaic-admin 宿主、Gateway Admin Plane、admin-embed 和子应用。
