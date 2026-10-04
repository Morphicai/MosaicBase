# Spec Delta

## ADDED Requirements

### Requirement: 联系方式关联资格
系统 SHALL 按 Domain 来源许可及可信联系证明寻找唯一用户。存在旧密码或未证明路径时 SHALL 要求主动补证；纯可信方式可以按显式策略关联。

#### Scenario: 跨供应商邮箱
- **WHEN** 两个受信来源在相同 Domain 证明同一邮箱且已有账号允许安全自动关联
- **THEN** 复用同一 userId；未验证资料、号码换主及冲突不静默合并
