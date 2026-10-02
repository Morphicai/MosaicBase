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
