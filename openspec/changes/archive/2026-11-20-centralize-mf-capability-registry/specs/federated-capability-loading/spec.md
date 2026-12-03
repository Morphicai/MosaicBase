# Spec Delta

## MODIFIED Requirements

### Requirement: 运行SDK统一MF交付
平台运行 SDK SHALL 经 Shell 按全局能力 ID 与运行端取得生效发行，不要求建立逐应用映射。注册和加载 SHALL 保持 Browser 与 Node 的独立入口；替换同契约的官方发行不要求改业务能力名称，内部类型或构建包不构成静默回退入口。

#### Scenario: 替换默认MF
- **WHEN** 可信发行流程启用同一内置能力的相容版本，消费者刷新或重启
- **THEN** 两个独立应用可以用原能力 ID 加载同一个目标端的生效发布；不需要给任何应用填模块选择

#### Scenario: 扩展不是内置默认值
- **WHEN** 维护者批准自定义文章扩展，应用仍使用 `content.articles`
- **THEN** 仍加载内置文章实现；仅显式调用独立扩展 ID 的宿主才会尝试加载它

### Requirement: 管理器只执行简单配置加载
管理器 SHALL 使用已验证且可访问的快照入口及导出加载约定 factory，不自行查找最新发行、根据提供方 URL 猜测能力或执行通用依赖求解。宿主声明期望契约主版本时 SHALL 校验快照。缺失目标端、导出、适配器或契约不符 SHALL 有明确错误，不取另一个运行端代替。

#### Scenario: 开发者自带版本路径
- **WHEN** 注册表发布的入口来自平台验过的一个不可变制品版本
- **THEN** 管理器按快照地址加载，不比较新旧版本或自行选择 latest

#### Scenario: 错误导出
- **WHEN** MF 导出缺失或约定 factory 不可调用
- **THEN** 返回明确错误，不伪装为加载成功或改用另一 SDK

#### Scenario: 运行端不可用
- **WHEN** Node 宿主请求只发布了 Browser 入口的能力
- **THEN** 返回目标端不可用，不尝试执行 Browser 文件

### Requirement: 分端配置与秘密隔离
Browser 与 Node SHALL 使用各自适用的快照和入口；Browser 不取得 Node 地址或私有配置。官方 Node 目录受服务授权保护，制品仅在内网提供。平台共享宿主 SHALL 只执行显式支持的内置能力。Browser 扩展仅由显式选择的独立业务宿主执行。第三方 Node 还需额外审批及消费授权。平台登记或诊断 SHALL NOT 运行第三方代码。

#### Scenario: Node认证能力
- **WHEN** 服务端加载已启用的内置 Node Auth SDK
- **THEN** Node 实际执行，Browser 不获得其私有入口或上下文

#### Scenario: 未获批准的扩展
- **WHEN** 自定义发布包含 Node 产物，但只获准发布 Browser
- **THEN** 未批准的 Node 产物不能通过公开或内部消费目录取用；实际激活必须使用全部声明目标端都已批准的发行

## ADDED Requirements

### Requirement: 私有 Node 能力的授权延伸到制品
私有 Node 能力 SHALL 在具备完整授权链路后才开放。Core SHALL 按绑定服务实例的凭据和能力授权检查目录及每个 Manifest、入口和 chunk 请求；仅有通用目录权限不能读取私有能力或其制品。共享私有包的能力 SHALL 使用相同授权范围。私有制品不进入公开缓存、Portal 或公开 Gateway。

#### Scenario: 通用目录读取者没有私有能力授权
- **WHEN** 有通用目录权限的独立服务查询无权消费的私有 Node 能力，并直接访问已知的 Manifest、入口或 chunk 路径
- **THEN** 投影省略该能力，直接请求制品也被拒绝；有授权的另一服务可以实际加载全部所需文件

#### Scenario: 私有能力撤回授权后仍持有快照
- **WHEN** 消费者已固定旧快照但其私有 Node 授权后来被撤销
- **THEN** 快照不授予访问权限，未取得的私有文件在后续请求中被拒；已运行代码不保证被收回
