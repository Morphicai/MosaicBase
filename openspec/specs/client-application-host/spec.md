# client-application-host Specification

## Purpose
定义独立C端基座Mosaic Shell的工程、运行和应用接入边界，使浏览器能力装配与服务端Portal接入分别交付，默认站成为可替换消费者；保留既有站点SSR与用户体验，不把服务器静态托管或旧工程重命名等同于独立前端宿主。

## Requirements

### Requirement: C端基座具有独立交付入口
C端基座 SHALL 具有独立工程/构建、最小运行宿主及browser/Node MF运行入口，按需装配MF SDK并通过稳定能力名称向应用提供。Portal SHALL 仅承担服务端接入职责，C端运行时 SHALL 不依赖其内部Controller、数据库或固定站点页面。

#### Scenario: 独立构建与运行
- **WHEN** 开发者构建并启动一个最小C端基座组合
- **THEN** 能通过公开接入契约使用所选能力，不要求将前端代码写入Portal服务端工程或加载默认官网页面

### Requirement: 默认站是基座的消费者
Default Site SHALL 作为可替换的站点消费者交付首页、登录及个人资料等页面。博客、文档和独立业务页面由各自应用持有。Shell、全局目录和平台内置制品 SHALL 可在 Default Site 未运行时使用，不要求固定导航、UI 主题或某个业务数据模型。Zone SHALL 保持独立页面与数据边界。

#### Scenario: 替换默认站
- **WHEN** 部署者关闭 Default Site，保留 Core 和 Portal，并启动已登记的独立博客
- **THEN** 博客无需专属 MF 映射即可按名取得平台 Shell、文章和语言能力，能够 SSR 并在 Browser 接续；平台制品与具体默认页面进程无关

### Requirement: SSR与服务端入口职责分离
参考应用需要的SSR/SEO SHALL 保留；页面渲染与数据消费 SHALL 由应用自己的服务端适配承担，Portal SHALL 通过接入合同交付页面/资源并代理适用API及Cookie。前端独立交付 SHALL 不强制退化为仅客户端占位渲染，也不要求必须拆成额外部署进程。

#### Scenario: 原始HTML与同源API
- **WHEN** 访客请求迁移后的博客文章并发起适用浏览器API操作
- **THEN** 原始HTML含真实发布内容和SEO，API经服务端入口到目标服务，浏览器不获得服务器秘密或内部服务地址

#### Scenario: 本地页面链接使用另一个回环地址
- **WHEN** Portal 配置了一个 HTTP 回环公开来源，读者从同一端口的另一个回环地址（`localhost` 或 `127.0.0.1`）打开页面
- **THEN** Portal SHALL 在渲染页面前以 307 跳转到配置的来源并保留路径和查询串，让浏览器的 SDK、登录会话和评论提交使用同一来源
- **AND** API 请求、写请求和浏览器资源请求 SHALL 不走这个跳转，应用仍按原规则校验写请求来源

### Requirement: 最小宿主验证实际框架接续
独立最小宿主 SHALL 在真实Next生产构建/运行中通过Node MF取得公开数据并生成原始HTML，浏览器 SHALL 使用安全初始配置接续交互。完整默认站迁移前 SHALL 验证该接入成立，不以普通Node拼接HTML或只有开发模式成功代替。

#### Scenario: production最小页面
- **WHEN** 构建启动最小Next宿主并访问含真实词条的页面，再在浏览器切换语言
- **THEN** 无JS原始HTML已有对应词条，客户端可继续实际调用MF SDK，无身份/私有配置泄漏或水合错误

### Requirement: 默认部署保持简单且能够完成首次安装
标准 CMS 部署 SHALL 默认运行 Core、Portal、独立 Default Site 和 Admin，使用 SQLite、本地媒体和数据库认证状态，不要求 Redis 或独立制品服务。部署入口 SHALL 引导全局内置能力和所需服务身份，保留已批准的业务发布及启停状态，不为每个参考应用建立 MF 映射。消费者只能取得自己的有效服务身份；平台主密钥不得进入应用或公开描述。

#### Scenario: 空卷安装与真实使用
- **WHEN** 从空卷启动生产镜像并完成 Setup、自设管理员和配置的正式认证流程
- **THEN** 后台能够发布内容、图片和词条，默认站通过公开 Browser 和内部 Node MF 实际读取；安装前健康检查不依赖完成 Setup

#### Scenario: 保留卷重建
- **WHEN** 用当前注册表版本完成空卷安装并创建数据后，使用稳定秘密和本次安装的持久卷重建容器
- **THEN** 已发布内容、图片、词条、认证、发行制品、注册表状态和业务数据仍保留；草稿、私有、越权和已停用入口继续被拒，部署不覆盖管理决定
