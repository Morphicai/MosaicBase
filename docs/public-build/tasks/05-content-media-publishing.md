# T05：内容与媒体发布

> 本文只定义该项的要求与验收标准，不包含实施步骤。所属版本与整体要求见 [首个 Public Build 需求](../../PUBLIC_BUILD_REQUIREMENTS.md)。

## 1. 需求目标

编辑者能创建分类和文章、上传图片、保存草稿、授权预览、发布及撤下，公开 API 与当前前台展示遵循发布状态。

- 覆盖需求：PB-03、PB-04、PB-05 的公开读取、PB-11 的内容处理、PB-15。
- 验收场景：A-02、A-03、A-06 的内容部分、A-09 的内容部分。
- OpenSpec：`public-build-content-media-publishing`，执行与归档入口见总进度表。

## 2. 依赖与启动条件

[T04 后台入口与权限工作台](04-admin-workspace.md)

依赖表示满足本项验收所需的前置要求；前置条件未满足时，不宣称本项要求已满足。

## 3. 验收标准

1. 创建文章、上传封面、预览、发布后，匿名可从真实 API 和前台看到正确正文与图片。
2. v1 发布 → v2 草稿 → 匿名仍见 v1 → 发布 v2 → 撤下，结果与总需求 A-03 一致。
3. 匿名不能访问草稿/未发布版本，编辑者不能越权操作其他管理能力。
4. 上传失败、保存失败和媒体删除影响有可用反馈；内容不会执行未允许的脚本。私有文件与备份不能通过匿名代理读取，公开文章图片可以匿名读取。

## 4. 不包含

不新增任意拖拽搭建、实时协作、复杂审批或全功能版本恢复；网站 SSR/SEO 在 T06，多语言译文在 T07。

## 5. 现有实现与说明

- [文章模型](../../../packages/optimus-api/src/system/article/entities/article.entity.ts)。
- [版本模型](../../../packages/optimus-api/src/system/article-version/entities/article-version.entity.ts)。
- [公开文章接口](../../../packages/optimus-api/src/system/article/public-article.controller.ts)。
- [当前 mosaic-admin 编辑器](../../../packages/mosaic-admin/src/components/article-editor-form.tsx)和[后台实现与验证清单](../ADMIN_FUNCTION_VERIFICATION.md)。旧v1的Quill/MinIO记录不替代当前组合复验。
