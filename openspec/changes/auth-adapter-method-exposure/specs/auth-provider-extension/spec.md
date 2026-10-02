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


## ADDED Requirements

### Requirement: 适配器返回供应商能力目录和通用交互

适配器 SHALL 返回供应商已开启方式的能力目录，并为每个方式声明 `redirect`、`credential-request` 或 `challenge` 交互。适配器 SHALL 另外返回内部执行描述；内部 Driver 名称不得成为平台公开字段。供应商已开启但尚无执行描述的方式可以出现在能力目录中，但 SHALL NOT 被导入、验证或发布。

#### Scenario: 供应商开启多个跳转方式
- **WHEN** Supabase 开启 Google、Apple、Microsoft
- **THEN** 适配器目录返回三条 redirect 方式，平台分别显示执行支持；已有 Runtime 的方式可以继续完成导入和发布

#### Scenario: 输入和挑战方式
- **WHEN** 供应商开启邮箱或手机号方式
- **THEN** 适配器返回 credential-request 或 challenge 描述及安全 Policy；平台不把它们当作 redirect，也不要求 SDK 认识供应商名称
