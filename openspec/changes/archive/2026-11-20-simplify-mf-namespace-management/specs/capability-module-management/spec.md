## ADDED Requirements

### Requirement: 应用标识派生唯一 MF 命名空间

业务应用的稳定 `appKey` SHALL 派生 `app.<appKey>` 命名空间。命名空间 SHALL 绑定已批准接入的服务实例。Core SHALL 拒绝冲突实例和越界声明，不接受单独录入的 MF 命名空间。

#### Scenario: 注册同名应用

- **WHEN** 另一服务实例试图接入并使用已占用的应用标识
- **THEN** 平台阻止冲突并保留原命名空间归属。

#### Scenario: 查看和消费能力

- **WHEN** 已接入应用声明 `app.notes.personal`
- **THEN** 后台按应用显示该能力及发布方的简介、契约和目标端；应用可通过该 ID 消费已启用的实现。

### Requirement: 发现后直接管理包版本启停

Core SHALL 自动读取能力预览，并在业务 MF 开放时从已接入应用自动拉取和校验制品。运营者 SHALL 只管理包版本的启用、停用和回退；平台 SHALL NOT 要求逐能力登记或制品人工审核。启用前完整制品必须通过技术校验；启用不执行远程代码。首次启用仍验证接入和命名空间归属，Node 消费授权独立。

#### Scenario: 启用自动发现的包

- **WHEN** 应用通过校验的业务发行可用且授权管理员启用它
- **THEN** 全部声明目标端作为一个版本进入同一快照，无需人工审核；发现本身不启用任何版本。

#### Scenario: 同一命名空间的两个包声明相同能力

- **WHEN** 启用包会与其他生效包重复声明一个能力 ID
- **THEN** Core 拒绝切换并保持上一快照；不会静默覆盖另一实现。

#### Scenario: 更新发布方的契约声明

- **WHEN** 发布方的新版本声明不同契约主版本或运行端
- **THEN** 平台展示并投影该版本的声明，不维护逐能力版本或审批记录。

### Requirement: MF 发行自动登记

Core SHALL 维护全局 MF 能力目录。发行声明 SHALL 提供包版本、声明的能力 ID、简介、用法、契约主版本及目标端。后台展示这些信息；Core 不维护逐能力注册记录，也不要求人工审核。

#### Scenario: 自动导入发行
- **WHEN** Core 从已接入服务读到完整且合法的发行
- **THEN** 后台可查看版本和能力信息，状态为已校验；生效快照不变。

#### Scenario: 声明与制品不符
- **WHEN** 制品缺少声明的导出、运行端不符或完整性校验失败
- **THEN** 发行不可启用，当前版本不变。

### Requirement: 整包启停与实际加载分离

扩展发行 SHALL 经自动制品校验和显式启用后才可解析；一个包同时只选一个版本。启用、停用和回退 SHALL 一起切换整个包及全部目标端。回退仍须校验制品。后台 SHALL 区分已校验、生效和实际加载；不承诺热更新或收回已执行代码。

#### Scenario: 加载失败后恢复
- **WHEN** 维护者回退到仍可用的旧发行
- **THEN** 新快照从同一个旧包发行解析其全部声明目标端，已加载的消费方需要刷新或重启。

#### Scenario: 两端原子切换
- **WHEN** 双端发行有一端缺失或未通过技术校验
- **THEN** Core 拒绝激活，当前快照不发生部分切换。

#### Scenario: 停用后重新启动
- **WHEN** 维护者停用一个扩展包，消费宿主刷新或重启
- **THEN** 新快照不再解析这个包的能力，其他包和 API 权限不变。

#### Scenario: 共包能力同时升级和回退
- **WHEN** 多能力包切换版本或回退到未包含某项新能力的版本
- **THEN** 当前包的能力一起切换；目标版本未声明的能力从新投影退出，旧钉住快照仍按原规则读取。

### Requirement: 注册表读写与消费权限分离

读取、切换包版本和签发 Node 消费凭据 SHALL 独立授权。后台和 Core API SHALL 执行同等权限、归属和保留名校验。普通服务编辑权限不授予任何 MF 写权限。

#### Scenario: 只读用户修改
- **WHEN** 只读管理员试图启用业务发行
- **THEN** 请求被拒，生效快照保持。

### Requirement: 包版本不可变且来源受控

MF 包和发布命名空间 SHALL 绑定服务实例。Core SHALL 在导入时重新核对已登记服务实例、接入和来源修订。相同声明和摘要的并发拉取 SHALL 幂等；生产者和包版本相同但内容变化应被拒绝。已注销实例的命名空间不得自动转移。官方发行使用独立可信入口。

#### Scenario: 并发重复导入
- **WHEN** 同一包版本的相同声明被并发拉取
- **THEN** 只登记一条不可变发行，不自动启用。

#### Scenario: 同版本换内容
- **WHEN** 相同包版本声明不同的制品、运行端或导出
- **THEN** Core 拒绝覆盖，发布方须增加版本。

#### Scenario: 已发布版本仍被引用
- **WHEN** 旧快照仍引用一份已发布制品
- **THEN** 在访问授权有效的情况下仍可按原摘要读取。

