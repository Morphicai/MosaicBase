# Spec Delta

## ADDED Requirements

### Requirement: 唯一方法 ID 与项目暴露

平台 SHALL 使用稳定唯一 `connectionKey` 表示可执行登录路径；上游 methodKey SHALL 只在供应商实例范围内唯一。SDK SHALL 可仅传 connectionKey 发起已发布的 redirect，不强制 Google 等名称枚举。按类型或排序选择 SHALL 保留为可选能力，明确 ID 不可用 SHALL NOT 转移到另一供应商。Realm 发布 SHALL 同时控制公开配置/API/SDK 暴露与服务端登录准入，不是凭据复制或账号创建。

#### Scenario: 同名多供应商
- **WHEN** 一个 Realm 发布两条同名方式
- **THEN** 两条 Connection 的 ID 不同且调用方可以准确选择，类型只是描述

#### Scenario: 未发布或暂停
- **WHEN** 调用方知道一条未发布或暂停路径的 ID
- **THEN** SDK 清单不暴露该路径，直接 API begin 也拒绝它，不转移凭据

#### Scenario: 新的类型
- **WHEN** 已发布方式的类型是适配器声明的新字符串
- **THEN** SDK 按 ID 发起交互，不要求 SDK 增加该字符串枚举


## ADDED Requirements

### Requirement: 平台使用通用交互调度认证

平台和 SDK SHALL 通过稳定 `connectionKey` 选择登录路径，并依据公开 `interaction` 调度流程。核心协议 SHALL 支持 `redirect`、`credential-request`、`challenge` 三类交互，不得根据供应商或 Driver 名称分支。公开响应 SHALL 不包含内部 Driver 标识、供应商 token 或密码。

#### Scenario: 精确选择跳转方式
- **WHEN** SDK 以已发布 Connection ID 调用 begin
- **THEN** 返回 redirect 授权地址，平台使用该 Connection 的内部适配器执行，不切换到其它路径

#### Scenario: 未实现的供应商方式
- **WHEN** 供应商能力目录存在方式但适配器没有执行描述
- **THEN** 管理台可以展示不可执行状态，但发布和公开 API/SDK 均拒绝该方式

#### Scenario: 交互类型保持通用
- **WHEN** 适配器返回 credential-request 或 challenge
- **THEN** SDK/UI 根据交互描述渲染输入/挑战流程，不要求增加供应商专用类型分支
