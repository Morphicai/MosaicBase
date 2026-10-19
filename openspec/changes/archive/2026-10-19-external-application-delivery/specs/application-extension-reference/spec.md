# Spec Delta

## ADDED Requirements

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
