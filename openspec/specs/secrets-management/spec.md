# secrets-management Specification

## Purpose

统一密钥管理:为平台提供分组、按环境维护、write-only 存储、可被站内消费方按需引用解析的密钥事实源。

## Requirements

### Requirement: 密钥分组与键管理

平台 SHALL 提供密钥分组(SecretGroup)与组内键(Secret)的管理:分组以名称唯一标识,键名 SHALL 匹配 `^[A-Za-z][A-Za-z0-9_]{0,63}$` 且在组内唯一;删除含键的分组 SHALL 要求显式确认并级联删除其全部环境值版本。

#### Scenario: 创建分组与键

- **WHEN** 持 `platform:secrets:write` 的管理员创建分组 `ai-providers` 并在其中建键 `OPENAI_API_KEY`
- **THEN** 分组与键落库,清单可见,审计记录创建动作

#### Scenario: 组内键名冲突

- **WHEN** 在同一分组内创建已存在的键名
- **THEN** 操作被拒绝并返回稳定冲突错误,既有键不受影响

### Requirement: 按环境值版本与 write-only

密钥值 SHALL 按(键, 环境)维度维护版本:写入即追加新版本并激活,同环境历史版本保留;值 SHALL 仅以 AES-256-GCM 密文持久化。任何管理 API SHALL NOT 返回密钥明文——清单与详情 SHALL 只暴露元数据:分组、键名、各环境是否有值、最近写入/轮换时间。

#### Scenario: 写入与版本追加

- **WHEN** 管理员为 `ai-providers/OPENAI_API_KEY` 的 `prod` 环境先后写入两个值
- **THEN** 第二次写入产生 version 2 并激活,version 1 保留为历史;数据库中两个版本均为密文

#### Scenario: 无明文回读路由

- **WHEN** 审计密钥管理全部 HTTP 路由(以路由快照比对验收)
- **THEN** 不存在任何返回密钥明文的接口,包括「仅展示一次」形态

### Requirement: 引用解析仅服务端内部消费

平台 SHALL 提供服务端内部解析接口:给定引用 `分组名/键名` 与环境名,返回该环境当前 active 版本的明文;分组或键不存在、或该环境无 active 值时 SHALL 抛稳定错误码。该接口 SHALL NOT 经任何 HTTP 路由暴露;每次成功解析 SHALL 写审计(调用方、引用、环境、时间),审计不记值。

#### Scenario: 解析成功

- **WHEN** 站内消费方以 `ai-providers/OPENAI_API_KEY` + `prod` 调用解析
- **THEN** 返回当前 active 版本明文,审计记录该次解析

#### Scenario: 环境值缺失

- **WHEN** 解析引用存在但 `staging` 环境从未写值
- **THEN** 解析以稳定错误码失败,不返回任何值,审计记录失败尝试

### Requirement: 权限经统一守卫

密钥管理的读、写、轮换 SHALL 分别要求能力码 `platform:secrets:read`、`platform:secrets:write`、`platform:secrets:rotate`,经平台统一守卫与通配权限匹配执行;无相应能力码的请求 SHALL 被拒绝。

#### Scenario: 无权限访问被拒

- **WHEN** 无 `platform:secrets:read` 的管理员请求分组清单
- **THEN** 请求被守卫拒绝,返回权限错误而非空列表

### Requirement: 写操作全审计

分组与键的创建、删除,值的写入与版本激活 SHALL 全部进入平台审计流,记录操作者、对象、动作与时间;审计记录 SHALL NOT 包含密钥明文。

#### Scenario: 写值留痕

- **WHEN** 管理员为某键的某环境写入新值
- **THEN** 审计流出现该条写记录,且不包含值本身
