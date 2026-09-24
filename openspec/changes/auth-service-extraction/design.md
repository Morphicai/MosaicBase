# Design

## Context

核心控制面与至少一个真实 Provider 完成前，独立进程只会增加编排风险。此变更只在前置能力稳定后执行。

## Goals / Non-Goals

**Goals:** 独立部署 Auth、隔离密钥、提供健康检查与渐进切换。

**Non-Goals:** 不重做 Provider contract、不改变管理员 Auth、不让 L2 直连外部 IdP。

## Decisions

### 先逻辑隔离，再物理拆分

auth-service 使用已稳定的 contract 和 DB ownership；Gateway 显式转发 public/admin/internal 路由，L2 通过 server-sdk 配置切换内部 introspection 地址。

### Auth 是基础设施而非 L2

生产端口不公网暴露，健康/指标/告警纳入核心依赖治理。多副本与 Redis/DB/Secret Store 可用性是拆分验收的一部分。

## Risks / Trade-offs

- [认证中心可用性成为依赖] → 高可用部署、短超时、明确 fail-closed、演练故障。
- [双路径漂移] → 有限迁移窗口、契约测试与旧路径只读/不再签发。

## Migration Plan

新服务 shadow 验证 → Gateway 小流量路由 → L2 逐个切换 → 全量 E2E → 停止旧 session 签发 → 删除兼容路径。
