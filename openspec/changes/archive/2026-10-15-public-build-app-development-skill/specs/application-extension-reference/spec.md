# Spec Delta

## ADDED Requirements

### Requirement: Agent应用开发流程可复现
仓库 SHALL 提供指向当前平台契约与可运行参考的应用开发Skill。生成新应用 SHALL 使用独立名称/配置，只写新目标，不复制秘密、业务数据或依赖缓存，不自动修改线上服务。流程 SHALL 以生成应用的实际接入、发布/权限及重启数据验证，不以文档存在作为完成证据。

#### Scenario: 创建新应用
- **WHEN** Agent按Skill向不存在的workspace目录创建应用
- **THEN** 新应用有独立包/标识/数据配置，可经现有合同接入，参考源和平台核心保持不变

#### Scenario: 已有目标或无效标识
- **WHEN** 目标已存在或应用key/scope不符合约束
- **THEN** 生成失败且不覆盖已有文件，不发起平台登记
