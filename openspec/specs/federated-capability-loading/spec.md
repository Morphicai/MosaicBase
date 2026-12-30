# federated-capability-loading Specification

## Purpose
定义平台与业务 SDK 的分端 MF 交付和加载契约。消费者通过全局快照按能力 ID 解析，Browser 仅可读公开制品，Node 通过服务身份访问内部目录及获授权的私有制品。

## Requirements

### Requirement: 运行SDK统一MF交付

平台运行 SDK SHALL 经 Shell 按全局能力 ID 与运行端取得生效发行，不要求建立逐应用映射。注册和加载 SHALL 保持 Browser 与 Node 的独立入口；替换同契约的官方发行不要求改业务能力名称，内部类型或构建包不构成静默回退入口。

#### Scenario: 替换默认MF
- **WHEN** 可信发行流程启用同一内置能力的相容版本，消费者刷新或重启
- **THEN** 两个独立应用可以用原能力 ID 加载同一个目标端的生效发布；不需要给任何应用填模块选择

#### Scenario: 扩展不是内置默认值
- **WHEN** 维护者批准自定义文章扩展，应用仍使用 `mosaic.content.articles`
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
- **THEN** 未启用的 Node 制品不能通过消费目录取用；激活要求整个发行通过自动制品校验

### Requirement: 加载失败与重试明确
加载 SHALL 有界并报告成功/失败；可选失败 SHALL 不隐藏已渲染正文。失败 SHALL 不静默改用本地SDK或其他认证来源；适用时允许显式重试。

#### Scenario: MF不可达
- **WHEN** 配置地址不能访问或执行抛错
- **THEN** 消费方收到可识别失败，其他无依赖内容保持可用

#### Scenario: 首次加载失败后网络恢复
- **WHEN** MF首次请求返回503，地址恢复后用户显式重试
- **THEN** 实际重新请求并取得SDK，不重复使用失败缓存，也不替换已成功加载的其他代码

#### Scenario: 加载一直未结束
- **WHEN** MF请求超过宿主明确配置的加载时限或宿主已结束
- **THEN** 调用方得到超时/结束结果，在途结果不创建可供结束宿主使用的SDK，重试或新宿主不永久等待该旧请求

### Requirement: 私有 Node 能力的授权延伸到制品
私有 Node 能力 SHALL 在具备完整授权链路后才开放。Core SHALL 按绑定服务实例的凭据和能力授权检查目录及每个 Manifest、入口和 chunk 请求；仅有通用目录权限不能读取私有能力或其制品。共享私有包的能力 SHALL 使用相同授权范围。私有制品不进入公开缓存、Portal 或公开 Gateway。

#### Scenario: 通用目录读取者没有私有能力授权
- **WHEN** 有通用目录权限的独立服务查询无权消费的私有 Node 能力，并直接访问已知的 Manifest、入口或 chunk 路径
- **THEN** 投影省略该能力，直接请求制品也被拒绝；有授权的另一服务可以实际加载全部所需文件

#### Scenario: 私有能力撤回授权后仍持有快照
- **WHEN** 消费者已固定旧快照但其私有 Node 授权后来被撤销
- **THEN** 快照不授予访问权限，未取得的私有文件在后续请求中被拒；已运行代码不保证被收回
