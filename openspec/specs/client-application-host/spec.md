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
首页、博客、文档和资料等页面 SHALL 作为独立C端基座上的参考应用交付，使用者 SHALL 能替换/裁剪页面及布局。C端基座 SHALL 不要求固定导航、登录界面、主题UI或某个业务模型，Zone SHALL 保持独立页面与数据边界。

#### Scenario: 替换默认站
- **WHEN** 使用者选择不同页面组合并移除默认站页面
- **THEN** C端基座仍可启动、装配能力及进入已接入应用，无需修改Portal服务端业务代码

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
标准CMS部署 SHALL 默认仅运行Core、Portal和Admin，使用SQLite、local媒体和数据库认证状态，不要求Redis或独立制品服务。部署入口 SHALL 为缺少的参考应用建立初始服务/MF映射，保留管理员已保存选择及停用状态。服务身份 SHALL 只按消费者单独交付，平台主密钥不得进入Portal/业务应用或公开描述。

#### Scenario: 空卷安装与真实使用
- **WHEN** 从空卷启动生产镜像并完成Setup、自设管理员和真实验证码登录
- **THEN** 后台能够发布内容/图片/词条，默认站通过公开browser和内部Node MF实际读取；安装前的存活检查不依赖已完成Setup

#### Scenario: 保留卷重建
- **WHEN** 使用相同候选镜像、稳定秘密和已有持久卷重建容器
- **THEN** 已发布内容、图片字节、词条、认证、应用映射和适用业务数据仍保留，草稿/私有/越权和停用入口仍被拒绝，部署初始值不覆盖后台选择
