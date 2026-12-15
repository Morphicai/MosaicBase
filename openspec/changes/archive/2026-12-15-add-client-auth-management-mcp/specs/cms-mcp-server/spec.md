# CMS MCP Server Spec Delta

## ADDED Requirements

### Requirement: 认证配置工具复用控制面授权
C 端认证配置工具 SHALL 通过现有 MCP transport 执行。读取和写入 SHALL 按独立 scope 发现及调用。每次调用 SHALL 核对当前超级管理员资格并使用 Admin 共用服务，审计 SHALL 记录目标、操作者、OAuth 客户端和结果。

#### Scenario: Scope 或超级管理员资格缺失
- **WHEN** 调用方缺少所需 scope，或其管理员资格已被撤销
- **THEN** 拒绝认证配置调用，返回可区分的权限结果，目标配置保持原状态

#### Scenario: 安全回读和审计
- **WHEN** MCP 工具处理 Supabase 公共 Key 并登记来源
- **THEN** 返回安全的来源标识和配置状态，日志和错误只包含允许公开的字段
