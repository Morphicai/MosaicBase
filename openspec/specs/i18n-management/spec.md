# i18n-management Specification

## Purpose

为平台管理多语言 namespace/key、翻译值与 AI 补全提供统一契约，保证键的唯一性、权限和批量处理边界，避免形成多个独立翻译维护入口。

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

### Requirement: AI 补全缺失语言

系统 SHALL 提供批量 AI 补全：对指定 namespace 中缺失目标 locale 的键翻译并写回，
只填缺失项、不覆盖已有译文，单次处理上限 50 键。

#### Scenario: 补全
- **WHEN** namespace 有 3 个仅含 zh-CN 的键，请求补全 en-US 与 ja-JP
- **THEN** 3 个键的 en-US/ja-JP 出现译文，zh-CN 原文不变

#### Scenario: 不覆盖人工译文
- **WHEN** 某键已有人工填写的 en-US
- **THEN** 补全后该 en-US 保持原值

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
