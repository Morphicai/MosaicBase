# Proposal

## Why

现有履约后台通过 iframe 嵌入 Mosaic Admin。运营需要保留统一导航，同时让履约应用独立发布右侧工作区，并接入宿主弹层。

## What Changes

- 服务入口支持经审核配置 iframe 或 ESMApp。同一入口保留菜单、权限及深链接。
- 以 Commerce 订单详情的履约区块及重试操作验证 ESMApp 服务端片段和同页交互。提供可复用的宿主接入契约。
- 支持显式切回已配置的 iframe，并验证原履约记录及业务操作。

## Capabilities

### New Capabilities

- `admin-subapp-mount` — 后台子应用入口、路由、渲染方式及生命周期。

## Impact

涉及 Mosaic Admin、服务目录声明、Admin Gateway 与现有履约应用的界面入口。沿用履约数据、业务 API 和权限模型。

## Commerce 接入调整

为 Commerce 保留独立后台路径。通过 ESMApp 契约统一内部导航，并复用现有管理网关来减少重复的请求路由配置。
