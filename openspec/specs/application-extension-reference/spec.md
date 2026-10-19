# application-extension-reference Specification

## Purpose
定义可运行独立扩展示例的行为边界：应用自行拥有业务数据及迁移，通过SDK和服务目录接入公开页面、API与受控管理入口，并以真实发布、权限及重启数据证明该扩展流程可复现。

## Requirements

### Requirement: 独立应用拥有数据与迁移
扩展示例 SHALL 使用自身数据库与版本化迁移，不读取平台或其它业务表；应用完整进程重启后 SHALL 保留当前模型的数据和发布状态。重复安装 SHALL 不丢失已有记录。

#### Scenario: 重启并重复安装
- **WHEN** 创建草稿/发布记录后重启同一数据文件并再次执行安装
- **THEN** 记录内容/发布状态保留，迁移版本一致，平台数据不受影响

### Requirement: 独立应用通过通用入口接入
应用 SHALL 通过现有服务目录登记页面/API与管理入口，不要求为新增业务路由修改Core。公开结果 SHALL 仅包含已发布记录；管理写入 SHALL 验证目标服务限定身份及业务写权限，不能用菜单可见性或伪造Gateway头代替授权。

#### Scenario: 发布与匿名消费
- **WHEN** 管理员通过嵌入入口创建草稿并发布
- **THEN** 草稿在匿名HTML/API中不可见，发布后在基座C端路径与公开API可读

#### Scenario: 只读与错误入口
- **WHEN** 只有读权限的管理员写入，或请求来自直连端口/伪造上下文/错误Plane
- **THEN** 服务端拒绝，已有数据不变

#### Scenario: 应用下线
- **WHEN** 主应用登记被停用
- **THEN** 页面/API及指向该服务的管理身份无法继续访问，平台其它页面仍可用

### Requirement: Agent应用开发流程可复现
仓库 SHALL 提供指向当前平台契约与可运行参考的应用开发Skill。生成新应用 SHALL 使用独立名称/配置，只写新目标，不复制秘密、业务数据或依赖缓存，不自动修改线上服务。流程 SHALL 以生成应用的实际接入、发布/权限及重启数据验证，不以文档存在作为完成证据。

#### Scenario: 创建新应用
- **WHEN** Agent按Skill向不存在的workspace目录创建应用
- **THEN** 新应用有独立包/标识/数据配置，可经现有合同接入，参考源和平台核心保持不变

#### Scenario: 已有目标或无效标识
- **WHEN** 目标已存在或应用key/scope不符合约束
- **THEN** 生成失败且不覆盖已有文件，不发起平台登记

### Requirement: 仓库外消费者使用真实制品

平台 SHALL 提供可实际安装的本轮开发制品与内部依赖闭包、类型、必要bootstrap、许可及完整性清单；消费者 SHALL 不依赖workspace链接、源码绝对路径或未发布公共包。

#### Scenario: 干净目录安装
- **WHEN** 在Mosaic仓库/pnpm workspace以外的新目录安装交付包
- **THEN** 解析所有内部依赖并独立构建，不从平台源码node_modules借包；公共registry未发布仍可复验

### Requirement: 外部生成与业务扩展包独立

生成器 SHALL 支持明确的新外部目标并拒绝覆盖；至少一个独立SDK扩展package SHALL 可被第二个外部消费者安装并通过所选MF运行，生成不得自动登记平台或携带秘密。

#### Scenario: 已有目录保护
- **WHEN** 目标已有文件或非法key/scope
- **THEN** 拒绝生成，原文件与平台登记不变

#### Scenario: 外部SDK双端消费
- **WHEN** 外部业务提供browser/Node MF并在后台映射给独立消费者
- **THEN** 两端按能力名称取得实际SDK，缺失/错误entry不静态回退本地实现

### Requirement: 独立应用容器交付可复验

外部应用 SHALL 自有数据/迁移、镜像/健康/安装和变量说明，实际验证登记、登录、业务CRUD/发布、身份隔离、重启、更新与停用；平台原始数据库/主密钥不得分发给应用。

#### Scenario: 实际更新与停用
- **WHEN** 保留业务卷更新应用镜像，再停用其登记
- **THEN** 用户数据保留，旧入口拒绝，其他应用继续可用，未授权写入被拒绝

#### Scenario: 最终Next运行闭包
- **WHEN** 外部Next宿主外置Node MF依赖并构建生产镜像
- **THEN** 镜像内实际SSR及Node require解析成功，不依赖宿主工作区缓存

#### Scenario: 安装操作保持私网
- **WHEN** 浏览器或已登记的公开Gateway路径尝试调用业务安装端点
- **THEN** 拒绝Origin或Gateway上下文/签名请求，原始私网的幂等安装继续成功

#### Scenario: 独立服务基础设施经过授权边界
- **WHEN** 平台经Internal Gateway拉取有scope服务的声明或健康信息
- **THEN** 平台内部身份在入口被校验且不转发给业务后端；无scope的直接请求除受保护部署配置中key和地址均匹配的Core自探测外不携带该凭据，基础设施拉取不跟随重定向

### Requirement: 开发文档和Skill使用交付物

开发者指南与应用Skill SHALL 引用本轮实际制品/契约和检查步骤，并从独立消费者走查；未公开发布的版本不得以公共npm/镜像已存在来描述。

#### Scenario: 按文档从零操作
- **WHEN** 操作者仅使用交付文档、kit和自己的独立项目
- **THEN** 能够完成适用流程并复现失败/修复；不需要维护者私有笔记或真实云密钥
