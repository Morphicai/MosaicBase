# shell-sdk-composition Specification

## Purpose
定义Shell首版作为MF提供者和组装者提供统一SDK入口的行为，聚焦简单名称映射、基础上下文、运行实例和SSR公开配置传递；开发者保证兼容和依赖，不将复杂版本/发布系统引入首版。

## Requirements

### Requirement: Shell提供稳定MF运行入口
Shell SHALL 提供独立MF运行入口及最小可运行宿主，业务通过能力名称取得配置的SDK。增加MF映射 SHALL 不要求新增Shell命名导出或重建Shell。

#### Scenario: 新增SDK
- **WHEN** 管理员添加新MF及应用映射
- **THEN** 消费者重启后可通过既有获取接口加载新能力

### Requirement: 基础上下文与初始化明确
Shell SHALL 按应用显式选择建立http/storage及应用信息并向SDK传递必要上下文；未选能力不强制初始化。引导Shell的网络读取 SHALL 不依赖待加载的http SDK。首版不自动解析依赖图或校验契约版本。

#### Scenario: 替换基础http
- **WHEN** 开发者提供符合约定的基础http MF并更新映射
- **THEN** 能先完成加载，再向SDK提供该实例，无需先调用尚未初始化的http

#### Scenario: 无Auth组合
- **WHEN** 应用只配置公开内容和基础模块
- **THEN** SDK可用且没有强制Auth初始化/刷新请求

### Requirement: 基础storage与请求范围隔离
storage SHALL 正确保留0/false/空串、TTL和限定范围清理并反馈失败；公共偏好与用户缓存显式区分，用户缓存增加用户分区。SSR不假定可读browser存储。用户SDK SHALL 按请求创建，凭据不进入模块全局单例。

#### Scenario: 双应用与用户
- **WHEN** 两个应用/用户消费同一MF实现
- **THEN** 请求身份不串用，清理某应用存储不影响另一个应用

### Requirement: SSR传递本次公开配置
SSR SHALL 向客户端传递本次使用的安全browser配置和首屏状态，不把秘密/用户Cookie放入页面。首版 SHALL 不承担browser/node版本配对检查或制品升级原子性保证。

#### Scenario: 水合启动
- **WHEN** 客户端接续一次SSR页面
- **THEN** 使用页面给出的公开映射启动，兼容由开发者保证，不启动额外版本验证流程

### Requirement: 框架接入隐藏重复加载步骤
React宿主适配 SHALL 允许入口预加载页面所需能力并统一展示等待、错误和显式重试；就绪子组件 SHALL 通过同步Hook取得同一Shell实例。适配器/类型可正常import，领域SDK实现仍经MF交付；未预加载的能力 SHALL 明确报错。

#### Scenario: 组件消费与失败
- **WHEN** 页面入口预加载词条SDK成功或失败
- **THEN** 成功后组件无需重复管理MF加载；失败时展示错误且可显式重试，不暗中使用本地实现

#### Scenario: 类型与新增能力
- **WHEN** 开发者正常导入接入工具和契约，并为业务新能力增加类型声明
- **THEN** 能力名称/方法可被类型检查，组件无需手写MF地址；新增类型不要求Shell增加领域命名导出或运行时兼容校验

### Requirement: 保存与宿主生效时机明确
纯browser启动或显式重新启动应用 SHALL 读取当前映射；Node SHALL 在宿主启动时读取并在该次运行中保持配置。每次SSR的用户SDK SHALL 按请求创建，但不因此读取另一份最新模块映射。SSR页面首次水合（含浏览器刷新后）SHALL 优先使用宿主同批browser投影，随后用户可显式重启浏览器应用采用当前映射；整页分端同时更新须重启Node宿主。

#### Scenario: 已运行Node宿主遇到配置保存
- **WHEN** 管理员保存新的MF选择而Node宿主继续运行
- **THEN** 后续SSR仍使用原启动选择；重启宿主后才使用新配置，不能把保存当热更新
