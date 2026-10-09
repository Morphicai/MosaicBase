# Design：M1 分类管理

## Context

Core 已提供 `POST/GET/PUT/DELETE /category`、`GET /category/built-in/list`、`GET /category/:id/config`、`POST /category/:id/validate-article`。分类实体含 `name`、`code`、`description`、`config`（含 maxCoverImages、maxVersions）、`isBuiltIn`、`sortWeight`、`parentId`。mosaic-admin demo 只有静态展示页，不读不捏存真。文章编辑器在 M2/M3 接起后需要"分类能挡表单"——分类页单独可阙，不需要等编辑器真做。

## Goals / Non-Goals

- Goals: 新后台 `/categories` 完整真实闭环（CRUD + 删除处置 + 权限）；旧后台同数据不惊。
- Non-Goals: 分类导航到文章页的钻取、按分类批级文章、跨语言分类别名（当前模型没有分类的多语言，只有文章有）。

## Decisions

1. 数据流走 mosaic-admin BFF 现有 `core()` 助手，category 路径默认带 token；`platform:content:write` 校验接在 POST/PUT/DELETE 前，服务端兜底。
2. 删除处置 modal 提供两选一选项：「移动到分类 [选择器]」或「先清空所有文章」。清空本身是危险操作，要求输入分类 code 才能确认。
3. 内置分类（isBuiltIn=true）不能删、不能改 code；表单在这些字段上为只读提示。
4. 封面/版本上限字段与分类 entity 中 config JSON 保持一致（同一地 weather），避免在前端代替代。
5. 文章数不手动增量，由后端统计查询返回；分类表 render 不重读。

## Risks / Trade-offs

父分类改变后需同步更新 `parentId` 不发生循环——Validation 由 service 解。旧后台分类页中的 "config" 字段是 textarea JSON，新后台改为表单数字字段，保持同一数据模型。
