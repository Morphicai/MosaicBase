# Proposal

## Why

需要真实的内容编辑与发布闭环。HTTP 已复现公开接口读取草稿 v2；私有图片匿名可读，存储桶初始化还设置整桶公开。

## What Changes

- 公开文章只读取 publishedVersion；草稿 URL/分类元信息留在版本，发布时提交。
- 文章/版本模型补充发布元信息，更新默认种子；旧内容测试记录按明确范围清理，认证数据不回填或迁移兼容。
- 私有存储桶、显式公开/私有上传、注册媒体的公开读取与自身授权访问；统一字符串所有者 ID。
- Next 后台实现分类、文章/预览/发布/撤下、媒体选择和安全 HTML。

## Capabilities

### New Capabilities

- `content-publication`: 草稿/预览/公开版本与发布行为。
- `media-access`: 媒体上传、可见性、权限和删除影响。

### Modified Capabilities

无。现有 permission 与 Admin Session 继续承担授权。

## Impact

文章、版本、文件实体及 TypeORM 迁移；默认内容测试基线；Next Admin/Portal 读取和编辑消费者；文件/HTML安全与验收。清理仅旧文章、版本和文章操作日志，不清理账号、认证来源、分类或媒体。
