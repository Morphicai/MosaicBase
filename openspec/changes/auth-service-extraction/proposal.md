# Proposal

## Why

Auth 是全平台依赖的基础设施能力，现状仍与 mosaic-core 进程同部署。核心控制面和首个真实 Provider 稳定后，需要独立部署以隔离密钥、扩展容量、健康检查和发布节奏，但不能把它当作普通 L2 业务服务。

## What Changes

- 新增独立 Nest `auth-service` 应用，承载已完成的 Auth 控制面、Provider Runtime、身份目录、session 与内部 introspection。
- Gateway 新增 auth-service 的显式 public/admin/internal 路由与健康检查；L2 保持只通过内部 introspection 消费 C 端身份。
- 将 Auth DB、Redis、Secret Store、签名密钥和部署指标从 mosaic-core 的运行时依赖中分离。
- **BREAKING**：内部调用方不再把 mosaic-core 当作 C 端 token 自省宿主；统一更新仓库调用方，不增加旧地址/会话兼容层，切换与回滚保持可观测。

## Capabilities

### New Capabilities

- `auth-service-runtime`: Auth 作为独立基础设施服务的运行、健康、密钥与迁移行为。

### Modified Capabilities

- `gateway-topology`: Gateway 将 Auth public/admin/internal 入口路由到 auth-service，同时不暴露其内部端口。

## Impact

- 新应用/Dockerfile/Compose、Caddy/Gateway、server-sdk、服务鉴权、监控、部署文档和端到端验收。
