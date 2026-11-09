# permission-codes Specification

## Purpose
权限码本身的规则：形态、命名空间归属、动作粒度，以及"写错了会被什么挡住"。
判定逻辑（parse / matches / evaluate）见 `permission-core`；
菜单可见性见 `admin-menu`。

## Requirements

### Requirement: 权限码采用三段式
所有权限码 SHALL 形如 `namespace:resource:action`，三段均为小写 slug。
声明侧（`@Perm`、菜单 `requires`）MUST 使用**具体**码；角色授权记录也 MUST 使用
具体码。服务身份的 `grants` 是独立的能力边界，MAY 使用后缀通配，但不写入
`op_sys_role_menu`。

写入角色权限之前，每个**新增**的角色码 MUST 通过 `validate()`，且其命名空间
MUST 属于某个已登记的应用（`belongsTo`）。任一项不通过，整份授予 SHALL NOT
生效。校验 SHALL 只作用于本次新增的码；存量坏码仍必须允许被提交以便清理。

#### Scenario: 角色授予具体动作码
- **WHEN** 给角色授予 `platform:content:read`
- **THEN** 该具体码可以落库并用于判定

#### Scenario: 角色授予通配码被拒
- **WHEN** 给角色授予 `platform:content:*`
- **THEN** 角色授权端点拒绝，`op_sys_role_menu` 不产生通配记录

#### Scenario: 服务身份 grants 可以保持独立通配
- **WHEN** 服务目录为服务身份配置 `cache:read` 等 grants
- **THEN** 该字段按信任模型处理，不被角色授权的具体码规则误伤

#### Scenario: 存量通配只允许清理，不允许新增
- **WHEN** 角色历史上已有 `platform:role:*`，提交时原样保留或删除它
- **THEN** 提交可以继续完成；若本次新增该通配，则拒绝

### Requirement: 命名空间标识归属
命名空间 SHALL 标识该码属于哪个服务。平台自有资源用 `platform`；
业务服务用其在服务目录中的 `key`。

#### Scenario: 平台资源
- **WHEN** 码守护 optimus-api 自有资源（用户、文章、文件…）
- **THEN** 命名空间为 `platform`

#### Scenario: 子服务资源
- **WHEN** 码守护 marketing-service 的资源
- **THEN** 命名空间为 `marketing-service`，与服务目录的 key 一致

### Requirement: action 段区分读写
`action` SHALL 至少区分 `read` 与 `write`。派生规则：`GET` 为 `read`，
其余 HTTP 方法为 `write`；用 POST 实现的读操作 MUST 显式标为 `read`。

#### Scenario: 读接口
- **WHEN** 接口是 `GET /article/list`
- **THEN** 其码为 `platform:content:read`

#### Scenario: 写接口
- **WHEN** 接口是 `DELETE /article/:id`
- **THEN** 其码为 `platform:content:write`

#### Scenario: 用 POST 实现的读操作
- **WHEN** 接口是 `POST /document/getResById/:id`（查询，非修改）
- **THEN** 其码为 `platform:document:read`，不因 HTTP 方法误判为 write

#### Scenario: 只读角色可表达
- **WHEN** 某角色只持有 `platform:content:read`
- **THEN** 它能访问文章列表，但写接口被拒

### Requirement: 判定逻辑收敛到单一实现
平台守卫、子服务守卫、管理端前端 SHALL 使用 `@mosaic-base/permission` 的同一份
匹配实现，不各自实现。

#### Scenario: 三处消费同一个包
- **WHEN** 检查 `@mosaic-base/permission` 的引用
- **THEN** optimus-api 守卫、marketing-service/order-service 守卫、optimus-ui 均在其中

#### Scenario: 超管通过通配规则放行而非特判
- **WHEN** 主体持有 `*`
- **THEN** 任意合法码的判定为放行，且该结论由通配匹配得出，不依赖单独的 if 分支

### Requirement: 迁移不改变任何角色的可访问范围
迁移 SHALL 保持行为不变。每个角色迁移前后可访问的端点集合 MUST 完全一致。

#### Scenario: 可达性基线比对
- **WHEN** 对每个角色 × 每个管理端端点生成可达性快照
- **THEN** 迁移后的快照与迁移前逐条一致

#### Scenario: 换判定引擎后仍一致
- **WHEN** 三处判定改为调用 `@mosaic-base/permission`
- **THEN** 快照仍与迁移前一致

### Requirement: 菜单节点声明它依赖的接口码
菜单节点 SHALL 用 `requires: string[]` 声明进入该页面需要的接口码。
码 MUST 是三段式，且 MUST 是后端某个 `@Perm` 实际使用的码。

