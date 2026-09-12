# order-product-catalog Specification

## Purpose
TBD - created by archiving change product-catalog-purchase-loop. Update Purpose after archive.
## Requirements
### Requirement: 商品目录是运行时事实来源
order-service SHALL 使用 `op_biz_product` 作为商品代码、名称、价格、状态、版本和履约配置的运行时事实来源，不得使用前端或 TypeScript 常量决定可售商品和价格。

#### Scenario: 公开商品列表只返回上架商品
- **WHEN** C 端请求商品列表
- **THEN** 系统 SHALL 只返回状态为 active 的商品，并返回服务端价格与商品代码

#### Scenario: 下架商品不再出现在可售列表
- **WHEN** 管理员将商品状态改为 inactive
- **THEN** 新的公开商品列表 SHALL 不再返回该商品，历史订单不受影响

#### Scenario: 商品代码不可被修改
- **WHEN** 管理员编辑已存在商品
- **THEN** 系统 SHALL 拒绝修改其稳定的 product code

### Requirement: 管理员可以维护商品
order-service SHALL 在管理端提供商品查询、新建、编辑和上下架能力。商品管理接口 SHALL 使用 `order-service:product:read` 或 `order-service:product:write` 权限，物理删除不是商品下线方式。

#### Scenario: 有商品写权限的管理员创建商品
- **WHEN** 管理员提交合法的商品代码、名称、价格和履约 key
- **THEN** 系统 SHALL 创建商品并以 inactive 或明确的上架状态保存，且返回商品版本

#### Scenario: 没有商品写权限的管理员不能修改商品
- **WHEN** 管理员只有商品读权限或没有商品权限并调用写接口
- **THEN** 系统 SHALL 返回 403，商品数据不得改变

#### Scenario: 商品代码重复时拒绝创建
- **WHEN** 管理员提交已经存在的 product code
- **THEN** 系统 SHALL 返回明确的冲突错误，不得覆盖已有商品

### Requirement: 只有可履约商品才能上架
系统 SHALL 在商品从 inactive 变为 active 前确认其 `fulfillment_key` 对应一个已注册且可用的履约 handler。

#### Scenario: 有履约 handler 的商品可以上架
- **WHEN** 管理员上架一个 fulfillment key 已注册的商品
- **THEN** 系统 SHALL 保存 active 状态并允许后续创建订单

#### Scenario: 没有履约 handler 的商品不能上架
- **WHEN** 管理员上架一个没有注册 handler 的商品
- **THEN** 系统 SHALL 拒绝操作并指出履约 key，不得产生可售商品

### Requirement: 历史订单保存商品快照
系统 SHALL 在创建订单时保存商品代码、名称、价格、货币、商品版本和 fulfillment key 的快照；商品后续变化不得修改该快照。

#### Scenario: 创建订单保存服务端商品快照
- **WHEN** 用户使用 active 商品创建订单
- **THEN** 订单 SHALL 保存创建时的商品快照与服务端价格

#### Scenario: 商品改价不影响历史订单
- **WHEN** 管理员修改商品价格
- **THEN** 已有订单的金额和商品快照 SHALL 保持不变，新订单使用新价格

### Requirement: 应用入口支持模块权限并集
同一个 order-service 应用入口 SHALL 支持多个内部模块的可见权限，服务目录的 `permCodes` 任一命中即可显示入口；应用内部接口仍按各自资源权限独立保护。

#### Scenario: 商品管理员不需要订单数据权限即可进入商品模块
- **WHEN** 角色持有 `order-service:product:read` 但不持有 `order-service:order:read`
- **THEN** order-service 应用入口 SHALL 可见，商品页可访问，订单查询接口 SHALL 仍返回 403
