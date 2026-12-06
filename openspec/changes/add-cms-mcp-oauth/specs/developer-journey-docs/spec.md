# Spec Delta

## MODIFIED Requirements

### Requirement: 开发者旅程文档
SHALL 维护 docs/DEVELOPER_JOURNEY.md 作为评估→集成→扩展→部署的导航层并登记到 docs/README.md。SHALL 增加 Scene 5，指导开发者配置公开 issuer/MCP resource、完成浏览器 OAuth + consent，并通过 MCP 管理内容，同时链接 Skill 和 SDK 集成指南。

#### Scenario: 旅程文档链接正确
- **WHEN** 开发者点击 docs/DEVELOPER_JOURNEY.md 中的链接
- **THEN** 每个链接指向有效详细文档，无死链或旧路径占位

#### Scenario: 开发者完成标准 MCP 接入
- **WHEN** 开发者阅读 Scene 5 和 SDK.md 的 MCP 章节
- **THEN** 能配置固定公开身份、通过浏览器授权并让标准 MCP client 完成 initialize、tools/list 和 tools/call

#### Scenario: 文档明确密码与 consent 边界
- **WHEN** 开发者按文档配置 Pi 或 Claude Code
- **THEN** 文档不要求把管理员密码写入 Agent 配置，并说明 consent、scope、refresh 和撤销行为

#### Scenario: Scene 5 与现有场景串联
- **WHEN** 开发者完成 Scene 1-4（评估→集成→扩展→部署）
- **THEN** Scene 5 提供“通过 Agent 管理”的进阶路径，复用现有部署和 SDK 文档而不另建平行指南
