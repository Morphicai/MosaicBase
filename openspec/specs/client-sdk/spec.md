# client-sdk Specification

## Purpose

规定 C 端业务 SDK 的独立包、显式实例构造和数据集合访问契约，隔离页面框架与请求状态；认证由独立 Auth SDK 承担，业务接口仍服从平台授权。

## Requirements

### Requirement: SDK 抽包

C 端业务 SDK SHALL 以 `@mosaic-base/client-sdk` 提供 http、storage 与业务能力，使用显式 `createOptimusClient(options)` 接收 API 入口、appId 和可选 HTTP 客户端。认证能力 SHALL 归属独立 `@mosaic-base/auth-sdk`；业务包 SHALL 不保留旧 Auth 调用面或兼容委托，两包 SHALL 不依赖 React/Next/供应商 SDK。

#### Scenario: 分离后的业务消费
- **WHEN** optimus-next 的业务 SDK 调用和认证调用分别使用对应包
- **THEN** 非认证业务能力通过业务 HTTP 客户端工作，认证按平台 Auth API 查询和交接

#### Scenario: 多实例隔离
- **WHEN** 同一页面创建不同 appId 或 API 入口的业务客户端
- **THEN** 请求配置和存储前缀按实例隔离，不由业务包保存当前认证用户或决定登录跳转

#### Scenario: 依赖方向
- **WHEN** 检查两包的导出和依赖
- **THEN** Auth API 与状态订阅属于 auth-sdk，业务包保持 http/storage/business 导出且无旧 Auth 委托

### Requirement: 数据集合客户端封装

client-sdk SHALL 提供数据集合公开读写封装（list/get/create/update），
底层为 `/api/dictionary/:collection` 公开接口。

#### Scenario: 活动配置读取
- **WHEN** 子应用以集合名调用 list
- **THEN** 返回该 public_read 集合的全部行（按 sortOrder 排序）

#### Scenario: 写入受 schema 校验
- **WHEN** 向 public_write 集合提交不符合其 form schema 的行
- **THEN** 服务端返回 400 且指明字段，SDK 将错误透传

### Requirement: 文章查询与返回携带语言
SDK 的文章类型 SHALL 包含语言，详情 SHALL 包含已发布译文列表；文章列表、详情与搜索查询 SHALL 支持指定语言。指定语言时 SHALL 作为请求参数发送；未指定时 SHALL 不发送该参数，由服务端按站点默认语言处理。SDK SHALL NOT 在客户端自行回退到另一种语言。

#### Scenario: 指定语言请求列表
- **WHEN** 调用方以 en-US 请求文章列表
- **THEN** 发出的请求带有语言参数 en-US，返回项带有各自的语言

#### Scenario: 未指定语言
- **WHEN** 调用方不指定语言请求文章列表
- **THEN** 请求不带语言参数，结果语言以服务端默认语言为准

#### Scenario: 译文不存在
- **WHEN** 调用方请求某语言下不存在的文章 slug
- **THEN** SDK 返回未找到的结果（空值），不自动改用其他语言的同 slug 文章

### Requirement: 站点配置客户端
SDK SHALL 提供匿名读取公开站点配置的客户端，可指定语言，返回按该语言解析后的公开配置，其中包含实际采用的语言、是否因缺失文案而回退以及站点启用的语言列表。返回值 SHALL 经过站点契约校验；服务端拒绝未启用语言时，SDK SHALL 以错误返回而不是静默改用默认语言。

#### Scenario: 按语言读取站点配置
- **WHEN** 调用方以 en-US 读取站点配置
- **THEN** 得到 en-US 的通用名称、描述、品牌与 SEO，以及启用语言列表；首页编排、固定导航和页脚由应用维护

#### Scenario: 文案缺失时回退可见
- **WHEN** 请求的语言已启用但站点没有该语言文案
- **THEN** 返回默认语言文案，并标明发生了回退

#### Scenario: 未启用的语言
- **WHEN** 调用方请求站点未启用的语言
- **THEN** SDK 返回错误，不返回默认语言文案充数

#### Scenario: 响应不符合契约
- **WHEN** 服务端返回的站点配置缺少必需字段
- **THEN** SDK 报告契约校验失败，不把残缺数据交给调用方

### Requirement: 文章读取区分缺失与故障

公开文章投影 SHALL 正确声明已发布状态，SDK SHALL 验证核心响应字段。文章SDK SHALL 只在详情HTTP404时返回null；网络错误、非404HTTP错误和不合契约响应 SHALL 抛出错误。列表失败 SHALL 不伪装为空列表。路径参数 SHALL 编码；相同进行中请求可合并，完成后新读取 SHALL 查询当前公开版本。

#### Scenario: 短暂服务故障
- **WHEN** 列表或详情请求遇到网络错误或HTTP503
- **THEN** 调用方获得错误，可显示故障/重试，不得到表示不存在的空结果

#### Scenario: 更新发布版本
- **WHEN** v1读取结束，v2草稿保存后读取，再发布v2并重新读取
- **THEN** SDK先返回v1，发布后返回v2，撤下后的详情为null

### Requirement: 公开内容读取校验业务成功信封
站点与文章SDK SHALL 验证业务成功code200及其数据契约。HTTP200但业务失败或信封缺失 SHALL 作为错误，不返回成功内容、空列表或表示未找到的null。只有文章详情HTTP404 SHALL 表示缺失。

#### Scenario: 伪成功响应
- **WHEN** HTTP200返回业务失败code或缺少成功code，即便data具有合法形状
- **THEN** SDK抛出错误，参考应用报告故障，不渲染成功内容
