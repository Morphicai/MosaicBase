# media-access Specification

## Purpose
定义 CMS 媒体对象及元数据的上传、展示、可见性和授权边界，让公开文章图片可读取，私有文件与备份不会因匿名代理或存储桶策略而被暴露。

## Requirements

### Requirement: 媒体有明确可见性

媒体上传 SHALL 默认私有，明确允许的公开上传须有授权。匿名读取 SHALL 仅允许已登记且为 public 的对象，不接受任意存储 key 作为授权。

#### Scenario: 私有图片
- **WHEN** 匿名请求私有图片或备份 key
- **THEN** 请求被拒绝，拥有者经授权可读取自己的媒体

#### Scenario: 公开图片
- **WHEN** 有权限的编辑者明确上传 public 图片并引用到公开文章
- **THEN** 匿名可读取对应已登记图片

### Requirement: 存储和上传校验

存储桶 SHALL 保持私有。服务端 SHALL 验证上传类型/大小并拒绝可执行图片/文档被作为普通图片展示。

#### Scenario: 非法上传
- **WHEN** 上传超过限制、伪造图片类型或包含可执行 SVG/HTML
- **THEN** 上传被拒绝，不创建可公开的文件记录

### Requirement: 删除需感知引用

删除媒体 SHALL 检查仍被内容版本引用的对象，遇到引用返回冲突和可理解提示。

#### Scenario: 被文章引用
- **WHEN** 删除已在文章正文或封面引用的媒体
- **THEN** 操作被拒绝，既有内容不因静默删除损坏
