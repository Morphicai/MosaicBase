# service-ops-workspace Specification

## Purpose
定义 Mosaic Base 新后台对服务目录、运行探测、声明审批、安装恢复和事件的治理工作区，明确内置服务保护以及运营主体的读写权限边界。

## Requirements

### Requirement: 新后台服务治理工作区

系统 SHALL 提供真实服务发现/登记/更新/下线、状态探测、manifest 批准拒绝、安装重试、Gateway 回滚和事件查看。内置服务 SHALL 受保护。

#### Scenario: 服务登记
- **WHEN** 管理员登记可运行的子服务
- **THEN** 目录与探测显示真实状态，声明/安装分别报告结果

#### Scenario: 权限拒绝
- **WHEN** 只读用户请求治理写操作
- **THEN** API 拒绝且界面不显示可执行写入口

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
现有服务治理工作区 SHALL 支持维护者查看子应用的页面/API/管理入口、现有安装/健康/启停、权限及当前能力到MF的配置映射。服务健康、已保存MF配置和消费端实际加载 SHALL 分别表达，不能用健康探测成功代替能力已生效或业务已可用。

#### Scenario: 查看应用接入状态
- **WHEN** 维护者查看一个提供Zone页面及适用管理入口的业务应用
- **THEN** 能识别它的实际入口、服务状态、所需能力与未满足条件

#### Scenario: 服务在线但能力失败
- **WHEN** 应用健康接口成功但必需能力未生效
- **THEN** 分别显示服务健康和能力故障，不将应用显示为全部就绪

### Requirement: 子应用变更显示影响
子应用入口或启停变更 SHALL 显示相应配置和实际操作结果；首版不新增MF版本/发布/实例对账。应用停用 SHALL 按现有路由/身份边界拒绝旧入口，同时保留其业务数据；能力登记不替代应用登记及业务后端授权。

#### Scenario: 停用应用
- **WHEN** 维护者停用已接入应用
- **THEN** 目录和访问状态反映停用，旧页面/API不能继续操作，其他无依赖应用保持可用

### Requirement: 业务应用关系显式聚合

治理工作区 SHALL 按明确appId/owner及关联入口列出服务、Zone/API/管理与MF选择；关系仅用于管理，不授予权限或按相同URL推断身份。

#### Scenario: 一个应用多个入口
- **WHEN** 授权操作者查看有Zone和受控管理入口的外部应用
- **THEN** 看到各自状态与直接关联；相同baseUrl的无关服务不被自动合并

#### Scenario: 配置与运行不同
- **WHEN** 服务健康成功但MF未由实际消费者验证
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
