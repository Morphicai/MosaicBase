# Spec Delta

## MODIFIED Requirements

### Requirement: 生产容器安装与运行时配置可复验
默认组合 SHALL 在四个生产应用镜像、一个 PostgreSQL 实例及全新数据卷上完成平台与内容迁移、Setup、真实账号密码及按需计算验证登录及内容和媒体发布，保留卷重建后数据与媒体字节一致。各应用 target SHALL 包含所需生产依赖，以非 root 用户运行；Core 健康 SHALL 校验平台和内容逻辑库及结构版本，不把未安装当作不健康。授权预览地址 SHALL 来自运行时配置。

#### Scenario: 更换公开访问端口
- **WHEN** 同一后台镜像配置不同访客站公开地址并打开授权预览
- **THEN** 链接指向当前运行时地址且真实草稿可读，不需要重建镜像

#### Scenario: 保留卷重建
- **WHEN** 安装并发布内容后重建同一生产组合且保留平台和内容数据卷及秘密
- **THEN** 原管理员、站点、词条、内容、模型和媒体仍可用，再次初始化被拒绝，媒体字节不变

#### Scenario: 内容库不可用
- **WHEN** 内容库不可达或缺少运行所需的结构
- **THEN** Core 明确区分不可用或迁移问题，不报告已就绪，不退回旧内容库或把故障当成可重新 Setup

### Requirement: 默认安装无Redis且支持显式启用
默认 CMS 和托管 Docker 配置 SHALL 运行 Core、Portal、Default Site 和 Admin 四个应用服务。平台数据、数据库认证状态及内容持久化在同一 PostgreSQL 实例内的独立逻辑库，默认 Compose SHALL 提供私网 PostgreSQL 实例并自动准备逻辑库。部署者 SHALL 能显式启用 Redis；只有选择 Redis 的配置才要求其连接字段。

#### Scenario: 四服务首次安装
- **WHEN** 部署者按默认指南从空卷启动，未填写数据库连接串且没有 Redis 变量或容器
- **THEN** 无需预装或手工建库，默认组合自动启动一个 PostgreSQL 实例并初始化平台和内容，完成 Setup、真实账号密码及按需计算验证登录、内容和媒体消费及保留卷重建

#### Scenario: 可选Redis
- **WHEN** 部署者显式选择 Redis 缓存或认证状态
- **THEN** 缺少 Redis 必需字段被启动校验拒绝，正确配置可运行，普通缓存与认证状态的选择互不覆盖

## ADDED Requirements

### Requirement: 数据库可随默认部署启动或显式使用外部实例
默认 Compose SHALL 使用独立的官方 PostgreSQL 镜像，并将数据库数据写入持久卷。发布镜像不得包含预建数据库、预设体验账号或固定数据库密码。部署者 SHALL 能用同版应用镜像显式接入已有 PostgreSQL；此时不启动捆绑实例。

#### Scenario: 连接已有 PostgreSQL
- **WHEN** 部署者选择显式提供已准备好的外部 PostgreSQL 连接
- **THEN** 同版应用镜像使用该实例并检查迁移状态，不初始化捆绑数据库容器

#### Scenario: 无预置账号的全新安装
- **WHEN** 用户用发布镜像和空卷首次启动
- **THEN** 运行时初始化数据，用户通过 Setup 创建首个管理员，镜像中没有可登录的体验账号或固定数据库密码

### Requirement: 轻量模式只开放已验证操作
若发布 SQLite 轻量模式，Core 镜像 SHALL 自带所需驱动。部署者 SHALL 显式选择该模式，单 Core 实例启动时在本地持久卷创建数据库文件，无须另行安装驱动或启动数据库容器。Mosaic SHALL 说明实际支持的操作；未达到一致性保证的操作必须在写入前拒绝。完整模式的 PostgreSQL 不可用时不得自动切到 SQLite。

#### Scenario: 轻量模式从空卷启动
- **WHEN** 部署者以发布镜像显式启动 SQLite 模式并挂载空卷
- **THEN** 无需额外数据库服务即可完成该模式支持的初始化和读写，保留卷重建能读取同一份数据

#### Scenario: 请求轻量模式未开放的发布
- **WHEN** 轻量模式收到一项未通过原子性验收的发布命令
- **THEN** 返回清晰的不支持错误，不留草稿、修订或回执的部分写入

#### Scenario: 完整模式数据库不可达
- **WHEN** 完整模式的 PostgreSQL 无法连接
- **THEN** 运行状态报告故障，不创建或切换到 SQLite 内容文件
