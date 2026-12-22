## MODIFIED Requirements

### Requirement: 商品目录是运行时事实来源

order-service SHALL 使用 `op_biz_product` 作为商品代码、名称、价格、状态、版本和履约配置的运行时事实来源。商品 SHALL 归属一个已启用的应用，采用一个固定的正数价格及币种。读取和更新 SHALL 使用经平台确认的应用范围。

#### Scenario: 公开商品列表只返回上架商品

- **WHEN** C 端请求某个已启用应用的商品列表
- **THEN** 系统 SHALL 只返回该应用状态为 active 的商品，以及服务端的商品代码、名称、价格和币种

#### Scenario: 下架商品不再出现在可售列表

- **WHEN** 管理员将商品状态改为 inactive
- **THEN** 新的公开商品列表 SHALL 不再返回该商品，历史订单不受影响

#### Scenario: 商品代码不可被修改

- **WHEN** 管理员编辑已存在的商品
- **THEN** 系统 SHALL 拒绝修改商品代码和所属应用

#### Scenario: 同码商品按应用隔离

- **WHEN** 两个应用各自使用相同商品代码，且其中一个应用改价或下架
- **THEN** 另一个应用的目录和商品价格 SHALL 保持原值

### Requirement: 管理员可以维护商品

order-service SHALL 在管理端提供商品查询、新建、编辑和上下架。商品管理入口 SHALL 校验商品资源对应的 `order-service:product:read` 或 `order-service:product:write` 及目标应用的访问范围。物理删除不是商品下线方式。

#### Scenario: 有商品写权限的管理员创建商品

- **WHEN** 管理员在有权限的应用提交合法的商品代码、名称、固定价格、币种和履约 key
- **THEN** 系统 SHALL 以 inactive 或明确请求的上架状态保存，并返回商品版本

#### Scenario: 没有商品写权限的管理员不能修改商品

- **WHEN** 管理员只有商品读权限、没有商品权限或没有目标应用的写权限，却调用写接口
- **THEN** 系统 SHALL 返回 403，且商品数据不得改变

#### Scenario: 商品代码重复时拒绝创建

- **WHEN** 管理员提交在同一应用已经存在的商品代码
- **THEN** 系统 SHALL 返回冲突，不得覆盖已有商品

### Requirement: 历史订单保存商品快照

系统 SHALL 在创建订单时保存商品所属应用、代码、名称、价格、币种、版本和履约 key 的快照，并以货币最小单位记录价格。商品后续变化不得修改已保存的快照。

#### Scenario: 创建订单保存服务端商品快照

- **WHEN** 用户使用所属应用的 active 商品创建订单
- **THEN** 订单 SHALL 保存创建时的服务端商品快照与金额

#### Scenario: 商品改价不影响历史订单

- **WHEN** 管理员修改商品价格
- **THEN** 已有订单的金额和商品快照 SHALL 保持不变，新订单使用新价格
