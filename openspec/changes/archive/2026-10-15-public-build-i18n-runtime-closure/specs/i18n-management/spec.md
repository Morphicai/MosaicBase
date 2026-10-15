# Spec Delta

## ADDED Requirements

### Requirement: 人工维护失败可恢复
管理工作区 SHALL 在请求失败/超时后显示错误、保留输入并支持重试。提交期间 SHALL 阻止重复写、继续编辑或关闭导入造成状态丢失；导入文件读取失败或超限 SHALL 明确反馈，允许重新选择。

#### Scenario: 写请求失败
- **WHEN** 编辑词条或导入时网络失败
- **THEN** 输入保留、忙碌解除，同一操作可重试且成功回读

#### Scenario: 写请求进行中
- **WHEN** 保存尚未结束
- **THEN** 不发送第二次同类写入，编辑输入不可变化

### Requirement: 空白译文的缺失语义一致
仅空白的目标译文 SHALL 视为缺失，可在缺译文查询和只补缺工具中处理；只有非空源文 SHALL 参与该查询。

#### Scenario: 空白目标
- **WHEN** 导入词条的目标译文仅含空白但中文源文有效
- **THEN** 缺译文查询包含该词条，只补缺写入可填入实际译文

## REMOVED Requirements

### Requirement: AI 补全缺失语言
**Reason**: 用户明确延期至Agent基础就绪后，当前板块只收口人工管理、公开API和SDK消费。
**Migration**: 保留人工编辑和只补缺的写入工具契约；后续翻译Agent独立立项，不将底层工具端点算成已完成AI翻译。
