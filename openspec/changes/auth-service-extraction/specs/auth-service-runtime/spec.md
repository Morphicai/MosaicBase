# Spec Delta

## Purpose

将已稳定的 C 端认证模块独立部署为平台基础设施服务，隔离密钥与扩展容量，同时保持 Gateway 和 L2 的统一平台身份语义。

## ADDED Requirements

### Requirement: 独立 Auth 运行时

系统 SHALL 将 Auth 控制面、Provider Runtime、身份目录、session 和内部 introspection 部署为独立 auth-service。该服务 SHALL 拥有其 Auth 数据、Redis 状态、Secret Resolver 和健康检查，不作为普通 L2 业务服务暴露。

#### Scenario: auth-service 不可用
- **WHEN** auth-service 健康检查失败
- **THEN** Gateway/L2 对需要认证的请求 fail-closed，并提供可观测的依赖故障信号

### Requirement: 兼容迁移

系统 SHALL 在切换期间保持旧 optimus-api Auth 路径的受控兼容，并允许调用方逐步切换到 auth-service；切换完成后旧路径不得继续签发新的 C 端 session。

#### Scenario: 已迁移调用方
- **WHEN** L2 已配置 auth-service internal endpoint
- **THEN** token introspection 不再依赖 optimus-api 的旧 Auth 实现
