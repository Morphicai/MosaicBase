## MODIFIED Requirements

### Requirement: 运行SDK统一MF交付

平台运行 SDK SHALL 经 Shell 按全局能力 ID 与运行端取得生效发行，不要求建立逐应用映射。注册和加载 SHALL 保持 Browser 与 Node 的独立入口；替换同契约的官方发行不要求改业务能力名称，内部类型或构建包不构成静默回退入口。

#### Scenario: 替换默认MF
- **WHEN** 可信发行流程启用同一内置能力的相容版本，消费者刷新或重启
- **THEN** 两个独立应用可以用原能力 ID 加载同一个目标端的生效发布；不需要给任何应用填模块选择

#### Scenario: 扩展不是内置默认值
- **WHEN** 维护者批准自定义文章扩展，应用仍使用 `mosaic.content.articles`
- **THEN** 仍加载内置文章实现；仅显式调用独立扩展 ID 的宿主才会尝试加载它
