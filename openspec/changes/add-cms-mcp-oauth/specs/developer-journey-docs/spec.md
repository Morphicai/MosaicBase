# Spec Delta

## MODIFIED Requirements

### Requirement: 开发者旅程文档
SHALL 创建 docs/DEVELOPER_JOURNEY.md 作为导航层，按场景串联评估→集成→扩展→部署的完整路径，每个场景指向对应的详细文档。SHALL 登记进 docs/README.md 索引。SHALL 增加"Scene 5：通过 MCP 管理 CMS"，教开发者如何配置 agent 通过 OAuth 授权 + MCP 工具管理站点内容。该场景 SHALL 指向 mosaic-cms skill 和 MCP 集成指南。

#### Scenario: 旅程文档链接正确
- **WHEN** 开发者点击 docs/DEVELOPER_JOURNEY.md 中的链接
- **THEN** 每个链接指向正确的详细文档，无死链

#### Scenario: 开发者了解 MCP 管理方式
- **WHEN** 开发者阅读 docs/DEVELOPER_JOURNEY.md 的 Scene 5
- **THEN** 了解如何配置 agent 通过 OAuth + MCP 管理 CMS（指向 mosaic-cms skill 和 SDK.md 的 MCP 集成章节）

#### Scenario: Scene 5 与现有场景串联
- **WHEN** 开发者完成 Scene 1-4（评估→集成→扩展→部署）
- **THEN** Scene 5 提供"通过 agent 管理"的进阶路径
