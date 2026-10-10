## ADDED Requirements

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