#### Scenario: 发布者自报他人命名空间
- **WHEN** 其他实例的声明引用已属于他人的命名空间，或者重建一个同名实例
- **THEN** Core 拒绝注册或提交，原归属保持。

### Requirement: 生效切换核对修订与制品

启用、停用和回退 SHALL 比较预期全局修订。成功切换在同一事务内更新快照、包选择和操作记录；同值操作不增加修订。

#### Scenario: 并发操作同一快照
- **WHEN** 操作者提交基于旧修订的切换
- **THEN** 请求冲突，已生效选择保持。

#### Scenario: 制品未就绪
- **WHEN** 启用时缺少制品或文件摘要校验失败
- **THEN** 生效选择、修订和公开制品入口都保持不变。

#### Scenario: 版本值恢复仍拒绝过期修订
- **WHEN** 选中版本恢复为一个旧值后，操作者提交旧修订
- **THEN** 操作仍因修订过期而被拒绝。

### Requirement: 扩展命名空间与平台保留名分离

业务能力 SHALL 使用 `app.<appKey>.<capability>`，MF 包亦使用该命名空间。内置能力和业务能力分别解析；消费者显式使用所需 ID。

#### Scenario: 业务文章扩展
- **WHEN** 应用发布自己的 `app.editor-tools.articles`
- **THEN** 该能力不覆盖内置的 `content.articles`。

### Requirement: 业务 MF 元数据和制品自动发现

Core SHALL 自动读取应用声明中的同源版本化发布 JSON 以显示能力预览。元数据缺失不阻塞应用接入。业务 MF 开放时，Core SHALL 从已接入的服务自动拉取制品；限制路径、文件、体积和时间，拒绝跨源引用、重定向和摘要错误。

#### Scenario: 尚未接入
- **WHEN** 管理员发现尚未接入的应用
- **THEN** 可以查看能力说明，但 Core 不导入制品，也不会启用发行。

#### Scenario: 拉取期间来源变化
- **WHEN** Core 拉取制品时来源修订、已接入内容或能力声明已变化
- **THEN** 该任务不能登记结果，下一次自动发现使用最新声明。

制品自动发现 SHALL NOT 发放私有 Node 消费凭据，也不改变业务 API 权限。

#### Scenario: 发布方只提供静态文件
- **WHEN** 一个已接入应用交付合规静态发布材料
- **THEN** Core 自动发现并校验，应用不需要写入凭据或调用提交接口。

## MODIFIED Requirements

### Requirement: 分端启动配置按调用者投影

Core SHALL 从同一全局修订生成公开 Browser 和受保护 Node 投影，Node 启动读一次得到同批两端投影。Node 目录读取 SHALL 校验有效服务身份、启用状态和显式读取授权；私有扩展还须有该能力的消费授权。公开查询不暴露内部资产、身份或未生效发行；无需消费方 MF 映射。

#### Scenario: 读取其他应用的Node配置
- **WHEN** 匿名用户、停用服务或缺少读取授权的服务查询 Node 目录
- **THEN** 请求被拒绝且不返回私有记录

#### Scenario: 公开配置边界
- **WHEN** 匿名浏览器查询全局目录
- **THEN** 只获得公开且生效的 Browser 信息，不返回 Node 地址、Cookie、密钥或未启用发行

#### Scenario: 首次默认配置与重启
- **WHEN** 全新安装引导内置能力或用相同版本重启平台
- **THEN** 所需内置能力可解析；重复引导不覆盖业务扩展生效或停用状态，也不生成重复发行

## REMOVED Requirements


### Requirement: 生效能力保持契约与运行端
**Reason**: Superseded by publisher metadata and application namespace discovery.
**Migration**: Select a technically verified package version; private Node credentials remain independent.

### Requirement: 制品导入和 Node 消费独立授权
**Reason**: Superseded by publisher metadata and application namespace discovery.
**Migration**: Select a technically verified package version; private Node credentials remain independent.
### Requirement: MF条目简单登记
**Reason**: Replaced by MF 发行自动登记.
**Migration**: Use automatic discovery and select the package without manual review.

### Requirement: 启停与结果不混同
**Reason**: Replaced by 整包启停与实际加载分离.
**Migration**: Use automatic discovery and select the package without manual review.

### Requirement: 后台权限和私有配置保留
**Reason**: Replaced by 注册表读写与消费权限分离.
**Migration**: Use automatic discovery and select the package without manual review.

### Requirement: 配置关联与持久化明确
**Reason**: Replaced by 包版本不可变且来源受控.
**Migration**: Use automatic discovery and select the package without manual review.

### Requirement: 生效操作拒绝过期修订
**Reason**: Replaced by 生效切换核对修订与制品.
**Migration**: Use automatic discovery and select the package without manual review.

### Requirement: 扩展按发布主体命名
**Reason**: Replaced by 扩展命名空间与平台保留名分离.
**Migration**: Use automatic discovery and select the package without manual review.

### Requirement: 从已登记服务发现业务 MF
**Reason**: Replaced by 业务 MF 元数据和制品自动发现.
**Migration**: Use automatic discovery and select the package without manual review.
