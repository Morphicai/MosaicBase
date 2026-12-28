# Proposal

## Why

Portal 已能用不同域名承载同一页面入口，导航仍按当前域解释手填路径。需要让同一业务链接随发布配置变化，且保住当前入口、登录和交易边界。

## What Changes

- P0 在现有域名版本中选择全入口首选挂载，增加公开地址解析、菜单显式绑定、共享品牌回主站与冲突验证。
- P1 按独立站点身份授权接入 C 端登录中心，以普通应用验证会话隔离。
- P2 在通过 P1 的站点按业务授权开放 Shop 买家交易。P3 仅在管理员有历史迁移需求时启用。

## Capabilities

### Modified Capabilities

- `c-end-page-namespace` 增加明确选择的跨入口导航、登录与授权边界。

## Impact

Core、Admin、Portal、Site Kit、服务 SDK 和参考应用。现有绝对链接、字面相对地址和旧书签保留原行为。阶段按独立验收条件发布。
