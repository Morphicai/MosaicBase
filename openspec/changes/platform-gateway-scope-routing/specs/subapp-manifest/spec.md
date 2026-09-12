## MODIFIED Requirements

### Requirement: 子应用 Manifest 是自动生成的应用能力摘要

子应用 SHALL 提供版本化 Manifest，但 Manifest SHALL 主要描述应用名称、版本、健康检查、管理入口和权限目录；业务路由由子应用代码中的 Controller 和认证/权限装饰器决定，Manifest 不要求逐条列出所有本地路由。

#### Scenario: 没有完整路由清单仍可接入
- **WHEN** 子应用只提供应用级 Manifest，且代码中存在合法的本地 Controller 路由
- **THEN** 平台 SHALL 能拉取应用能力和权限摘要，Gateway SHALL 仍按平台分配的 scope 通配转发本地路由

### Requirement: scope 是平台裁决字段

服务 `scope`、目标地址、启用开关、信任级别和 grants SHALL 由平台服务目录裁决，Manifest 不得自行改变这些字段。Manifest SHALL NOT 被用来占用其它服务的 scope。

#### Scenario: Manifest 不得自我改 scope
- **WHEN** 子应用 Manifest 声明一个与平台登记不同的 scope
- **THEN** 平台 SHALL 忽略该自声明并继续使用服务目录中的 scope，或拒绝该修订

### Requirement: 权限目录从代码声明派生

Manifest 中的权限目录 SHALL 能由 `@Perm`、`@PermResource` 等代码声明生成，用于平台授权和对账。运行时具体权限判断仍由目标服务 Guard 执行。

#### Scenario: 新增权限自动进入目录
- **WHEN** 子应用新增一个合法的 `@PermResource` 资源动作
- **THEN** 自动生成的 Manifest/权限目录 SHALL 反映该变化，并由 CI 检查代码声明与目录一致
