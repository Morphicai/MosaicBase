# Design

## Context

核心控制面与至少一个真实 Provider 完成前，独立进程只会增加编排风险。此变更只在前置能力稳定后执行。

## Goals / Non-Goals

**Goals:** 独立部署 Auth、隔离密钥、提供健康检查与完整调用方切换。当前尚未上线，不建立旧端点/会话兼容窗口。

**Non-Goals:** 不重做 Provider contract、不改变管理员 Auth、不让 L2 直连外部 IdP。

## Decisions

### 先逻辑隔离，再物理拆分

auth-service 使用已稳定的 contract 和 DB ownership；Gateway 显式转发 public/admin/internal 路由，L2 通过 server-sdk 配置切换内部 introspection 地址。

### Auth 是基础设施而非 L2

生产端口不公网暴露，健康/指标/告警纳入核心依赖治理。多副本与 Redis/DB/Secret Store 可用性是拆分验收的一部分。

## Risks / Trade-offs

- [认证中心可用性成为依赖] → 高可用部署、短超时、明确 fail-closed、演练故障。
- [双路径漂移] → 单一路径与契约测试，同步更新仓库调用方并移除原签发入口。

## Migration Plan

验证新服务独立启动 → 统一切换 Gateway/SDK/L2 配置 → 验证浏览器与内部调用 → 移除原签发实现 → 演练回滚。开发测试基线可按明确模块范围重建，不设计旧会话窗口或并行接口。
