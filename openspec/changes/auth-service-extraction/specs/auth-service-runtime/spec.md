# Spec Delta

## Purpose

将已稳定的 C 端认证模块独立部署为平台基础设施服务，隔离密钥与扩展容量，同时保持 Gateway 和 L2 的统一平台身份语义。

## ADDED Requirements

### Requirement: 独立 Auth 运行时

系统 SHALL 将 Auth 控制面、Provider Runtime、身份目录、session 和内部 introspection 部署为独立 auth-service。该服务 SHALL 拥有其 Auth 数据、Redis 状态、Secret Resolver 和健康检查，不作为普通 L2 业务服务暴露。

#### Scenario: auth-service 不可用
- **WHEN** auth-service 健康检查失败
- **THEN** Gateway/L2 对需要认证的请求 fail-closed，并提供可观测的依赖故障信号

### Requirement: 未上线环境统一切换

系统 SHALL 同步更新 Gateway、SDK 和仓库内调用方，使 C 端认证由单一 auth-service 实现提供。项目尚未上线，切换 SHALL 不增加旧端点别名、迁移开关或旧会话兼容窗口；原 mosaic-core 实现 SHALL 不再签发新的 C 端 Session。身份、凭据隔离与回滚仍需验证。

#### Scenario: 已迁移调用方
- **WHEN** L2 已配置 auth-service internal endpoint
- **THEN** token introspection 不再依赖 mosaic-core 的旧 Auth 实现
