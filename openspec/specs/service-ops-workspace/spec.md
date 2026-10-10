# service-ops-workspace Specification

## Purpose
TBD - created by archiving change public-build-service-ops-parity. Update Purpose after archive.

## Requirements

### Requirement: 新后台服务治理工作区

系统 SHALL 提供真实服务发现/登记/更新/下线、状态探测、manifest 批准拒绝、安装重试、Gateway 回滚和事件查看。内置服务 SHALL 受保护。

#### Scenario: 服务登记
- **WHEN** 管理员登记可运行的子服务
- **THEN** 目录与探测显示真实状态，声明/安装分别报告结果

#### Scenario: 权限拒绝
- **WHEN** 只读用户请求治理写操作
- **THEN** API 拒绝且界面不显示可执行写入口

#### Scenario: 声明故障
- **WHEN** 健康探测成功但 manifest 拉取失败
- **THEN** 显示健康与声明失败两个不同状态，不伪装为服务宕机
