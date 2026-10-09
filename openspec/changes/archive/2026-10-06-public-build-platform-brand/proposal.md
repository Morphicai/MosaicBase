# Proposal

## Why

对外名称已确定为 Mosaic Base，但官网仍使用旧的临时 Logo，默认站点与安装示例叫 Morphix，静态页还会追加 CMS。品牌需先完成并验证，再进入新后台。

## What Changes

- 显示名统一为 Mosaic Base，紧凑写法为 MorphixPlatform；删除名称待定标记和 CMS 名称委托。
- 使用现有 Morphix 设计系统资产，新增 Mosaic Base 横向字标与浏览器资产；统一官网、登录与旧后台的过渡品牌资产。
- 用独立的无框架品牌包共享名称和图形定义，默认站点配置与前端引用同一来源。
- 网站的名称、Logo、浏览器图标与 manifest 尊重部署者的站点配置。
- 同步默认安装内容、当前文档和任务状态；保留内部包名与协议标识。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `platform-design-language`: 固定默认产品名称、Logo 资产与部署者品牌覆盖规则。

## Impact

`packages/brand`、`site-contract`、`optimus-next`、`optimus-api` 的安装默认值与示例、`optimus-ui` 的过渡品牌资产、公开文档。无数据库结构变更，不修改已保存站点配置。
