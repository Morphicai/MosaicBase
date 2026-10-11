## MODIFIED Requirements

### Requirement: 服务目录接入

marketing-service 完成独立业务和界面验收并决定开放后 SHALL 显式登记为服务目录中 `entryType=embed` 的条目，管理端菜单通过动态 embed 入口访问，不使用静态路由节点。当前业务延期期间 SHALL NOT 随平台启动或 Setup 自动登记，也 SHALL NOT 出现在后台菜单或服务目录中。

#### Scenario: 管理后台通过动态菜单访问
- **WHEN** 已验收且显式登记的营销业务开放，授权管理员点击对应动态菜单
- **THEN** 系统通过服务目录解析到 marketing-service 的 embed 地址并加载管理页

#### Scenario: 业务延期
- **WHEN** 当前平台启动或完成 Setup
- **THEN** marketing-service 不被自动登记，后台不显示对应业务或占位菜单
