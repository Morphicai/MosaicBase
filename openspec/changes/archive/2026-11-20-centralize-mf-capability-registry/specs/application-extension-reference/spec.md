# Spec Delta

## MODIFIED Requirements

### Requirement: 外部生成与业务扩展包独立
生成器 SHALL 支持明确的新外部目标并拒绝覆盖。第二个独立消费者 SHALL 能安装外部 SDK 的类型和接入工具，并通过全局目录按扩展 ID 加载业务 MF。生成不自动登记平台、不携带秘密。扩展 SHALL 在官方双端闭环验收后先开放 Browser；私有 Node SHALL 在其权限链路单独验收后开放。

#### Scenario: 已有目录保护
- **WHEN** 目标已有文件或非法 key/scope
- **THEN** 拒绝生成，原文件与平台登记不变

#### Scenario: 外部SDK双端消费
- **WHEN** 私有 Node 已开放，外部业务以自有 ID 提交 Browser/Node 制品，两端获批准，另一独立业务宿主获得 Node 授权并在代码中选择消费
- **THEN** 两端从全局目录按同一能力名取得实际 SDK，不需要为消费者创建模块映射；缺失或错误的入口不静默回退到本地实现

#### Scenario: Browser 扩展先于私有 Node 验收
- **WHEN** 独立业务方发布已审核的 Browser 扩展，而私有 Node 扩展尚未开放
- **THEN** 另一独立应用能显式加载该 Browser 扩展，任何第三方 Node 产物都不会被发布或加载
