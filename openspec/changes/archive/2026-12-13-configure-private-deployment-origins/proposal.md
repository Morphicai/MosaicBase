# Proposal

## Why

Core 需要可达的 URL 才能验证已部署应用。应用可以从 Docker 网络、私网代理或公网提供服务。使用实例专属 DNS 后缀作为部署条件，会限制可用源站和自托管环境。

## What Changes

- 允许应用在 `mosaic.app.yaml` 为每个环境声明 HTTP 或 HTTPS 源站 URL。Core 使用声明的地址读取健康、应用声明和部署身份。
- `domains` 继续用于配置供应商代理域名。仅声明 `origins` 时，Core 使用该 URL，发布流程无需为应用分配域名。
- 移除自动分配和 Target 后缀限制。已经保存的部署记录继续使用其源站快照。
- 用 Morphix dev 实际验证显式源站、旧应用的路径和版本回读。

## Capabilities

### New Capabilities

- `private-deployment-origins` 应用可自行指定任意受部署环境支持的 HTTP 或 HTTPS 源站，由 Core 回读验证。

## Impact

涉及部署声明、Core 发布编排、运行回读、Admin 和 MCP。已有 DNS 配置可供应用选用。
