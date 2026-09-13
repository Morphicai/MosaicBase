## MODIFIED Requirements

### Requirement: 资源必须登记，共用必须显式
每个 `namespace:resource` SHALL 来自某个应用的声明（平台自身的声明文件，
或子应用 manifest 的权限清单），并写明用途。
多个 controller 共用同一资源 MAY 允许，但 MUST 显式列出全部声明处。

手工维护的资源清单文件 SHALL 只保留两类内容：namespace 的归属，
以及**没有可扫描代码**的资源（如纯前端子应用）。
其余资源的存在性以应用声明为准，清单不再重复记录。

#### Scenario: 未声明的新资源被拦下
- **WHEN** 某 controller 使用了任何应用声明里都没有的 `platform:report`
- **THEN** 静态检查失败，提示先在平台的声明文件里加上并写清用途

#### Scenario: 不知情的撞名被拦下
- **WHEN** 新模块声明 `platform:file`，而该资源已被 OSS 模块占用
- **THEN** 静态检查失败——共用是允许的，但必须显式列出全部声明处

#### Scenario: 声明与代码双向一致
- **WHEN** 声明里某资源的动作集合与代码实际要求的不一致
- **THEN** 静态检查失败（只查"代码⊆声明"不够，声明自身会腐烂）

#### Scenario: 无代码资源走例外表
- **WHEN** 某资源没有任何后端 controller（纯前端子应用的入口可见性）
- **THEN** 它在清单的例外条目中登记，检查不要求代码里有对应声明

### Requirement: 授权界面以资源为单位，按动作分档
授权界面 SHALL 以**资源**为单位，每个资源提供"不给 / 只读 / 读写"三档。
界面 SHALL NOT 以完整三段码为勾选单位。

资源清单 SHALL 来自**所有应用声明的汇总**（平台自身的声明 + 各子应用 manifest），
SHALL NOT 从前端静态菜单推导——后者读不到子应用的资源。
界面 SHALL 展示每个资源的用途描述。

#### Scenario: 子应用的资源可被授权
- **WHEN** `partner-service` 的 manifest 已被平台接受
- **THEN** 管理员在授权界面能看到它的资源并配给角色，
  无需平台改代码或改种子数据

#### Scenario: 已持有的通配码正确回填
- **WHEN** 角色持有 `platform:content:*`
- **THEN** 该资源显示为"读写"档

#### Scenario: 打开不改直接保存不改变权限
- **WHEN** 打开授权界面、不做任何修改、直接保存
- **THEN** 该角色的权限码集合与保存前完全一致

#### Scenario: 无对应页面的码原样保留
- **WHEN** 角色持有守护无界面接口的码（如 `platform:permission:*`）
- **THEN** 该码不混入主列表，单独提示并在保存时原样保留
