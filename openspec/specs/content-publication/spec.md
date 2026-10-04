# content-publication Specification

## Purpose
定义内容编辑者从分类与文章创建、草稿保存、授权预览到公开发布和撤下的完整行为，使公开访客只能读取明确发布的版本，后续草稿变更不会提前暴露。

## Requirements

### Requirement: 公开内容与草稿隔离

公开列表、详情、搜索 SHALL 读取已发布版本及发布位置，不暴露历史草稿。草稿的正文、SEO、URL 和分类修改 SHALL 等待发布才对访客生效。

#### Scenario: 编辑已发布内容
- **WHEN** v1 已发布，编辑者保存 v2 草稿并改变正文与 URL/分类
- **THEN** 匿名仍读取 v1，只有授权预览显示 v2；发布 v2 后公开入口和内容更新

#### Scenario: 撤下
- **WHEN** 编辑者撤下文章
- **THEN** 匿名列表/搜索不包含它，详情返回 404

### Requirement: 编辑与预览需授权

系统 SHALL 使用服务端内容权限验证编辑、预览、发布和撤下，保存失败不得使浏览器丢失编辑内容。

#### Scenario: 未授权访问
- **WHEN** 匿名或未获内容权限的主体访问编辑/预览/写操作
- **THEN** 操作被拒绝，不能读取草稿

### Requirement: 内容安全与输入反馈

服务端 SHALL 清理可执行 HTML、危险链接和属性；分类/slug/必需字段冲突 SHALL 反馈明确失败，不静默覆盖。

#### Scenario: 可执行内容
- **WHEN** 写入内容包含 script、事件处理器或 javascript 链接
- **THEN** 这些可执行部分不进入可展示正文，安全文本仍可保存
