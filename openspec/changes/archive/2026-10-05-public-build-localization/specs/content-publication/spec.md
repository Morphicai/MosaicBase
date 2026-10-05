# Spec Delta

## MODIFIED Requirements

### Requirement: 公开内容与草稿隔离

公开列表、详情、搜索 SHALL 读取已发布版本及发布位置，不暴露历史草稿。草稿的正文、SEO、URL 和分类修改 SHALL 等待发布才对访客生效。公开入口 SHALL 在指定的语言范围内判定可见性：某语言译文的草稿、未发布修改或撤下状态 SHALL NOT 影响其他语言译文已发布的页面，也 SHALL NOT 通过回退到其他语言而绕过隔离。

#### Scenario: 编辑已发布内容
- **WHEN** v1 已发布，编辑者保存 v2 草稿并改变正文与 URL/分类
- **THEN** 匿名仍读取 v1，只有授权预览显示 v2；发布 v2 后公开入口和内容更新

#### Scenario: 撤下
- **WHEN** 编辑者撤下文章
- **THEN** 匿名列表/搜索不包含它，详情返回 404

#### Scenario: 单种语言的草稿不泄露
- **WHEN** zh-CN 译文已发布，而同一译文组的 en-US 译文仅有草稿
- **THEN** en-US 公开入口既不含草稿内容，也不回退展示 zh-CN 已发布译文

#### Scenario: 语言内的未发布修改
- **WHEN** 编辑者保存 en-US 译文的新版本草稿但未发布，而 zh-CN 译文在此期间已发布新版本
- **THEN** en-US 仍读取其上一个已发布版本，zh-CN 更新，两者互不影响

### Requirement: 编辑与预览需授权

系统 SHALL 使用服务端内容权限验证编辑、预览、发布和撤下，保存失败不得使浏览器丢失编辑内容。译文组内新增译文与切换所编辑的语言 SHALL 使用同一套服务端内容权限判定，不因语言而放宽。

#### Scenario: 未授权访问
- **WHEN** 匿名或未获内容权限的主体访问编辑/预览/写操作
- **THEN** 操作被拒绝，不能读取草稿

#### Scenario: 未授权访问其他语言译文
- **WHEN** 未获内容权限的主体尝试读取某译文组的 en-US 草稿或为其新增译文
- **THEN** 操作被拒绝，与访问该组中文草稿的判定一致

### Requirement: 内容安全与输入反馈

服务端 SHALL 清理可执行 HTML、危险链接和属性；分类/slug/必需字段冲突 SHALL 反馈明确失败，不静默覆盖。slug 冲突的判定 SHALL 在同一语言范围内进行，跨语言的相同 slug SHALL NOT 被报告为冲突。

#### Scenario: 可执行内容
- **WHEN** 写入内容包含 script、事件处理器或 javascript 链接
- **THEN** 这些可执行部分不进入可展示正文，安全文本仍可保存

#### Scenario: 跨语言同名 slug 不误报
- **WHEN** zh-CN 与 en-US 译文都使用 slug `hello-world` 且各自语言内无冲突
- **THEN** 两次保存都成功，不返回冲突错误
