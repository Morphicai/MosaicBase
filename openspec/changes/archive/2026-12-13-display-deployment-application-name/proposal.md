# Proposal

## Why

部署管理页将应用标识展示为标题。Mosaic Base 营销应用需要在部署管理页显示产品名，并沿用已登记的标识。

## What Changes

- 部署声明支持可选的 `displayName`。
- Admin 和 MCP 返回面向用户的名称及稳定应用标识。

## Capabilities

### Modified Capabilities

- `deployment-admin-workspace`：部署应用的展示名称与标识分别读取。

## Impact

涉及部署声明解析、Admin 部署界面、MCP 应用摘要以及 Mosaic Base 营销仓库。
