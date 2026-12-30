# service-ops-workspace Specification

## Purpose
定义 Mosaic Base 新后台对服务目录、运行探测、声明审批、安装恢复和事件的治理工作区，明确内置服务保护以及运营主体的读写权限边界。

## Requirements

### Requirement: 新后台服务治理工作区

系统 SHALL 提供真实服务发现/登记/更新/下线、状态探测、manifest 批准拒绝、安装重试、Gateway 回滚和事件查看。内置服务 SHALL 受保护。

#### Scenario: 默认接入和手动配置分开
- **WHEN** 管理员从服务工作区选择接入应用
- **THEN** 默认表单只要求 Core 可访问的应用 URL；已发现的公开页面、API、后台入口和授权申请供审核。手动服务配置仍可从服务目录进入。对 URL、Gateway scope、转发目标、入口权限及可选探测配置，后台在对应字段旁提供可键盘访问的提示与具体示例。

#### Scenario: 服务登记
- **WHEN** 管理员登记可运行的子服务
- **THEN** 目录与探测显示真实状态，声明/安装分别报告结果

#### Scenario: 权限拒绝
- **WHEN** 只读用户请求治理写操作
- **THEN** API 拒绝且界面不显示可执行写入口

#### Scenario: 同一应用提供多个访问入口
- **WHEN** 一个声明获批并生成页面、API 或后台路由记录
- **THEN** 服务目录 SHALL 只为应用显示一行，并在该行显示已登记的访问入口；运行探测 SHALL 检查应用服务本身。内部路由记录仍由 Gateway 使用。

#### Scenario: 声明故障
- **WHEN** 健康探测成功但 manifest 拉取失败
- **THEN** 显示健康与声明失败两个不同状态，不伪装为服务宕机

### Requirement: 治理工作区可恢复且状态不倒退
服务工作区 SHALL 按Core最多50字的小写slug管理key/scope，失败/超时后保留输入并可重试；写入期间 SHALL 防止重复操作和输入变化。迟到轮询 SHALL 不覆盖更新后的状态，当前轮询恢复 SHALL 清除自己的故障，不清除表单校验错误。

#### Scenario: 登记失败重试
- **WHEN** 服务发现或编辑请求失败
- **THEN** 保留输入、解除忙碌并可重试；内置服务保护和服务端权限仍有效

#### Scenario: 轮询与写入竞争
- **WHEN** 写入成功后旧轮询才返回
- **THEN** 旧快照不覆盖新状态

#### Scenario: 空权限字段
- **WHEN** 登记无入口服务或明确清空入口权限
- **THEN** 使用null表达无设置，持久化为空；省略仍保留原值，不写入空串权限或非法空数组

### Requirement: Gateway回滚结果真实可见
Gateway回滚 SHALL 显示是否存在可回滚版本，成功后真实路由 SHALL 使用恢复配置；无历史 SHALL 不伪装为已修改配置。

#### Scenario: 实际路由恢复
- **WHEN** 管理员回滚一个造成目标失效的Gateway修改
- **THEN** 回读版本改变且实际受控管理请求恢复原目标

### Requirement: 子应用入口与能力需求统一可见
服务治理工作区 SHALL 查看子应用页面/API/管理入口、安装/健康/启停与授权。其能力界面 SHALL 显示全局能力的归属、用途、运行端和发行状态；应用的依赖若已有明确声明则可查看，未声明不得推断为没有依赖。服务健康、目录生效与消费端实际加载 SHALL 分开表达。

#### Scenario: 查看应用接入状态
- **WHEN** 维护者查看带页面和管理入口的业务应用
- **THEN** 能识别入口、服务状态和真实可得的依赖信息，不要求在运维页为该应用填写 MF 映射

#### Scenario: 服务在线但能力失败
- **WHEN** 应用健康成功，而其必需能力未发布、目标端不匹配或报告加载失败
- **THEN** 能力问题和服务健康分别表达；未观测实际加载时不得显示加载成功

### Requirement: 子应用变更显示影响
子应用入口或启停变更 SHALL 显示配置和实际操作结果。能力发布/版本状态由全局注册表管理，应用停用 SHALL 按现有路由和身份边界拒绝旧入口、保留业务数据。能力登记不替代服务登记，不改变后端授权。

#### Scenario: 停用应用
- **WHEN** 维护者停用已接入应用
- **THEN** 目录和访问状态反映停用，旧页面/API 不能继续操作，其他无依赖应用保持可用

### Requirement: 业务应用关系显式聚合
工作区 SHALL 从应用和服务登记读取明确的 appId、归属服务及关联入口，列出服务、Zone/API/管理关系。关联 SHALL 不依赖任何 MF 映射或发行记录，仅用于运维，不授予权限，也不从相同 URL 推断身份。

#### Scenario: 一个应用多个入口
- **WHEN** 授权操作者查看有 Zone 和受控管理入口的外部应用
- **THEN** 即使该应用不发布或声明任何 MF 依赖，也能看到各入口状态和直接关联，相同 baseUrl 的无关服务不被合并

