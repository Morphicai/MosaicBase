## MODIFIED Requirements

### Requirement: 生产容器安装与运行时配置可复验
默认组合 SHALL 在当前四个生产镜像和全新数据卷上完成迁移、Setup、真实账号密码及按需计算验证登录及内容/媒体发布，保留卷重建后数据与媒体字节一致。各target SHALL 包含真实所需生产依赖，以非root用户运行；Core健康 SHALL 校验实际数据库连接且不把未安装当作不健康。授权预览地址 SHALL 来自运行时配置，不因镜像构建环境固定。

#### Scenario: 更换公开访问端口
- **WHEN** 同一后台镜像配置不同访客站公开地址并打开授权预览
- **THEN** 链接指向当前运行时地址且真实草稿可读，不需要重建镜像

#### Scenario: 保留卷重建
- **WHEN** 安装并发布内容后重建同一生产组合且保留数据卷和秘密
- **THEN** 原管理员/站点/词条/内容和媒体仍可用，再次初始化拒绝，媒体字节不变

### Requirement: 托管Docker可明确选择服务
系统 SHALL 提供 Core、Portal、Default Site 和 Admin 的独立 Docker 构建入口及按服务配置说明，部署者 SHALL 能从相同仓库根构建正确服务，并区分私网地址、公开HTTPS、持久卷和共享秘密；不依赖托管平台自动执行Compose。

#### Scenario: 同仓库部署三个应用服务
- **WHEN** 部署者分别选择 Core、Portal、Default Site 和 Admin 的构建入口
- **THEN** 每个镜像只运行对应应用并声明自己的端口，配置说明明确内部连接和公开域名的归属

### Requirement: 默认安装无Redis且支持显式启用
默认CMS和托管Docker配置 SHALL 运行 Core、Portal、Default Site 和 Admin 四个应用服务，使用持久SQLite及数据库认证状态，无需Redis密码或服务。部署者 SHALL 能通过公开的可选配置启用Redis；仅实际选择Redis的配置 SHALL 要求其连接字段。

#### Scenario: 三服务首次安装
- **WHEN** 部署者按默认指南从空卷启动且没有Redis变量或容器
- **THEN** 迁移、Setup、真实账号密码及按需计算验证登录、内容/媒体消费及保留卷重建可用

#### Scenario: 可选Redis
- **WHEN** 部署者显式选择Redis缓存或认证状态
- **THEN** 缺少Redis必需字段被启动校验拒绝，正确配置可运行，普通缓存与认证状态的选择互不覆盖
