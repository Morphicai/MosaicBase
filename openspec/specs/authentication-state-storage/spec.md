# authentication-state-storage Specification

## Purpose
规定认证短期状态的持久化、一次性消费、限流及故障边界，使单实例默认安装不需要独立Redis服务，同时在部署者选择共享状态后端时维持相同的认证规则和可验证的安全行为。

## Requirements

### Requirement: 认证状态后端独立配置
系统 SHALL 默认使用数据库保存认证状态，普通缓存默认使用内存；部署者 SHALL 能独立显式选择Redis。认证状态 SHALL 不使用可淘汰的普通内存缓存，未知配置或后端故障 SHALL 明确失败，不静默更换后端。

#### Scenario: 默认无Redis
- **WHEN** 单Core生产部署未配置Redis或认证状态后端
- **THEN** 实际使用持久数据库，Setup和认证请求可正常执行，无Redis连接尝试

#### Scenario: 显式后端故障
- **WHEN** 选定数据库或Redis不可用
- **THEN** 依赖认证状态的请求失败，错误与日志不包含凭据或状态payload

### Requirement: 原子消费与限流
同一未过期票据 SHALL 最多被成功消费一次；条件写入 SHALL 不覆盖未过期的已有状态；并发限流计数 SHALL 不丢失，窗口到期 SHALL 基于首次计数，认证状态 SHALL 不被容量淘汰。

#### Scenario: 并发消费与条件创建
- **WHEN** 多个连接并发创建或消费同一票据
- **THEN** 条件创建和消费各只有一个成功者，其他请求不能读取已消费票据

#### Scenario: 并发计数与过期
- **WHEN** 并发递增同一限流桶并持续请求
- **THEN** 所有成功递增被准确计数，后续递增不延长原有窗口，过期后重新计数

### Requirement: 到期与持久化
过期状态 SHALL 不可读或消费，清理 SHALL 只删除已到期记录。数据库模式 SHALL 在正常应用重启后保留未到期状态、已消费事实和限流计数。

#### Scenario: 重启与清理
- **WHEN** 写入票据和计数后重启同一持久实例并执行清理
- **THEN** 未过期票据和计数保留，已消费票据仍不可消费，清理不删除新写入或未到期状态
