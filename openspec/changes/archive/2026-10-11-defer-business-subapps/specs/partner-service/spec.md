## MODIFIED Requirements

### Requirement: 服务目录动态接入

partner-service 完成独立业务验收并决定开放后 SHALL 显式登记为服务目录(`op_sys_service_registry`)中 `entryType=embed` 的条目，通过既有 `/embed/:serviceKey` 动态入口与嵌入握手协议访问管理页面。当前业务延期期间 SHALL NOT 随平台启动或 Setup 自动登记，也 SHALL NOT 出现在后台菜单或服务目录中。

#### Scenario: 登记后菜单自动出现
- **WHEN** 已验收并决定开放的 partner-service 被显式登记为 embed 条目，管理员刷新后台
- **THEN** 授权菜单出现对应入口，点击后通过 `/embed/:serviceKey` 加载管理页

#### Scenario: 握手拿到身份
- **WHEN** 已显式登记并获授权的 partner-service 管理页在 iframe 中发出 `optimus:ready`
- **THEN** 收到基座回传的 `optimus:handshake`，payload 含服务限定的短期 token/user/perms，可调用自身接口

#### Scenario: 业务延期
- **WHEN** 当前平台启动或完成 Setup
- **THEN** partner-service 不被自动登记，后台不显示对应业务或占位菜单
