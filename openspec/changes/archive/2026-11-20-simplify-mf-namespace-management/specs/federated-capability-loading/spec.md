## MODIFIED Requirements

### Requirement: 分端配置与秘密隔离
Browser 与 Node SHALL 使用各自适用的快照和入口；Browser 不取得 Node 地址或私有配置。官方 Node 目录受服务授权保护，制品仅在内网提供。平台共享宿主 SHALL 只执行显式支持的内置能力。Browser 扩展仅由显式选择的独立业务宿主执行。第三方 Node 还需额外审批及消费授权。平台登记或诊断 SHALL NOT 运行第三方代码。

#### Scenario: Node认证能力
- **WHEN** 服务端加载已启用的内置 Node Auth SDK
- **THEN** Node 实际执行，Browser 不获得其私有入口或上下文

#### Scenario: 未获批准的扩展
- **WHEN** 自定义发布包含 Node 产物，但只获准发布 Browser
- **THEN** 未启用的 Node 制品不能通过消费目录取用；激活要求整个发行通过自动制品校验
