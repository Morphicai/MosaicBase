## ADDED Requirements

### Requirement: 新后台服务目录嵌入

新后台 SHALL 从目录生成授权菜单，加载同源 Gateway 管理入口并完成身份、语言和主题握手。宿主 SHALL 独立检查直达权限，不向子应用下发主会话 Cookie。

#### Scenario: 真实子应用
- **WHEN** 用户有入口及业务权限并点击目录菜单
- **THEN** 加载真实管理页并通过目标后端鉴权

#### Scenario: 无权限直达
- **WHEN** 用户直接访问未授权 serviceKey
- **THEN** 显示 403，不签发嵌入身份

#### Scenario: 伪造消息
- **WHEN** 消息 origin/source 与登记 iframe 不符
- **THEN** 忽略消息，不下发任何身份

