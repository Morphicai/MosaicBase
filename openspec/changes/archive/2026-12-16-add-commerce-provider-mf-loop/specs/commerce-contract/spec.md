## ADDED Requirements

### Requirement: 供应商发布版本化的分端能力

Commerce 契约 SHALL 定义以能力 ID 和契约主版本标识的 Node 与可选 Browser 入口。Node SHALL 提供连接核验、付款发起或恢复、原交易只读查询，并声明所支持的目录与报价、关单、退款和订阅能力。每项操作 SHALL 包含其原连接及可重放的业务关联。

#### Scenario: 参考供应商可独立实现契约

- **WHEN** 供应商项目独立构建 Node 和 Browser 制品
- **THEN** 项目 SHALL 能使用公开契约构建，并提供其声明能力相应的操作。仅支持自动付款的供应商可以只发布 Node 目标

### Requirement: 统一结账动作由宿主执行

Commerce SHALL 从买家付款响应返回 Browser MF 动作、受信 HTTPS 跳转动作或仅返回当前订单。可执行动作 SHALL 包含原单绑定的短期结账上下文、有效期和受信来源。Browser MF 动作 SHALL 标识能力与主版本。交互结果只用于恢复原单视图。

#### Scenario: 两种结账方式使用同一购买客户端

- **WHEN** 买家通过同一个宿主购买人工确认商品和自动付款商品
- **THEN** 宿主 SHALL 对人工动作加载对应 Browser 能力，对自动结果直接查看原单，并通过 Commerce 查询已核实的付款

#### Scenario: 动作地址、目标或契约不匹配

- **WHEN** 结账动作过期、跳转来源未被批准，或 Browser 发行缺少所需主版本
- **THEN** 宿主 SHALL 停止执行该动作，保留原订单查询并给出可识别结果
