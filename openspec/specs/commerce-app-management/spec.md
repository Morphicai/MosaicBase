# commerce-app-management Specification

## Purpose

让具备权限的运营与管理员在一个 Commerce 后台管理多个 Mosaic App。各 App 独立配置店铺、买家范围、授权、语言及币种，并维持端到端的交易数据隔离。

## Requirements

### Requirement: 管理员在运行时为 Mosaic App 开通 Commerce

Commerce SHALL 允许平台授权的管理员为已登记且可用的 Mosaic App 开通、暂停和恢复新交易。配置 SHALL 包括稳定的 App 标识、已核验的 Realm 与店铺入口、运营及业务服务授权、默认语言及可售币种。配置变更 SHALL 运行时生效并留痕。

#### Scenario: 开通第二个 App
- **WHEN** 授权管理员给第二个已登记 App 绑定已核验的店铺入口和权限，包括多个 App 共用同一个入口
- **THEN** 买家 SHALL 在无需重启的情况下通过店铺入口选择该 App 并访问其商品，后台只向有权的管理员显示该 App

#### Scenario: 入口冲突或权限不足
- **WHEN** 操作者没有 Commerce 配置权限，或试图绑定未经网关核验的入口
- **THEN** 系统 SHALL 拒绝请求且不改变已有映射与授权

### Requirement: App 授权和隔离覆盖所有交易入口

Commerce SHALL 依据已登记的店铺映射、买家会话、管理权限和业务服务授权核对 App。商品、价格、支付连接、订单、订阅、退款及履约游标 SHALL 各自按 App 隔离。

#### Scenario: 两个 App 独立经营同编码商品
- **WHEN** 两个 App 使用相同商品编码且一个 App 修改价格、语言或渠道
- **THEN** 另一个 App 的商品、报价及订单 SHALL 保持原值，跨 App 资源访问与游标重放 SHALL 被拒绝

#### Scenario: 暂停新交易时保留售后
- **WHEN** 管理员暂停某个 App 的 Commerce
- **THEN** 该 App SHALL 停止新报价、建单及启动新付款，已付款原单仍可由授权方核对、退款和对账
