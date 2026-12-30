## Why

同一页面应用可以从主站路径迁移到独立域名。当前全站解析依赖主站公开目录，导致仅映射域应用无法通过稳定逻辑路径寻址，业务还要自行拼接域名与前缀。

## What Changes

- 以每个 Page Zone 的路径契约寻址，分离主域分发、全站可寻址性和菜单展示。
- 允许管理员为仅映射域应用明确批准唯一完整首选挂载。未批准的入口保持隔离。
- 在 Shell 提供统一导航、默认链接组件和 SSR 批处理，保留原生链接与交易回调语义。

## Capabilities

### New Capabilities

- 无。

### Modified Capabilities

- `c-end-page-namespace` 支持独立域名入口全站寻址与安全回退。
- `shell-sdk-composition` 提供跨应用和当前应用导航契约。

## Impact

涉及 Core、管理端、Shell、site-kit 和内置页面。沿用注册表、域版本及 Gateway。无数据迁移，无自动重定向或自动授权。
