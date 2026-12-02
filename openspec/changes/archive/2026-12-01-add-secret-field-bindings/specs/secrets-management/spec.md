# Spec Delta

## MODIFIED Requirements

### Requirement: 密钥分组与键管理

平台 SHALL 提供密钥分组(SecretGroup)与组内键(Secret)的管理:分组以名称唯一标识,键名 SHALL 匹配 `^[A-Za-z][A-Za-z0-9_]{0,63}$` 且在组内唯一;删除含键的分组 SHALL 要求显式确认并级联删除其全部环境值版本。键名在写入首个值后 SHALL 不可更改。删除键或分组前,平台 SHALL 检查通用绑定表,存在引用时拒绝并返回使用方列表。

#### Scenario: 创建分组与键
- **WHEN** 持 `platform:secrets:write` 的管理员创建分组 `ai-providers` 并在其中建键 `OPENAI_API_KEY`
- **THEN** 分组与键落库,清单可见,审计记录创建动作

#### Scenario: 组内键名冲突
- **WHEN** 在同一分组内创建已存在的键名
- **THEN** 操作被拒绝并返回稳定冲突错误,既有键不受影响

#### Scenario: 删除被绑定的键
- **WHEN** 管理员删除已被某资源字段绑定的键
- **THEN** 操作被拒绝并返回稳定错误码与使用方列表;解除绑定后方可删除

### Requirement: 引用解析仅服务端内部消费

平台 SHALL 提供服务端内部解析接口:给定引用 `分组名/键名` 与环境名,返回该环境当前 active 版本的明文;分组或键不存在、或该环境无 active 值时 SHALL 抛稳定错误码。平台 SHALL 另提供按资源字段绑定解析的内部入口,规则见 `secret-field-bindings`。两种解析 SHALL NOT 经任何 HTTP 路由暴露;每次成功解析 SHALL 写审计(调用方、引用、环境、时间),审计不记值。

#### Scenario: 解析成功
- **WHEN** 站内消费方以 `ai-providers/OPENAI_API_KEY` + `prod` 调用解析
- **THEN** 返回当前 active 版本明文,审计记录该次解析

#### Scenario: 环境值缺失
- **WHEN** 解析引用存在但 `staging` 环境从未写值
- **THEN** 解析以稳定错误码失败,不返回任何值,审计记录失败尝试

### Requirement: 权限经统一守卫

密钥管理的读、写、轮换、绑定 SHALL 分别要求能力码 `platform:secrets:read`、`platform:secrets:write`、`platform:secrets:rotate`、`platform:secrets:bind`,经平台统一守卫与通配权限匹配执行;无相应能力码的请求 SHALL 被拒绝。`platform:secrets:bind` SHALL 只允许列出可绑定密钥元数据并保存绑定,不授予读值或浏览分组的能力。

#### Scenario: 无权限访问被拒
- **WHEN** 无 `platform:secrets:read` 的管理员请求分组清单
- **THEN** 请求被守卫拒绝,返回权限错误而非空列表

#### Scenario: 绑定权限不包含读取
- **WHEN** 仅持 `platform:secrets:bind` 的账号请求某键的环境版本或尝试写入新版本
- **THEN** 请求被拒绝

## ADDED Requirements

### Requirement: 密钥使用方反查

密钥管理 SHALL 为每条密钥与分组展示当前通过通用绑定引用它的资源列表,读取要求 `platform:secrets:read`。资源专用密钥 SHALL 在清单中标注其归属资源。

#### Scenario: 按密钥查看使用方
- **WHEN** 管理员打开被三个连接绑定的密钥详情
- **THEN** 显示三个连接的名称、字段与环境
