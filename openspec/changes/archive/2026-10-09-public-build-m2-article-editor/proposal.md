# Proposal：M2 文章编辑器

## Why

分类管理 M1 之后就位后需要文章编辑器：创建/编辑文章，受分类配置约束（封面上限/版本上限/命名）、语言 Tabs、译文组关联、封面（M3 媒体的先行调用）、保存草稿、离开未保存拦截。Quill 已否，采用 Tiptap（React 19 / Next 16 兼容、受控 schema、可序列化、避免任意 HTML 粘贴）。

## What Changes

- 新建 mosaic-admin `/articles/editor/:id` 与 `/articles/editor/new`，路由与 BFF 一并接入。
- 编辑器用 Tiptap 全力打造：受控 schema（标题/段落/有序+无序列表/加粗/斜体/链接/图片/分隔线）、并列预览、粘贴白名单清洗、图片节点插入媒体选择器（M3）。
- 表单含所有发布字段：标题、slug、summary、content、coverImages（受分类配置约束）、categoryId、seoTitle/seoDescription/seoKeywords、sortWeight、scheduledAt、language、translationGroup（选择或创建分组），与 create/update DTO 映射一致。
- 「语言 Tabs」复用同组其他语言文章的状态（已发布翻译、缺译文、当前编辑）；「译文组」由下拉+新建两选一，不自造格式。
- 保存草稿自动 + 手动、离开拦截（beforeunload + 路由拦截）、保存失败不清输入。
- 权限：`platform:content:read` 进入、`platform:content:write` 发布与保存。

## Capabilities

### New Capabilities

- `article-editing`: 受 schema 的富文本编辑、按分类约束的表单、多语言/译文组管理、草稿与保存请求完整性。

### Modified Capabilities

- `admin-browser-session`: 编辑器的路由守卫复用现有不变。

## Impact

mosaic-admin 编辑器路由、Tiptap 与媒体选择器接入、分类配置在表单上的运行时行为；不改数据模型。
