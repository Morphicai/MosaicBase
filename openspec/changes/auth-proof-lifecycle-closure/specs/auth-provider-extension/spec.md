# Spec Delta

## ADDED Requirements

### Requirement: 受信适配器证明能力
已部署 Driver SHALL 核验其额外身份与联系方式证明，平台 SHALL 验证通用范围及时间并拒绝未声明来源。账号安全状态能力 SHALL 只读取已配对供应商的当前账号状态。

#### Scenario: 新增方式
- **WHEN** 适配器返回合法本次联系方式证明
- **THEN** 平台按同一准入规则接受，无供应商品牌分支
