# Spec Delta

## ADDED Requirements

### Requirement: MF控制配置拒绝旧编辑

模块及应用管理读模型 SHALL 含rowRevision，更新/删除 SHALL 校验各自expectedRevision；新建应用 SHALL 明确期望不存在（0）。冲突不覆盖配置且保留表单。控制修订 SHALL 不进入公开或服务端bootstrap业务投影，不构成模块兼容版本、发布审批或运行实例已更新的声明。

#### Scenario: 两人替换映射
- **WHEN** A更新应用映射后B提交旧配置
- **THEN** B收到409，A的映射保持，实际消费者按既有刷新/重启规则使用

#### Scenario: 旧删除模块
- **WHEN** 模块被其他操作者修改后请求从旧页面删除
- **THEN** 旧修订删除被拒绝，引用保护与目标端校验仍成立

#### Scenario: key删除后重新登记
- **WHEN** 模块或应用删除后以同一key重新创建，旧页面提交原修订
- **THEN** 原修订不匹配新条目，更新和删除均409；新建应用仍明确期望不存在，不自动覆盖已存在映射
