# Proposal

## Why

域名挂载已经能把同一页面入口发布到主域子路径和独立域。隔离 HTTP 联验发现，深层挂载回写站内重定向时可能重复前缀，生成的地址也可能命中另一条已发布挂载。Blog 和 Shop 各自拼接链接，Shop 首屏还依赖写死的资源前缀。

## What Changes

- 用共享路径转换规则生成应用的公开链接、资源地址和站内重定向。
- Gateway 按本次请求选择的挂载反算页面地址，回写前确认候选地址仍到达相同入口和上游路径。
- 让 Blog 和 Shop 复用路径转换规则，按当前挂载渲染 Shop 构建产物中的资源入口。
- 沿用已有公开别名与业务批准的认证、查单和支付地址。

## Capabilities

### New Capabilities

### Modified Capabilities

- `c-end-page-namespace` — 细化站内重定向的往返校验以及服务端和浏览器的公开路径生成。

## Impact

影响 Core Gateway、公共路径工具、Site Kit、Blog 及 Shop 首屏与浏览器路径。既有域名配置继续通过原版本和入口契约生效。
