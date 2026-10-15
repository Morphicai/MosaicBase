# i18n-management Specification

## Purpose

为平台人工管理多语言namespace/key、译文、缺失提示和事务导入导出提供统一契约，保证键唯一性、读写权限和失败恢复；公开消费使用独立API与SDK，翻译Agent按后续范围实施。

## Requirements

### Requirement: 键值管理

系统 SHALL 提供 namespace+key 维度的多语言键值管理（增删改查、分页、关键字过滤），
(namespace, key) 唯一，translations 为 locale→文本的 json。

#### Scenario: 建键
- **WHEN** 管理员在 namespace `portal` 下创建 key `hero.title` 并填 zh-CN 文案
- **THEN** 列表出现该键，(portal, hero.title) 重复创建被拒

#### Scenario: 权限控制
- **WHEN** 未持有 platform:i18n:read 权限码的用户调用管理接口
- **THEN** 被拒绝

### Requirement: 人工词条工作区

系统 SHALL 支持命名空间、词条搜索分页、跨语言编辑、缺译文提示和读写权限。可编辑语言 SHALL 包含站点启用语言及命名空间已出现语言。

#### Scenario: 新增语言
- **WHEN** 管理员保存 ja-JP 译文并翻页
- **THEN** 刷新后文案不丢失，该语言保持可编辑

#### Scenario: 只读访问
- **WHEN** 用户只有读取权限
- **THEN** 可以查看，写入口隐藏且写 API 返回 403

### Requirement: 可回导的事务导入

系统 SHALL 使用相同 JSON 文件导出和导入全部译文与备注。整批 SHALL 先校验再事务写入；merge 只补缺，replace 替换文件中同名键，不删除未列出的键。

#### Scenario: 覆盖落库
- **WHEN** 覆盖导入已有键
- **THEN** 新请求回读新值，而非只返回更新计数

#### Scenario: 清空回导
- **WHEN** 导出、删除 namespace 所有词条再回导
- **THEN** 语言及备注全部恢复

#### Scenario: 非法批次
- **WHEN** 导入后部条目非法
- **THEN** 整批拒绝且前部条目没有被写入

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
