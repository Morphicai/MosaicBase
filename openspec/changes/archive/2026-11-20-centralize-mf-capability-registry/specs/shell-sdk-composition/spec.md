# Spec Delta

## MODIFIED Requirements

### Requirement: Shell提供稳定MF运行入口
Shell SHALL 提供独立 MF 运行入口及最小宿主。启动适配器 SHALL 从统一目录找到保留的运行时能力；业务通过稳定能力 ID 取得生效 SDK。新增或发布能力不要求创建应用映射、增加 Shell 运行时命名导出或重建 Shell。

#### Scenario: 新增SDK
- **WHEN** 授权操作者启用一个已验证的扩展能力，消费者显式请求它
- **THEN** 消费者采用新快照后可按独立能力 ID 加载，无需后台逐应用接线

### Requirement: 基础上下文与初始化明确
Shell SHALL 按宿主的显式调用和适配器配置建立 HTTP、存储及应用上下文；目录中存在的未使用能力不得被自动初始化。读取启动目录不依赖待加载的 HTTP SDK。应用身份、登录域、存储分区和用户凭据留在宿主或请求内。

#### Scenario: 替换基础http
- **WHEN** 可信平台发行启用了相容的 `platform.http`，宿主启动并请求依赖 HTTP 的 SDK
- **THEN** 启动读取不依赖该 HTTP SDK；随后成功提供该发布对应的 HTTP 实例和宿主上下文

#### Scenario: 无Auth组合
- **WHEN** 应用只消费公开内容能力和所需基础模块，目录也包含 Auth
- **THEN** 内容可用，而宿主没有自动初始化 Auth 或发起会话续期

### Requirement: SSR传递本次公开配置
SSR SHALL 向浏览器传递与本次 Node 选择同一全局修订的安全 Browser 投影或其不可变引用及首屏状态，不序列化 Node 地址、密钥、原始头或用户 Cookie。同一文档的水合、稍后按需启动的 Auth 或语言交互 SHALL 使用这个修订，不采用当前更晚的全局发布。

#### Scenario: 水合启动
- **WHEN** 服务端已用一个快照完成 SSR，管理员随后启用新发布
- **THEN** 该页面首次水合及随后打开的登录弹窗仍使用 SSR 同批公开投影；更新按宿主刷新或重启规则生效

### Requirement: 保存与宿主生效时机明确
纯 Browser 应用在新文档启动或显式重启时取得当前公开快照。Node SHALL 在宿主启动或首次初始化时取得并固定一个快照，按请求建立用户 SDK，不混入新修订。SSR 客户端持续使用同批公开投影；整页双端升级在重启 Node 宿主后通过新文档采用。

#### Scenario: 已运行Node宿主遇到配置保存
- **WHEN** 维护者启用或回退某个发行版本而 Node 宿主继续运行
- **THEN** 后续 SSR 和同页首次水合仍使用宿主原有快照；重启才采用当前全局快照，后台不报告热更新
