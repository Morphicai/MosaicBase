# federated-capability-loading Specification

## Purpose
定义首版平台SDK统一MF交付和按当前配置加载的最小行为，支持Shell提供/组装默认或自定义SDK，区分browser/node与业务HTTP；版本、依赖及兼容由开发者保证，管理器专注真实加载与失败反馈。

## Requirements

### Requirement: 运行SDK统一MF交付
平台运行SDK SHALL 通过Shell读取当前应用MF映射取得；替换保持约定接口的实现 SHALL 不要求改变业务能力名称或重建Shell。内部包/类型不构成平行运行SDK入口。

#### Scenario: 替换默认MF
- **WHEN** 管理员保存默认→自定义MF映射并重新启动消费者
- **THEN** 原业务名称加载新地址的SDK，实际调用成功或如实失败

### Requirement: 管理器只执行简单配置加载
管理器 SHALL 使用配置的entry/expose加载并调用约定factory，不实现模块版本比较、依赖兼容或制品完整性检查。开发者 SHALL 负责接口/依赖/发布健壮性；必要factory不可调用 SHALL 返回加载错误。

#### Scenario: 开发者自带版本路径
- **WHEN** entry包含开发者指定的版本路径
- **THEN** 管理器按地址加载，不比较新旧版本或自行选择latest

#### Scenario: 错误导出
- **WHEN** MF导出缺失或约定factory不可调用
- **THEN** 显示明确错误，不伪装加载成功或改用另一SDK

### Requirement: 分端配置与秘密隔离
browser和Node SHALL 使用各自适用配置与入口；browser描述 SHALL 不暴露Node私有配置或凭据。Node加载 SHALL 经真实产物执行验证。

#### Scenario: Node认证能力
- **WHEN** 服务端加载配置的Auth Provider MF
- **THEN** Node实际执行，browser不获得其私有配置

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