#### Scenario: 配置与运行不同
- **WHEN** 服务健康成功但 MF 未由实际消费者验证
- **THEN** 健康与配置分别展示，运行状态为未观测，不显示全部就绪

### Requirement: 诊断有界且不执行远程业务

运维诊断 SHALL 限定已授权登记的目标、并发和期限，保留阶段/检查时间；不得接收任意URL、在Core执行MF或触发业务写入。影响预览 SHALL 区分选中条目和其他关联入口，不宣称多入口启停已原子生效。

#### Scenario: 故障服务诊断
- **WHEN** 一项health或manifest失败而其他阶段可用
- **THEN** 分别显示真实失败/未观测和下一步，旧迟到检查不覆盖新结果

#### Scenario: 单条目停用
- **WHEN** 操作者从聚合视图停用一个现有服务条目
- **THEN** 回读实际路由拒绝与该条目状态，相关但不在其控制范围的入口不被虚报为已停用

#### Scenario: 只读诊断不应用声明
- **WHEN** 只有服务读取权限的操作者诊断一个返回新声明的应用
- **THEN** 返回声明格式与归属的检查结果，不修改服务生效配置、配置修订或声明历史

#### Scenario: 总期限涵盖进行中的检查
- **WHEN** 多个服务的health请求尚未返回时应用诊断耗尽总预算
- **THEN** 取消正在进行的HTTP请求，并为所有未开始的关联条目明确返回跳过状态

#### Scenario: 检查期间修改目标
- **WHEN** health检查进行期间另一操作者修改或重建该目录条目
- **THEN** 本轮结果标记为已过期，不继续访问替换目标或把旧检查显示为当前成功

### Requirement: 服务管理比较配置修订

服务目录编辑及启停 SHALL 比较操作者预期配置修订并条件写入，探测时间等非配置元数据 SHALL 不制造无关冲突；声明/部署引导及仓库调用方 SHALL 同步当前协议，不代填最新修订绕过保护。

#### Scenario: 陈旧启停确认
- **WHEN** 查看影响后目标服务实际配置被另一操作者修改，再提交旧修订的启停
- **THEN** 409拒绝且输入保留，要求重新查看；单纯探测时间更新不阻止有效提交

### Requirement: Retired built-in services are withdrawn
Mosaic SHALL list only Core, Portal and Mosaic Admin as built-in processes. An upgrade SHALL withdraw the old console and Agent Runner registrations without taking down independent apps or removing operation history.

#### Scenario: Upgrade a populated catalog
- **WHEN** an instance has seeded legacy Admin and Agent Runner service rows
- **THEN** neither row appears after upgrade and unrelated catalog entries are still available.

### Requirement: 单一应用列表与上下文操作

服务管理 SHALL 使用一张列表展示登记的应用或服务，以显式归属关联运行状态、访问入口、声明和 MF 信息。每个应用占一行；详情中提供可用设置和归属明确的事件。全局 MF 注册表保留独立的次级入口。

#### Scenario: 查找和排序应用
- **WHEN** 管理员查看应用列表并使用搜索、筛选或排序
- **THEN** 每行显示信任级别；可按名称或标识搜索，组合信任级别、接入状态和健康状态筛选，并按名称或信任级别排序。列表显示匹配数，支持重置，操作不改变服务配置。

#### Scenario: 查看与编辑应用
- **WHEN** 管理员打开某个应用
- **THEN** 可同时区分启停、健康与声明状态，并查看实际入口和发布能力；按声明或手动配置的归属提供编辑操作。

#### Scenario: 新增或重复发现应用
- **WHEN** 管理员输入应用 URL
- **THEN** 打开返回的单条应用记录及其待接入详情；重复发现不新增行，并可从同一新增流程选择手动登记。

#### Scenario: 停用和恢复接入
- **WHEN** 有权限的管理员确认应用启停
- **THEN** 按服务实例及配置修订更新接入和入口；不会停止进程、删除数据或切换 MF 包。受保护服务不提供禁止的操作。
### Requirement: 应用生命周期与实际开放范围可核对

治理工作区 SHALL 按安装实例显示来源、声明和生效版本、健康状态、页面与实际挂载、管理入口、API、权限、所需与发布的 SDK、失败原因及可用恢复操作。固定服务、默认站点与可选应用 SHALL 可以区分。审批、安装、启用、升级、停用、撤权与卸载的影响须独立可查。

#### Scenario: 已安装但未全面启用

- **WHEN** 某应用页面已启用，可信管理入口尚未批准且 SDK 已发布但未选中
- **THEN** 工作区分别显示各项实际状态和审批来源，不能将发布记录当作消费者已加载的证据

#### Scenario: 停用和重启

- **WHEN** 操作者停用页面后重启或准备卸载应用
- **THEN** 已保存的停用状态保持，业务数据不被隐式删除。卸载前提示依赖、部署来源的自动补建风险和需单独撤销的权限
