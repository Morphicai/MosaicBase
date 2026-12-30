# Spec Delta

## ADDED Requirements

### Requirement: Paddle 订阅与续费通知接入统一核单

Paddle 通知入口 SHALL 接收并验证原连接的 `subscription.*` 与续费交易事件，通过统一持久通知收件箱去重并触发原连接权威查询，驱动本地订阅状态、下次扣款时间、期末取消安排与续费订单核对。

#### Scenario: 收到 Paddle 订阅更新或续费事件

- **WHEN** 已配置 Paddle 连接收到签名有效的 `subscription.updated`、`subscription.canceled` 或续费 `transaction.completed` 通知
- **THEN** 系统 SHALL 持久化去重并按原连接查询对应外部订阅或交易，原子同步订阅状态、账期和续费订单，不产生重复扣款或重复履约
