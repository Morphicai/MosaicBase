# mcp-application-approval Specification

## Purpose
让持有应用发布审批权限的操作者使用 MCP 核对并批准确切的部署候选，保留现有集成和 Portal 审批的权限、修订与运行身份约束。

## Requirements

### Requirement: 发布审批快照

MCP SHALL 为可访问的部署环境返回可核对的集成审批和应用声明候选信息。审批工具 SHALL 要求调用者提供与当前发布对应的版本标识。

#### Scenario: 发布候选已变化

- **WHEN** 调用者使用旧部署 ID、修订或指纹审批
- **THEN** 系统返回冲突，已批准路由保持有效

### Requirement: 授权后显式审批

MCP SHALL 提供显式部署集成及应用声明审批，分别复用已有的服务端权限和事务。用于读取、配置或启动部署的 OAuth scope SHALL 不自动获得审批能力。

#### Scenario: 自动化完成应用上线

- **WHEN** 获授权的调用者使用正确的候选信息，并明确提交所需 grants 和批准操作
- **THEN** 系统分别完成部署集成和 Portal 候选审批，调用者可通过既有状态回读核对生效结果

#### Scenario: 只有部署写权限

- **WHEN** 调用者缺少相应审批 scope 或已不再持有实时审批权限
- **THEN** 审批被拒绝且候选及已批准路由保持现状
