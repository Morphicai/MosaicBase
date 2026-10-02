# Spec Delta

## ADDED Requirements

### Requirement: 适配器提供安全公开方法描述

部署适配器 SHALL 提供方法名称、可扩展类型、交互及必要公开 Policy。平台 SHALL 校验安全形状，关联唯一 Connection 与 Realm 发布关系，不按 Google 等名字构造描述。没有已实现执行能力或安全描述的方式 SHALL NOT 被发布；声明支持 SHALL NOT 替代真实认证证明。

#### Scenario: 扩展方法名称
- **WHEN** 已部署受信适配器返回新的方法类型和可执行描述
- **THEN** 平台可原样暴露其安全描述，不增加名称枚举分支

#### Scenario: 不安全或未实现方法
- **WHEN** 描述包含凭据、任意平台字段，或适配器没有对应执行能力
- **THEN** 拒绝发布和公开，不建立认证事务
