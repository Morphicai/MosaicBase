# Spec Delta

## ADDED Requirements

### Requirement: 争议审查只记录决策
超级管理员 SHALL 按服务端争议ID记录no-transfer或manual-recovery-required，重新读取显示审查状态与决策。审查 SHALL 不变更既有账号标识拥有者，已审查争议 SHALL 拒绝重复写入。普通主体 SHALL 不可读取或写入该控制面。

#### Scenario: 记录不转移
- **WHEN** 管理员审查一个开放争议
- **THEN** 实际争议变为reviewed，既有归属不变，重复请求返回冲突
