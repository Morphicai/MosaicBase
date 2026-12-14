# Spec Delta

## MODIFIED Requirements

### Requirement: 首版不提供破坏性或任意代理能力
MCP SHALL NOT 注册秘密读取、凭据值输入、日志读取和任意供应商代理工具，也 SHALL NOT 注册建仓、push、创建 PR、push-to-deploy 或自动批准 Portal 路由的工具。连接与 Target 的首次接入、probe 和 enable 通过独立 setup 路径完成；已接入连接的 probe、停用、恢复、重新授权和归档，以及托管仓库与拉取授权的解绑与撤销，仅通过 `deploy_manage_repository_connection` 和 `deploy_manage_repository` 完成。部署生命周期工具 SHALL 保持原有语义，不吸收管理动作。

#### Scenario: 调用未开放能力

- **WHEN** 客户端尝试未注册的秘密读取、凭据值输入或任意供应商代理工具
- **THEN** 返回 `MCP_TOOL_NOT_FOUND` 或 schema 输入拒绝，且不转发到管理 API 或供应商

#### Scenario: 管理动作不进入生命周期工具

- **WHEN** 客户端通过 `deploy_*` 生命周期工具传入停用、解绑或撤销意图
- **THEN** schema 拒绝该输入，连接、仓库和授权保持不变

#### Scenario: 新 setup 能力保留既有生命周期

- **WHEN** 独立 setup 创建 READY 连接或 active Target
- **THEN** 可由获授权的应用生命周期工具复用；setup 不触发部署、不审批集成、不修改服务目录 grants
