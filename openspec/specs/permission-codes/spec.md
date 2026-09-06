# permission-codes Specification

## Purpose
权限码本身的规则：形态、命名空间归属、动作粒度，以及"写错了会被什么挡住"。
判定逻辑（parse / matches / evaluate）见 `permission-core`；
菜单可见性见 `admin-menu`。

## Requirements
### Requirement: 权限码采用三段式
所有权限码 SHALL 形如 `namespace:resource:action`，三段均为小写 slug。
声明侧（`@Perm`、菜单 `requires`）MUST 使用**具体**码；授予侧
（角色、服务目录）MAY 使用后缀通配。

#### Scenario: 后端接口声明具体码
- **WHEN** 一个管理端接口声明权限
- **THEN** 其码形如 `platform:content:read`，能通过 `validate()`

#### Scenario: 角色授予通配码
- **WHEN** 给角色授予 `platform:content:*`
- **THEN** 该角色可访问 `platform:content:read` 与 `platform:content:write` 两类接口

#### Scenario: 代码库中不存在扁平码
- **WHEN** 静态检查扫描所有 `@Perm(...)` 与菜单 `requires`
- **THEN** 每个值都能通过 `validate()`，不存在 `ContentManagement` 这类扁平串

### Requirement: 命名空间标识归属
命名空间 SHALL 标识该码属于哪个服务。平台自有资源用 `platform`；
业务服务用其在服务目录中的 `key`。

#### Scenario: 平台资源
- **WHEN** 码守护 optimus-api 自有资源（用户、文章、文件…）
- **THEN** 命名空间为 `platform`

#### Scenario: 子服务资源
- **WHEN** 码守护 partner-service 的资源
- **THEN** 命名空间为 `partner-service`，与服务目录的 key 一致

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
平台守卫、子服务守卫、管理端前端 SHALL 使用 `@optimus/permission` 的同一份
匹配实现，不各自实现。

#### Scenario: 三处消费同一个包
- **WHEN** 检查 `@optimus/permission` 的引用
- **THEN** optimus-api 守卫、partner-service 守卫、optimus-ui 均在其中

#### Scenario: 超管通过通配规则放行而非特判
- **WHEN** 主体持有 `*`
- **THEN** 任意合法码的判定为放行，且该结论由通配匹配得出，不依赖单独的 if 分支

### Requirement: 迁移不改变任何角色的可访问范围
迁移 SHALL 保持行为不变。每个角色迁移前后可访问的端点集合 MUST 完全一致。

#### Scenario: 可达性基线比对
- **WHEN** 对每个角色 × 每个管理端端点生成可达性快照
- **THEN** 迁移后的快照与迁移前逐条一致

#### Scenario: 换判定引擎后仍一致
- **WHEN** 三处判定改为调用 `@optimus/permission`
- **THEN** 快照仍与迁移前一致

### Requirement: 菜单节点声明它依赖的接口码
菜单节点 SHALL 用 `requires: string[]` 声明进入该页面需要的接口码。
码 MUST 是三段式，且 MUST 是后端某个 `@Perm` 实际使用的码。

#### Scenario: 持有依赖码即可见
- **WHEN** 节点声明 `requires: ['platform:content:read']`，用户持有
  `platform:content:*`
- **THEN** 该节点可见，其路径可访问

#### Scenario: 菜单声明读权限而非通配
- **WHEN** 菜单节点声明进入页面所需的权限
- **THEN** 声明的是具体的 `:read` 码——进页面只需要读，不该要求写

### Requirement: 命名空间归属可校验
每个命名空间 SHALL 有唯一的归属包，且该归属 MUST 可被静态检查强制。
一个包 SHALL NOT 声明不属于自己命名空间的码。

#### Scenario: 子服务不得声明平台命名空间
- **WHEN** partner-service 的 controller 声明 `platform:backup` 下的码
- **THEN** 静态检查失败，并指出该命名空间属于 optimus-api

#### Scenario: 归属规则是数据而非代码
- **WHEN** 新拆出一个服务、需要一个新命名空间
- **THEN** 在资源清单里登记其 owner 即可，不需要改检查脚本

### Requirement: 资源必须登记，共用必须显式
每个 `namespace:resource` SHALL 在资源清单中登记并写明用途。
多个 controller 共用同一资源 MAY 允许，但 MUST 在清单中显式列出全部声明处。

#### Scenario: 未登记的新资源被拦下
- **WHEN** 某 controller 声明了清单里没有的 `platform:report`
- **THEN** 静态检查失败，提示先登记并写清用途

#### Scenario: 不知情的撞名被拦下
- **WHEN** 新模块声明 `platform:file`，而该资源的登记处并未包含该文件
- **THEN** 静态检查失败——共用是允许的，但必须是显式的

#### Scenario: 清单与代码双向一致
- **WHEN** 清单里某资源的 owners 指向一个并不声明它的文件
- **THEN** 静态检查失败（只查"代码⊆清单"不够，清单自身会腐烂）

### Requirement: 判定不得绕过共享实现
任何"主体持有的码"与"所需码"的比对 SHALL 通过 `@optimus/permission`，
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

#### Scenario: 已持有的通配码正确回填
- **WHEN** 角色持有 `platform:content:*`
- **THEN** 该资源显示为"读写"档

#### Scenario: 打开不改直接保存不改变权限
- **WHEN** 打开授权界面、不做任何修改、直接保存
- **THEN** 该角色的权限码集合与保存前完全一致

#### Scenario: 无对应页面的码原样保留
- **WHEN** 角色持有守护无界面接口的码（如 `platform:permission:*`）
- **THEN** 该码不混入主列表，单独提示并在保存时原样保留
