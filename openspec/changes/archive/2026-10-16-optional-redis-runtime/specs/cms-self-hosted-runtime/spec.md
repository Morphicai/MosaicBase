## ADDED Requirements

### Requirement: 默认安装无Redis且支持显式启用
默认CMS和托管Docker配置 SHALL 仅需Core、Portal和Admin三个应用服务，使用持久SQLite及数据库认证状态，无需Redis密码或服务。部署者 SHALL 能通过公开的可选配置启用Redis；仅实际选择Redis的配置 SHALL 要求其连接字段。

#### Scenario: 三服务首次安装
- **WHEN** 部署者按默认指南从空卷启动且没有Redis变量或容器
- **THEN** 迁移、Setup、真实验证码登录、内容/媒体消费及保留卷重建可用

#### Scenario: 可选Redis
- **WHEN** 部署者显式选择Redis缓存或认证状态
- **THEN** 缺少Redis必需字段被启动校验拒绝，正确配置可运行，普通缓存与认证状态的选择互不覆盖
