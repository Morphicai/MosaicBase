# commerce-transaction-sdk Specification

## Purpose

为自管商品目录的应用提供可组合的前端与服务端交易调用，使业务开发者可以用自己的页面、商品校验和履约逻辑接入同一个 Commerce 引擎。

## Requirements

### Requirement: 服务端 SDK 封装交易和履约交接

服务端 SDK SHALL 提供商品扩展字段读写、幂等创建交易、核单、原单退款申请、查询与按原退款标识恢复、履约及退款交接读取和履约回报。服务端身份和凭据 SHALL 保留在业务服务端。

#### Scenario: 业务应用封装自己的交易
- **WHEN** 两个业务应用用相同 SDK 接入洁牙卡和活动商品
- **THEN** 两个应用 SHALL 能使用不同的业务数据与履约逻辑完成同一交易流程

#### Scenario: 恢复履约交接
- **WHEN** 业务应用断线并从上次成功处理的游标恢复
- **THEN** SDK SHALL 提供原任务标识和订单引用，使应用可幂等处理重复交付并回报结果

### Requirement: 前端 SDK 复用统一收银台

前端 SDK SHALL 使用买家会话启动结账并查询本人订单，返回与支付供应商解耦的结账动作和交易状态。服务端 SDK 的凭据 SHALL 在前端之外管理。

#### Scenario: 原单恢复与买家隔离
- **WHEN** 买家刷新后使用原订单引用恢复结账，或尝试访问其他买家的订单
- **THEN** SDK SHALL 能恢复买家的原订单和可用结账动作，服务端 SHALL 拒绝未获授权的订单访问