#### Scenario: 持有依赖码即可见
- **WHEN** 节点声明 `requires: ['platform:content:read']`，用户持有
  `platform:content:read`
- **THEN** 该节点可见，其路径可访问

#### Scenario: 菜单声明读权限而非通配
- **WHEN** 菜单节点声明进入页面所需的权限
- **THEN** 声明的是具体的 `:read` 码——进页面只需要读，不该要求写

### Requirement: 命名空间归属可校验
每个命名空间 SHALL 有唯一的归属包，且该归属 MUST 可被静态检查强制。
一个包 SHALL NOT 声明不属于自己命名空间的码。

#### Scenario: 子服务不得声明平台命名空间
- **WHEN** marketing-service 的 controller 声明 `platform:backup` 下的码
- **THEN** 静态检查失败，并指出该命名空间属于 optimus-api

#### Scenario: 归属规则是数据而非代码
- **WHEN** 新拆出一个服务、需要一个新命名空间
- **THEN** 在资源清单里登记其 owner 即可，不需要改检查脚本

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

### Requirement: 判定不得绕过共享实现
任何"主体持有的码"与"所需码"的比对 SHALL 通过 `@mosaic-base/permission`，
SHALL NOT 使用字符串相等或数组 `includes`。

#### Scenario: 手写判定被静态检查拦下
- **WHEN** 代码中出现 `perms.includes(requiredCode)` 形式的比对
- **THEN** 静态检查失败——通配码下该比对恒为假，症状是"除超管外全员静默拒绝"

#### Scenario: 覆盖不挂装饰器的消费方
- **WHEN** 某服务不使用 Nest 守卫、自行调 introspect 后比对权限
- **THEN** 该处同样受检查覆盖

### Requirement: 授权界面以资源为单位，按动作分档
授权界面 SHALL 以**资源**为单位，每个资源提供"不给 / 只读 / 读写"三档。
界面 SHALL NOT 以完整三段码为勾选单位。

资源清单 SHALL 来自**所有应用声明的汇总**（平台自身的声明 + 各子应用 manifest），
SHALL NOT 从前端静态菜单推导——后者读不到子应用的资源。
界面 SHALL 展示每个资源的用途描述。

#### Scenario: 子应用的资源可被授权
- **WHEN** `marketing-service` 的 manifest 已被平台接受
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

### Requirement: 授权记录必须是具体码
存进 `op_sys_role_menu` 的权限码 SHALL 是具体的三段码。
通配 SHALL 只作为**界面档位**与**判定语义**存在，SHALL NOT 被持久化为授权记录。

理由：授权是在某个时点做出的决定，必须被固定。通配码存进库意味着
"这个角色能做什么"取决于代码里当前有哪些 action——新增一个 action
就等于给所有持通配的角色发了一次权限，且不经过任何人。

#### Scenario: 授予"读写"落库为具体码
- **WHEN** 在授权界面把某资源设为"读写"并保存
- **THEN** 落库的是该资源当前全部动作的具体码，而不是 `ns:res:*`

#### Scenario: 新增动作不影响已有角色
- **WHEN** 代码中为某资源新增一个动作（如 `platform:content:delete`）
- **THEN** 已有角色的可访问端点集合不变——获得该动作必须是一次显式授权

#### Scenario: 档位回填不受影响
- **WHEN** 角色持有某资源的全部具体动作码
- **THEN** 授权界面仍显示为"读写"档（界面语义不变）

#### Scenario: 打开不改直接保存仍不改变权限
- **WHEN** 打开授权界面、不做修改、直接保存
- **THEN** 该角色的权限码集合与保存前完全一致

### Requirement: 身份性通配与授权性通配区分对待
主体因**身份**而获得的通配 SHALL NOT 被展开或持久化。

包括：超管的 `['*']`（由 `type === 0` 在登录时算出，不存在于 `op_sys_role_menu`）、
服务目录中服务身份的 grants。这些不是"某次授权决定"，不存在被静默扩大的问题。

#### Scenario: 超管不受展开影响
- **WHEN** 执行通配展开迁移
- **THEN** 超管的判定路径不变，仍由 `type === 0 → ['*']` 得出

#### Scenario: 服务身份的 grants 不在本要求范围内
- **WHEN** 检查服务目录中登记的 grants
- **THEN** 该处 MAY 继续使用通配——它描述的是服务能力边界，不是角色授权

### Requirement: 展开迁移不改变任何角色的可访问范围
将存量通配码展开为具体码 SHALL 保持行为不变。
每个角色展开前后可访问的端点集合 MUST 完全一致。

#### Scenario: 可达性基线比对
- **WHEN** 展开前后各生成一次可达性快照
- **THEN** 每个角色的可访问端点集合逐条一致
