# Spec Delta

## MODIFIED Requirements

### Requirement: 默认站是基座的消费者
Default Site SHALL 作为可替换的站点消费者交付首页、登录及个人资料等页面。博客、文档和独立业务页面由各自应用持有。Shell、全局目录和平台内置制品 SHALL 可在 Default Site 未运行时使用，不要求固定导航、UI 主题或某个业务数据模型。Zone SHALL 保持独立页面与数据边界。

#### Scenario: 替换默认站
- **WHEN** 部署者关闭 Default Site，保留 Core 和 Portal，并启动已登记的独立博客
- **THEN** 博客无需专属 MF 映射即可按名取得平台 Shell、文章和语言能力，能够 SSR 并在 Browser 接续；平台制品与具体默认页面进程无关

### Requirement: 默认部署保持简单且能够完成首次安装
标准 CMS 部署 SHALL 默认运行 Core、Portal、独立 Default Site 和 Admin，使用 SQLite、本地媒体和数据库认证状态，不要求 Redis 或独立制品服务。部署入口 SHALL 引导全局内置能力和所需服务身份，保留已批准的业务发布及启停状态，不为每个参考应用建立 MF 映射。消费者只能取得自己的有效服务身份；平台主密钥不得进入应用或公开描述。

#### Scenario: 空卷安装与真实使用
- **WHEN** 从空卷启动生产镜像并完成 Setup、自设管理员和配置的正式认证流程
- **THEN** 后台能够发布内容、图片和词条，默认站通过公开 Browser 和内部 Node MF 实际读取；安装前健康检查不依赖完成 Setup

#### Scenario: 保留卷重建
- **WHEN** 用当前注册表版本完成空卷安装并创建数据后，使用稳定秘密和本次安装的持久卷重建容器
- **THEN** 已发布内容、图片、词条、认证、发行制品、注册表状态和业务数据仍保留；草稿、私有、越权和已停用入口继续被拒，部署不覆盖管理决定
