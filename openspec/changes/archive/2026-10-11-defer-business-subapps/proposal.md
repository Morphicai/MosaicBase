# Proposal

## Why

合伙人、营销和订单业务尚未完整闭环，却随默认安装登记并出现在后台。按产品决定暂时撤下，后续逐个完善和验收后再开放。

## What Changes

- 默认 Builtin_Subapp 清单为空，停止自动登记及 Setup 对这三个业务的接入。
- 升级删除三条服务登记及其 manifest 历史，后台菜单、服务目录和 Gateway 入口随之撤下。
- 保留业务源码、业务数据、已有角色授权与通用动态接入能力；文档标明“敬请期待”，后台不增加占位入口。
- 清理 SQL 默认登记和新后台针对这三项的默认菜单文案，调整验收和端口检查。

## Capabilities

### Modified Capabilities

- `seed-governance`: 延期业务不进入默认安装或当前服务目录。
- `partner-service`: 动态接入以业务验收与显式登记为前提，延期期间不开放。
- `marketing-service-runtime`: 服务目录接入以业务验收与显式登记为前提，延期期间不开放。

## Impact

Core 默认服务配置、版本迁移、当前 SQL 引导、后台菜单文案及测试/文档。只移除平台接入记录，业务表和授权保持完整。
