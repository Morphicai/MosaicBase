## ADDED Requirements

### Requirement: 商品支持受控的扩展字段

Commerce SHALL 按 App、商品及业务命名空间保存带版本的 JSON 对象，并限制大小和嵌套层级。商品写入和读取 SHALL 校验服务身份、App 和商品权限。业务服务 SHALL 仅写入与其服务身份同名的命名空间，并保留其他命名空间的数据。买家仅能读取明确开放的字段。

#### Scenario: 授权服务维护商品数据
- **WHEN** 获授权的业务服务更新指定商品的扩展字段
- **THEN** 商品查询 SHALL 返回写入的业务字段和版本，其他 App 查询 SHALL 被拒绝

#### Scenario: 商品变化后查询原订单
- **WHEN** 已购买商品的扩展字段随后被修改
- **THEN** 历史订单 SHALL 保留创建时保存的商品扩展快照
