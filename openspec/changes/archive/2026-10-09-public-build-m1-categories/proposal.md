# Proposal：M1 分类管理

## Why

文章编辑器尚未接入，只是演示占位；下一步是让它真正能创建分类并约束文章编辑行为（封面上限、版本上限、内置分类不可删）。分类树已存在数据结构（parentId、isBuiltIn、config JSON），Core 侧 CRUD 端点已就赓；新后台只有演示页占位，未接真实 API。

## What Changes

- 新建 mosaic-admin 的真实 `/categories` 页：树形分级（父子关系、内置徽标）、新建/编辑/删除、文章数统计。
- 顶部右侧含「新建分类」、表格列：分类名称、标识（code）、文章数、封面上限、版本上限、内置、树形缩进。
- 删除含文章的分类时，在弹层中要求选择处置方式（移动到目标分类或先清空）——无提示破坏不落地。
- 权限码沿用 `platform:content:read/write`，前端菜单简显、服务端守卫把关。

## Capabilities

### New Capabilities

- `category-management`: 树形创建、重命名、配置（封面/版本上限）、删除处置选择、内置分类不可删。

### Modified Capabilities

无。

## Impact

mosaic-admin `/categories` 路由与相关 List/Form 组件；不加数据库结构，不修改分类有关端的 API 辐照格式。
