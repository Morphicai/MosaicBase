# Spec Delta

## MODIFIED Requirements

### Requirement: 密钥分组与键管理

平台 SHALL 提供密钥分组(SecretGroup)与组内键(Secret)的管理:分组以名称唯一标识,键名 SHALL 匹配 `^[A-Za-z][A-Za-z0-9_]{0,63}$` 且在组内唯一;`分组/键名` SHALL 是密钥唯一对外稳定的引用,数字 ID 仅作内部主键,SHALL NOT 出现在管理 API、导出或接入文档中。键名在写入首个值后 SHALL 不可更改,每条密钥 SHALL 由人工命名,平台 SHALL NOT 以资源 ID 或随机值代替分组名或键名。删除含键的分组 SHALL 要求显式确认并级联删除其全部环境值版本。删除键或分组前,平台 SHALL 检查通用绑定表,存在引用时拒绝并返回使用方列表。

#### Scenario: 创建分组与键
- **WHEN** 持 `platform:secrets:write` 的管理员创建分组 `ai-providers` 并在其中建键 `OPENAI_API_KEY`
- **THEN** 分组与键落库,清单可见,审计记录创建动作

#### Scenario: 组内键名冲突
- **WHEN** 在同一分组内创建已存在的键名
- **THEN** 操作被拒绝并返回稳定冲突错误,既有键不受影响

#### Scenario: 删除被绑定的键
- **WHEN** 管理员删除已被某资源字段绑定的键
- **THEN** 操作被拒绝并返回稳定错误码与使用方列表;解除绑定后方可删除

#### Scenario: 引用不含数字 ID
- **WHEN** 审计密钥管理、绑定与消息中心的管理 API 响应
- **THEN** 每一处密钥引用都是 `分组/键名`(可附环境),响应中不出现 `secretId` 字段

### Requirement: 密钥使用方反查

密钥管理 SHALL 为每条密钥与分组展示当前通过通用绑定引用它的资源列表,读取要求 `platform:secrets:read`。归属某个资源的密钥 SHALL 在清单中标注其归属资源。使用方列表 SHALL 以资源类型、资源名称、字段与环境描述,SHALL NOT 包含内部 ID。

#### Scenario: 按密钥查看使用方
- **WHEN** 管理员打开被三个连接绑定的密钥详情
- **THEN** 显示三个连接的名称、字段与环境

## ADDED Requirements

### Requirement: 密钥显示名与备注

每个键 SHALL 提供可选的显示名与备注。管理后台的清单、密钥字段选择器与使用方列表 SHALL 优先显示显示名,并始终附带 `分组/键名`,以便在没有显示名或显示名重复时仍能确定具体键。

#### Scenario: 清单显示显示名
- **WHEN** 管理员打开分组 `messaging`,其中键 `RESEND_API_KEY` 的显示名为「Resend 生产发信」
- **THEN** 列表显示「Resend 生产发信 · messaging/RESEND_API_KEY」及各环境版本

#### Scenario: 无显示名时仍可辨认
- **WHEN** 键没有填写显示名
- **THEN** 清单与选择器只显示 `分组/键名`,不显示空白或占位
